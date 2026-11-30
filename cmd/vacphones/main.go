// Vacphones writes the telephone numbers the Atlas VAC plates print,
// fr-vacphones.json, beside the ones fr-airports carries from the AIP
// (internal/tel, docs/ats-phones.md): the ATIS's on the approach chart's
// header, the automatic weather station's, the ATS's of item "2 - ATS",
// and the radio-failure block's.
//
// Which plates exist is aip.ReadVacRows' answer, out of the committed
// fr-adcharts.json, and the bytes come from the cache cmd/aipdocs filled,
// as for cmd/fuel and cmd/vacgeo: the dataset, the pack and the
// georeference are views of one cycle. The text comes from poppler's
// pdftotext.
package main

import (
	"flag"
	"fmt"
	"log"
	"os"
	"path/filepath"
	"strings"
	"time"

	"github.com/0intro/loxodrome/internal/aip"
	"github.com/0intro/loxodrome/internal/tel"
)

func main() {
	log.SetFlags(0)
	log.SetPrefix("vacphones: ")
	if err := run(); err != nil {
		log.Fatal(err)
	}
}

func run() error {
	outDir := flag.String("out", "public/data", "output directory")
	dataDir := flag.String("data", "public/data", "directory holding fr-adcharts.json and fr-airports.json")
	cacheDir := flag.String("cache", "local/aipdocs-cache", "cmd/aipdocs plate cache root")
	target := flag.String("target", "current", "AIRAC slot: current, next or auto")
	only := flag.String("only", "", "comma-separated ident filter (debug; skips the sanity floor)")
	minRows := flag.Int("min-rows", 80, "sanity floor: aerodromes with a number")
	dump := flag.Bool("dump", false, "print the rows instead of writing the dataset")
	flag.Parse()
	if !*dump {
		if err := aip.PartialOut(*only, *outDir); err != nil {
			return err
		}
	}

	filter := aip.DatasetFilter(*only)
	slots := []struct{ suffix, target string }{{"", "current"}}
	switch *target {
	case "next":
		slots = []struct{ suffix, target string }{{".next", "next"}}
	case "auto":
		slots = append(slots, struct{ suffix, target string }{".next", "next"})
	}

	for _, slot := range slots {
		charts := filepath.Join(*dataDir, "fr-adcharts"+slot.suffix+".json")
		airports := filepath.Join(*dataDir, "fr-airports"+slot.suffix+".json")
		if _, err := os.Stat(charts); err != nil {
			if slot.suffix == "" {
				return fmt.Errorf("%s: not found", charts)
			}
			log.Printf("next: %s not published yet, skipping the slot", filepath.Base(charts))
			continue
		}
		if _, err := os.Stat(airports); err != nil {
			// The next plates can come before the next export: they are
			// read against the current AIP.
			airports = filepath.Join(*dataDir, "fr-airports.json")
		}
		art, meta, err := build(*dataDir, *cacheDir, charts, airports, slot.suffix, filter)
		if err != nil {
			if slot.suffix == "" {
				return err
			}
			log.Printf("next: %v (skipped)", err)
			continue
		}
		if *dump {
			for _, r := range art.Rows {
				fmt.Println(r)
			}
			continue
		}
		if *only == "" && meta.Phones.Aerodromes < *minRows {
			err := fmt.Errorf("only %d aerodromes with a number, want at least %d: the plate cache looks incomplete", meta.Phones.Aerodromes, *minRows)
			if slot.suffix == "" {
				return err
			}
			log.Printf("next: %v (skipped)", err)
			continue
		}
		if len(meta.AtisDiffers) > 0 {
			log.Printf("WARNING: the plate gives the ATIS a number the AIP does not at %v", meta.AtisDiffers)
		}
		if _, err := aip.WriteDataset(*outDir, "fr-vacphones", slot.target, meta.Effective, art, meta); err != nil {
			return err
		}
		log.Printf("%s %s (AIP %s): %d numbers at %d aerodromes, units %v, agreement %v; plates %d, %d with item 2, %d with a radio-failure block, %d missing",
			slot.target, meta.Effective, meta.AipEffective, meta.Phones.Entries, meta.Phones.Aerodromes,
			meta.Phones.Units, meta.Agreement, meta.Plates.Plates, meta.Plates.WithItem,
			meta.Plates.WithFailure, meta.Plates.Missing)
	}
	return nil
}

func build(dataDir, cacheDir, charts, airportsPath, suffix string, keep func(string) bool) (Artifact, Meta, error) {
	effective, err := aip.ReadEffective(filepath.Join(dataDir, "fr-adcharts"+suffix+".meta.json"))
	if err != nil {
		return Artifact{}, Meta{}, err
	}
	aipEffective, err := aip.ReadEffective(strings.TrimSuffix(airportsPath, ".json") + ".meta.json")
	if err != nil {
		return Artifact{}, Meta{}, err
	}
	plateDir := filepath.Join(cacheDir, "vac", aip.EAIPDateSegment(effective))
	if _, err := os.Stat(plateDir); err != nil {
		return Artifact{}, Meta{}, fmt.Errorf("plate cache %s: %w (run cmd/aipdocs first)", plateDir, err)
	}
	vac, err := aip.ReadVacRows(charts)
	if err != nil {
		return Artifact{}, Meta{}, err
	}
	airports, err := readAirports(airportsPath)
	if err != nil {
		return Artifact{}, Meta{}, err
	}
	var counts tel.Counts
	rows, ps, err := readPlates(plateDir, vac, airports, keep, &counts)
	if err != nil {
		return Artifact{}, Meta{}, err
	}
	for _, r := range rows {
		counts.Add(r.phones)
	}
	art, meta := buildArtifact(rows, airports, ps, counts, time.Now(), aip.AiracISO(effective),
		aip.AiracISO(aipEffective), aip.SIAAtlasVACBase(effective), filepath.Base(charts), filepath.Base(airportsPath))
	return art, meta, nil
}

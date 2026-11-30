// Command terrainpack builds the regional terrain packs: for each region one
// PMTiles archive holding every tile of the elevation mosaic over it, at
// every level the app reads, which the Android application downloads whole
// and reads before the network (docs/offline-maps.md, "Terrain packs").
//
// The source is the published mosaic itself, asked of the chart worker tile
// by tile as the app asks, so a pack holds the very bytes pilots are served.
// A tile is in the pack when the worker answers 200 and empty when it
// answers 204, and an address left unanswered refuses the build. A pack
// carries its coverage as cells of the mosaic's complete level
// (regions.go), which the app reads to tell an empty address of the pack
// (the sea, no finer tier) from ground outside it.
//
// A build ends on one decision per region against the edition already
// published (published.go): an unchanged pack is skipped, so pilots hear of
// an update only when its tiles changed. The upload is
// scripts/upload-terrain-packs.sh's, which holds the R2 token.
//
//	go run ./cmd/terrainpack -previous https://charts.loxodrome.fr
//	go run ./cmd/terrainpack -regions fr-overseas -dry-run
//	go run ./cmd/terrainpack -check-published https://charts.loxodrome.fr
package main

import (
	"context"
	"errors"
	"flag"
	"fmt"
	"log"
	"os"
	"os/signal"
	"strings"
	"syscall"
	"time"

	"github.com/0intro/loxodrome/internal/pmtiles"
)

func main() {
	log.SetFlags(0)
	log.SetPrefix("terrainpack: ")
	var (
		names       string
		outDir      string
		tilesURL    string
		manifest    string
		concurrency int
		previous    string
		force       bool
		dryRun      bool
		checkPublic string
	)
	flag.StringVar(&names, "regions", "all", `comma-separated region ids, or "all"`)
	flag.StringVar(&outDir, "out", "local/terrainpack", "directory for terrain-<id>.pmtiles and terrain-<id>.json")
	flag.StringVar(&tilesURL, "tiles", "https://charts.loxodrome.fr/terrain", "the published mosaic, {z}/{x}/{y} under it")
	flag.StringVar(&manifest, "manifest", "public/data/terrain.json", "the mosaic's manifest: its levels, edition and credits")
	flag.IntVar(&concurrency, "concurrency", 16, "requests in flight")
	flag.StringVar(&previous, "previous", "", "chart worker to decide against, as https://charts.loxodrome.fr")
	flag.BoolVar(&force, "force", false, "upload even an unchanged edition, or one that lost tiles")
	flag.BoolVar(&dryRun, "dry-run", false, "print each region's cells and addresses, and exit")
	flag.StringVar(&checkPublic, "check-published", "", "chart worker serving the packs just uploaded: check them, and exit")
	flag.Usage = func() {
		fmt.Fprintln(os.Stderr, "usage: terrainpack [-regions ids] [-out dir] [-previous url] [-force] [-dry-run]")
		fmt.Fprintln(os.Stderr, "       terrainpack -check-published url [-regions ids] [-out dir]")
		flag.PrintDefaults()
	}
	flag.Parse()
	if flag.NArg() > 0 || concurrency < 1 {
		flag.Usage()
		os.Exit(2)
	}
	selected, err := pick(names)
	if err != nil {
		log.Fatal(err)
	}
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()

	if checkPublic != "" {
		// Every region is checked, the failures said each in turn.
		failed := false
		for _, r := range selected {
			rep, err := readReport(outDir, r.ID)
			if err == nil {
				err = checkPublished(ctx, archiveURL(checkPublic, r.ID), rep)
			}
			if err != nil {
				log.Printf("%s: %v", r.ID, err)
				failed = true
				continue
			}
			fmt.Printf("%s: served, digest %s, %s\n", r.ID, rep.Digest, rep.Decision)
		}
		if failed {
			os.Exit(1)
		}
		return
	}
	m, err := readManifest(manifest)
	if err != nil {
		log.Fatal(err)
	}
	if dryRun {
		for _, r := range selected {
			dry(r, m)
		}
		return
	}
	f := newFetcher(strings.TrimRight(tilesURL, "/"))
	version := time.Now().UTC().Format("2006-01-02")
	for _, r := range selected {
		if err := run(ctx, f, r, m, outDir, version, concurrency, previous, force); err != nil {
			log.Fatal(err)
		}
	}
}

// pick returns the regions a comma-separated list of ids names, every one
// for "all".
func pick(names string) ([]region, error) {
	if names == "all" {
		return regions, nil
	}
	var out []region
	for id := range strings.SplitSeq(names, ",") {
		i := -1
		for j, r := range regions {
			if r.ID == strings.TrimSpace(id) {
				i = j
			}
		}
		if i < 0 {
			return nil, fmt.Errorf("unknown region %q", id)
		}
		out = append(out, regions[i])
	}
	return out, nil
}

// run builds one region, decides it against the published edition when
// asked, and says what it built.
func run(ctx context.Context, f *fetcher, r region, m *manifest, outDir, version string, concurrency int, previous string, force bool) error {
	start := time.Now()
	rep, err := build(ctx, f, r, m, outDir, version, concurrency)
	if err != nil {
		return err
	}
	if previous != "" {
		prev, err := readPublished(ctx, archiveURL(previous, r.ID))
		if errors.Is(err, pmtiles.ErrNotPublished) {
			prev, err = nil, nil
		}
		if err != nil {
			return fmt.Errorf("%s: the published edition: %w", r.ID, err)
		}
		rep.Decision, rep.Reason, err = decide(prev, rep, force)
		if err != nil {
			return fmt.Errorf("%s: %w", r.ID, err)
		}
		if err := writeReport(outDir, rep); err != nil {
			return err
		}
	}
	fmt.Printf("%s: %d tiles of %d addresses, %.2f GB, digest %s, %s",
		r.ID, rep.Present, rep.Addresses, float64(rep.Bytes)/1e9, rep.Digest[:16], time.Since(start).Round(time.Second))
	if rep.Decision != "" {
		fmt.Printf(", %s (%s)", rep.Decision, rep.Reason)
	}
	fmt.Println()
	return nil
}

// dry prints a region's cells and the addresses a build would ask, per level.
func dry(r region, m *manifest) {
	cells := cellsOf(r.Boxes)
	addrs := addresses(cells, m.Coarsest, m.Deepest)
	per := map[uint8]int{}
	for _, t := range addrs {
		per[t.z]++
	}
	fmt.Printf("%s: %d cells in %d runs, %d addresses:", r.ID, len(cells), len(runs(cells)), len(addrs))
	for z := m.Coarsest; z <= m.Deepest; z++ {
		fmt.Printf(" z%d %d", z, per[z])
	}
	fmt.Println()
}

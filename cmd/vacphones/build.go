// build.go reads every aerodrome plate of a cycle and writes the numbers
// they print, beside what fr-airports carries from the AIP.

package main

import (
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"sort"
	"time"

	"github.com/0intro/loxodrome/internal/aip"
	"github.com/0intro/loxodrome/internal/pdftext"
	"github.com/0intro/loxodrome/internal/tel"
)

// parserVersion moves when a change to the reading moves the rows.
const parserVersion = 1

// Artifact is the fr-vacphones.json document: a row for each aerodrome
// whose plate prints a number, [ident, phones], each phone tel.Fields.
type Artifact struct {
	Fields      []string `json:"fields"`
	PhoneFields []string `json:"phoneFields"`
	Rows        []any    `json:"rows"`
}

var artifactFields = []string{"ident", "phones"}

// plateStats is what the sidecar reports about the reading pass.
type plateStats struct {
	Plates      int `json:"plates"`      // aerodrome plates the atlas lists and the cache holds
	Missing     int `json:"missing"`     // listed but absent from the cache
	WithItem    int `json:"withItem"`    // carrying item "2 - ATS"
	WithFailure int `json:"withFailure"` // carrying a radio-failure block
}

// Meta is the fr-vacphones.meta.json document. Effective is the plate
// cycle, AipEffective the cycle of the fr-airports the agreement is read
// against.
type Meta struct {
	GeneratedAt  string         `json:"generatedAt"`
	Effective    string         `json:"effective"`
	AipEffective string         `json:"aipEffective"`
	Source       metaSource     `json:"source"`
	Plates       plateStats     `json:"plates"`
	Phones       tel.Counts     `json:"phones"`
	Agreement    map[string]int `json:"agreement"` // "same": the AIP prints it too, "plate": the plate alone
	// AtisDiffers names the aerodromes whose plate gives their ATIS a
	// number the AIP does not.
	AtisDiffers   []string `json:"atisDiffers,omitempty"`
	ParserVersion int      `json:"parserVersion"`
}

type metaSource struct {
	Site     string `json:"site"`
	Plates   string `json:"plates"`
	Dataset  string `json:"dataset"`
	Airports string `json:"airports"`
}

// aerodrome is what fr-airports says of a field: the units of its radios
// and the numbers its AIP prints.
type aerodrome struct {
	radioUnits []string
	phones     []tel.Entry
}

// readAirports reads the committed fr-airports of the slot.
func readAirports(path string) (map[string]aerodrome, error) {
	b, err := os.ReadFile(path)
	if err != nil {
		return nil, err
	}
	var doc struct {
		Fields []string `json:"fields"`
		Rows   [][]any  `json:"rows"`
	}
	if err := json.Unmarshal(b, &doc); err != nil {
		return nil, fmt.Errorf("%s: %w", path, err)
	}
	col := func(name string) int {
		for i, f := range doc.Fields {
			if f == name {
				return i
			}
		}
		return -1
	}
	freqs, phones := col("frequencies"), col("phones")
	if freqs < 0 || phones < 0 {
		return nil, fmt.Errorf("%s: no frequencies or phones column (rebuild it with cmd/fr)", path)
	}
	out := map[string]aerodrome{}
	for _, r := range doc.Rows {
		ident, _ := r[0].(string)
		var a aerodrome
		if fs, ok := r[freqs].([]any); ok {
			for _, f := range fs {
				if f, ok := f.([]any); ok && len(f) > 1 {
					u, _ := f[1].(string)
					a.radioUnits = append(a.radioUnits, u)
				}
			}
		}
		if len(r) > phones {
			if ps, ok := r[phones].([]any); ok {
				for _, p := range ps {
					if p, ok := p.([]any); ok && len(p) == 4 {
						u, _ := p[0].(string)
						n, _ := p[1].(string)
						d, _ := p[2].(string)
						l, _ := p[3].(string)
						a.phones = append(a.phones, tel.Entry{Unit: u, Number: n, Dial: d, Label: l})
					}
				}
			}
		}
		out[ident] = a
	}
	return out, nil
}

// atsUnit returns the unit a field's ATS texts speak for: its TWR, its
// AFIS, else an ATS unit they do not name (cmd/fr's rule).
func atsUnit(units []string) string {
	twr, afis := false, false
	for _, u := range units {
		switch u {
		case tel.TWR:
			twr = true
		case tel.AFIS:
			afis = true
		}
	}
	switch {
	case twr && !afis:
		return tel.TWR
	case afis && !twr:
		return tel.AFIS
	}
	return tel.ATS
}

// row is one aerodrome's numbers.
type row struct {
	ident  string
	phones []tel.Entry
}

// readPlates reads every aerodrome plate of the cycle. A missing pdftotext
// is fatal: without it this command would write a dataset with no row.
func readPlates(dir string, vac []aip.VacRow, airports map[string]aerodrome, keep func(string) bool, c *tel.Counts) ([]row, plateStats, error) {
	var out []row
	var st plateStats
	for _, r := range vac {
		if !keep(r.Ident) || r.Vac == aip.VacHel {
			continue
		}
		path := filepath.Join(dir, aip.SIAVacPlateName(r.Ident, 2))
		data, err := os.ReadFile(path)
		if err != nil {
			st.Missing++
			continue
		}
		st.Plates++
		text, err := pdftext.Run(data, "-layout", "-", "-")
		if err != nil {
			return nil, st, fmt.Errorf("reading %s: %w (poppler-utils is required)", path, err)
		}
		s := plateText(text)
		if _, ok := atsItem(s); ok {
			st.WithItem++
		}
		if _, ok := failureBlock(s); ok {
			st.WithFailure++
		}
		ad := airports[r.Ident]
		es := tel.AtStation(platePhones(s, atsUnit(ad.radioUnits), c), ad.radioUnits)
		if len(es) > 0 {
			out = append(out, row{r.Ident, es})
		}
	}
	sort.Slice(out, func(i, j int) bool { return out[i].ident < out[j].ident })
	return out, st, nil
}

// buildArtifact returns the dataset and its sidecar.
func buildArtifact(rows []row, airports map[string]aerodrome, ps plateStats, counts tel.Counts, now time.Time, effective, aipEffective, platesURL, chartsName, airportsName string) (Artifact, Meta) {
	art := Artifact{Fields: artifactFields, PhoneFields: tel.Fields}
	meta := Meta{
		GeneratedAt:  now.UTC().Format("2006-01-02T15:04:05.000Z"),
		Effective:    effective,
		AipEffective: aipEffective,
		Source: metaSource{
			Site: "https://www.sia.aviation-civile.gouv.fr", Plates: platesURL,
			Dataset: chartsName, Airports: airportsName,
		},
		Plates:        ps,
		Phones:        counts,
		Agreement:     map[string]int{},
		ParserVersion: parserVersion,
	}
	for _, r := range rows {
		aipSide := airports[r.ident].phones
		phones := make([]any, 0, len(r.phones))
		atis := false
		for _, e := range r.phones {
			phones = append(phones, e.Row())
			if hasLine(aipSide, e) {
				meta.Agreement["same"]++
			} else {
				meta.Agreement["plate"]++
				if e.Unit == tel.ATIS && hasUnit(aipSide, tel.ATIS) {
					atis = true
				}
			}
		}
		if atis {
			meta.AtisDiffers = append(meta.AtisDiffers, r.ident)
		}
		art.Rows = append(art.Rows, []any{r.ident, phones})
	}
	return art, meta
}

func hasUnit(es []tel.Entry, unit string) bool {
	for _, e := range es {
		if e.Unit == unit {
			return true
		}
	}
	return false
}

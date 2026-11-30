package main

import (
	"encoding/json"
	"math"
	"os"
	"regexp"
	"slices"
	"testing"
)

func TestRegionsAreWellFormed(t *testing.T) {
	id := regexp.MustCompile(`^[a-z0-9]+(-[a-z0-9]+)*$`)
	seen := map[string]bool{}
	for _, r := range regions {
		if !id.MatchString(r.ID) || seen[r.ID] {
			t.Errorf("region id %q: want a unique lowercase id the worker's route takes", r.ID)
		}
		seen[r.ID] = true
		for _, b := range r.Boxes {
			if b[0] >= b[2] || b[1] >= b[3] || b[0] < -180 || b[2] > 180 || b[1] < -85 || b[3] > 85 {
				t.Errorf("%s: box %v: want west < east and south < north, inside the Mercator range", r.ID, b)
			}
		}
	}
}

// A box snaps outward: the cells holding its corners, and every cell
// between.
func TestCellsSnapOutward(t *testing.T) {
	cells := cellsOf([][4]float64{{2.0, 48.0, 2.5, 48.5}})
	// x: floor((2 + 180) / 360 * 1024) = 517 to floor(182.5 / 360 * 1024) = 519.
	// y: (1 - ln(tan φ + sec φ) / π) / 2 * 1024 is 353.82 at 48.5° and 355.96
	// at 48.0°, rows 353 to 355.
	var want []cell
	for y := uint32(353); y <= 355; y++ {
		for x := uint32(517); x <= 519; x++ {
			want = append(want, cell{x, y})
		}
	}
	if !slices.Equal(cells, want) {
		t.Errorf("cellsOf = %v, want %v", cells, want)
	}
	if got := runs(cells); !slices.Equal(got, [][3]uint32{{353, 517, 519}, {354, 517, 519}, {355, 517, 519}}) {
		t.Errorf("runs = %v", got)
	}
}

// The cell counts move only with the boxes, and a box change is a new
// edition of the whole pack for every pilot holding it.
func TestRegionCellCounts(t *testing.T) {
	want := map[string]int{"fr": 1640, "fr-overseas": 3375}
	for _, r := range regions {
		if got := len(cellsOf(r.Boxes)); got != want[r.ID] {
			t.Errorf("%s: %d cells, want %d", r.ID, got, want[r.ID])
		}
	}
}

// An L of three cells across a z9 boundary: x 531 and 532 have different
// z9 parents (265 and 266), and so does the cell below 532.
var lCells = []cell{{531, 365}, {532, 365}, {532, 366}}

func lSet() map[cell]bool {
	set := map[cell]bool{}
	for _, c := range lCells {
		set[c] = true
	}
	return set
}

func TestCoverageRule(t *testing.T) {
	set := lSet()
	for _, c := range []struct {
		t    tile
		want bool
	}{
		{tile{10, 531, 365}, true},
		{tile{10, 531, 366}, false}, // the L's missing corner
		{tile{10, 530, 365}, false},
		{tile{11, 1063, 731}, true},   // under 531/365
		{tile{11, 1062, 732}, false},  // under 531/366
		{tile{12, 2129, 1467}, true},  // under 532/366
		{tile{12, 2124, 1460}, true},  // under 531/365
		{tile{12, 2124, 1464}, false}, // under 531/366
		{tile{12, 2123, 1460}, false},
		{tile{9, 265, 182}, true}, // over 531/365
		{tile{9, 266, 182}, true}, // over 532/365
		{tile{9, 266, 183}, true}, // over 532/366
		{tile{9, 265, 183}, false},
		{tile{6, 33, 22}, true},
		{tile{6, 34, 22}, false},
		{tile{5, 16, 11}, false}, // below the pack's levels
		{tile{13, 4248, 2920}, false},
	} {
		if got := covers(set, 6, 12, c.t); got != c.want {
			t.Errorf("covers(%v) = %v, want %v", c.t, got, c.want)
		}
	}
}

// addresses is exactly what covers accepts, in TileID order: checked over
// every tile in a window wider than the L at each level.
func TestAddressesAreTheCoverage(t *testing.T) {
	set := lSet()
	addrs := addresses(lCells, 6, 12)
	listed := map[tile]bool{}
	for i, a := range addrs {
		if listed[a] {
			t.Fatalf("addresses lists %v twice", a)
		}
		listed[a] = true
		if i > 0 && addrs[i-1].id() >= a.id() {
			t.Fatalf("addresses out of TileID order at %v", a)
		}
	}
	for z := uint8(6); z <= 12; z++ {
		lo := func(v uint32) uint32 {
			if z >= cellZoom {
				return v<<(z-cellZoom) - 2
			}
			return v>>(cellZoom-z) - 1
		}
		hi := func(v uint32) uint32 {
			if z >= cellZoom {
				return (v+1)<<(z-cellZoom) + 2
			}
			return v>>(cellZoom-z) + 2
		}
		for x := lo(531); x <= hi(532); x++ {
			for y := lo(365); y <= hi(366); y++ {
				a := tile{z, x, y}
				if covers(set, 6, 12, a) != listed[a] {
					t.Errorf("%v: covers %v, listed %v", a, covers(set, 6, 12, a), listed[a])
				}
			}
		}
	}
	if want := 3 + 12 + 48 + 3 + 2 + 1 + 1; len(addrs) != want {
		t.Errorf("%d addresses, want %d", len(addrs), want)
	}
}

// Every aerodrome of the French AIP data lies inside its pack with 20 NM
// around it: the metropolitan ones in fr, the overseas ones in fr-overseas.
func TestAerodromesInsideTheirPack(t *testing.T) {
	b, err := os.ReadFile("../../public/data/fr-airports.json")
	if err != nil {
		t.Fatal(err)
	}
	var data struct {
		Fields []string `json:"fields"`
		Rows   [][]any  `json:"rows"`
	}
	if err := json.Unmarshal(b, &data); err != nil {
		t.Fatal(err)
	}
	col := map[string]int{}
	for i, f := range data.Fields {
		col[f] = i
	}
	sets := map[string]map[cell]bool{}
	for _, r := range regions {
		sets[r.ID] = map[cell]bool{}
		for _, c := range cellsOf(r.Boxes) {
			sets[r.ID][c] = true
		}
	}
	n := map[string]int{}
	for _, row := range data.Rows {
		ident, _ := row[col["ident"]].(string)
		lat, _ := row[col["lat"]].(float64)
		lon, _ := row[col["lon"]].(float64)
		id := "fr-overseas"
		if lat >= 41 && lat <= 51.6 && lon >= -6 && lon <= 10.5 {
			id = "fr"
		}
		n[id]++
		for _, p := range disc(lat, lon, 20) {
			x0, y0, _, _ := tileRange(cellZoom, [4]float64{p[1], p[0], p[1], p[0]})
			if !sets[id][cell{x0, y0}] {
				t.Errorf("%s (%.3f, %.3f): the point %.3f, %.3f, 20 NM out, lies outside %s", ident, lat, lon, p[0], p[1], id)
				break
			}
		}
	}
	if n["fr"] < 700 || n["fr-overseas"] < 100 {
		t.Errorf("read %d metropolitan and %d overseas aerodromes, too few to trust", n["fr"], n["fr-overseas"])
	}
}

// disc is the centre and 72 points on the circle nm nautical miles around
// it, as latitude, longitude pairs.
func disc(lat, lon, nm float64) [][2]float64 {
	d := nm / 60
	out := [][2]float64{{lat, lon}}
	for i := range 72 {
		a := 2 * math.Pi * float64(i) / 72
		out = append(out, [2]float64{lat + d*math.Cos(a), lon + d*math.Sin(a)/math.Cos(lat*math.Pi/180)})
	}
	return out
}

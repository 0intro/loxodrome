package main

import (
	"bytes"
	"compress/gzip"
	"context"
	"encoding/json"
	"flag"
	"fmt"
	"math"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"testing"
	"time"

	"github.com/0intro/loxodrome/internal/pmtiles"
	"github.com/0intro/loxodrome/internal/terrain"
)

var update = flag.Bool("update", false, "rewrite tests/fixtures/terrain-pack-mini.pmtiles")

const fixturePath = "../../tests/fixtures/terrain-pack-mini.pmtiles"

// The test region is the L of regions_test.go, each cell named by a box
// around its centre.
var miniRegion = region{ID: "mini", Name: "Mini", Boxes: func() [][4]float64 {
	var boxes [][4]float64
	for _, c := range lCells {
		lon := (float64(c.x)+0.5)/1024*360 - 180
		lat := math.Atan(math.Sinh(math.Pi*(1-2*(float64(c.y)+0.5)/1024))) * 180 / math.Pi
		boxes = append(boxes, [4]float64{lon - 0.01, lat - 0.01, lon + 0.01, lat + 0.01})
	}
	return boxes
}()}

var testManifest = &manifest{
	Deepest:  12,
	Coarsest: 6,
	Edition:  "test-edition",
	Regions: []struct {
		ID          string     `json:"id"`
		Attribution string     `json:"attribution"`
		Bounds      [4]float64 `json:"bounds"`
	}{
		{ID: "glo30", Attribution: "GLO-30 credit", Bounds: [4]float64{-180, -60, 180, 84}},
		{ID: "nasadem", Attribution: "NASADEM credit", Bounds: [4]float64{38, 38, 51, 44}},
	},
}

// fixtureEmpty is what the fixture's mosaic leaves empty: the corner cell
// 532/366 and everything under it, the sea at the complete level, and one
// z12 tile under 531/365, where no finer tier reaches.
func fixtureEmpty(t tile) bool {
	if t.z >= cellZoom && t.x>>(t.z-cellZoom) == 532 && t.y>>(t.z-cellZoom) == 366 {
		return true
	}
	return t == tile{12, 2125, 1462}
}

// elevation is the synthetic ground of a tile: one value over the whole
// tile, which the app's spec reads back to know which tile it decoded.
func elevation(t tile) int16 {
	return int16(100*int(t.z) + int(t.x%10)*10 + int(t.y%10))
}

// encodeTile encodes a constant tile, its extremes 5 m either side, at a
// gzip level of its own when level is not 0.
func encodeTile(tb testing.TB, t tile, shift int16, level int) []byte {
	tb.Helper()
	v := elevation(t) + shift
	tl := &terrain.Tile{Z: int(t.z), X: int(t.x), Y: int(t.y)}
	tl.Mean = make([]int16, terrain.Pixels)
	tl.Max = make([]int16, terrain.Pixels)
	tl.Min = make([]int16, terrain.Pixels)
	for i := range tl.Mean {
		tl.Mean[i], tl.Max[i], tl.Min[i] = v, v+5, v-5
	}
	if level == 0 {
		b, err := terrain.Encode(tl)
		if err != nil {
			tb.Fatal(err)
		}
		return b
	}
	payload, err := terrain.Payload(tl)
	if err != nil {
		tb.Fatal(err)
	}
	var out bytes.Buffer
	zw, err := gzip.NewWriterLevel(&out, level)
	if err != nil {
		tb.Fatal(err)
	}
	zw.Write(payload)
	zw.Close()
	return out.Bytes()
}

// mosaic serves synthetic tiles as the chart worker's terrain route does:
// the Origin gate, 200 with the tile, 204 where empty says. answer, when it
// handles an address, writes its own response instead.
type mosaic struct {
	empty  func(tile) bool
	shift  func(tile) int16
	level  int
	answer func(tile, http.ResponseWriter) bool
}

func (m mosaic) fetcher(t *testing.T) *fetcher {
	t.Helper()
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Origin") != appOrigin {
			http.Error(w, "forbidden", http.StatusForbidden)
			return
		}
		var a tile
		if _, err := fmt.Sscanf(r.URL.Path, "/%d/%d/%d", &a.z, &a.x, &a.y); err != nil {
			http.NotFound(w, r)
			return
		}
		if m.answer != nil && m.answer(a, w) {
			return
		}
		if m.empty != nil && m.empty(a) {
			w.WriteHeader(http.StatusNoContent)
			return
		}
		var shift int16
		if m.shift != nil {
			shift = m.shift(a)
		}
		_, _ = w.Write(encodeTile(t, a, shift, m.level))
	}))
	t.Cleanup(srv.Close)
	f := newFetcher(srv.URL)
	f.pause = func(int) time.Duration { return 0 }
	return f
}

func buildMini(t *testing.T, m mosaic, dir string) (*report, error) {
	t.Helper()
	return build(context.Background(), m.fetcher(t), miniRegion, testManifest, dir, "2026-11-29", 4)
}

func openArchive(t *testing.T, path string) *pmtiles.Reader {
	t.Helper()
	f, err := os.Open(path)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { f.Close() })
	info, err := f.Stat()
	if err != nil {
		t.Fatal(err)
	}
	rd, err := pmtiles.Open(f, info.Size())
	if err != nil {
		t.Fatal(err)
	}
	return rd
}

func TestBuildHoldsWhatIsServed(t *testing.T) {
	dir := t.TempDir()
	rep, err := buildMini(t, mosaic{empty: fixtureEmpty}, dir)
	if err != nil {
		t.Fatal(err)
	}
	addrs := addresses(lCells, 6, 12)
	empty := 0
	for _, a := range addrs {
		if fixtureEmpty(a) {
			empty++
		}
	}
	if rep.Addresses != len(addrs) || rep.Absent != empty || rep.Present != len(addrs)-empty {
		t.Errorf("report %d addresses, %d present, %d absent, want %d, %d, %d", rep.Addresses, rep.Present, rep.Absent, len(addrs), len(addrs)-empty, empty)
	}
	rd := openArchive(t, filepath.Join(dir, archiveName("mini")))
	for _, a := range addrs {
		got, err := rd.Get(a.z, a.x, a.y)
		if err != nil {
			t.Fatal(err)
		}
		switch {
		case fixtureEmpty(a) && got != nil:
			t.Errorf("%v: held, served empty", a)
		case !fixtureEmpty(a) && !bytes.Equal(got, encodeTile(t, a, 0, 0)):
			t.Errorf("%v: held bytes differ from those served", a)
		}
	}
	var meta map[string]any
	if err := rd.Metadata(&meta); err != nil {
		t.Fatal(err)
	}
	cells, _ := json.Marshal(meta["loxodrome:cells"])
	want, _ := json.Marshal(runs(lCells))
	if string(cells) != string(want) {
		t.Errorf("loxodrome:cells = %s, want %s", cells, want)
	}
	for k, v := range map[string]any{
		"loxodrome:region":   "mini",
		"loxodrome:cellZoom": 10.0,
		"loxodrome:levels":   []any{6.0, 12.0},
		"loxodrome:digest":   rep.Digest,
		"loxodrome:mosaic":   "test-edition",
		"format":             "loxterr1",
		"version":            "2026-11-29",
		"attribution":        "GLO-30 credit",
	} {
		if !reflect.DeepEqual(meta[k], v) {
			t.Errorf("metadata %s = %v, want %v", k, meta[k], v)
		}
	}
	if h := rd.Header(); h.MinZoom != 6 || h.MaxZoom != 12 || h.TileType != pmtiles.TileTypeUnknown {
		t.Errorf("header zooms %d to %d, type %d", h.MinZoom, h.MaxZoom, h.TileType)
	}
	if _, err := readReport(dir, "mini"); err != nil {
		t.Errorf("report: %v", err)
	}
}

func TestBuildRefuses(t *testing.T) {
	other := tile{10, 531, 365}
	for _, c := range []struct {
		name string
		m    mosaic
		want string
	}{
		{"a tile naming another address", mosaic{answer: func(a tile, w http.ResponseWriter) bool {
			if a == (tile{11, 1063, 731}) {
				_, _ = w.Write(encodeTile(t, other, 0, 0))
				return true
			}
			return false
		}}, "the bytes name 10/531/365"},
		{"an address the worker keeps failing", mosaic{answer: func(a tile, w http.ResponseWriter) bool {
			if a == (tile{12, 2124, 1460}) {
				w.WriteHeader(http.StatusBadGateway)
				return true
			}
			return false
		}}, "6 tries"},
		{"an address the worker refuses", mosaic{answer: func(a tile, w http.ResponseWriter) bool {
			if a.z == 9 {
				w.WriteHeader(http.StatusForbidden)
				return true
			}
			return false
		}}, "HTTP 403"},
		{"bytes that are no tile", mosaic{answer: func(a tile, w http.ResponseWriter) bool {
			if a.z == 8 {
				_, _ = w.Write([]byte("<html>a portal</html>"))
				return true
			}
			return false
		}}, "gzip"},
		{"a level the worker serves empty", mosaic{empty: func(a tile) bool { return a.z == 7 }}, "level 7 holds no tile"},
	} {
		dir := t.TempDir()
		_, err := buildMini(t, c.m, dir)
		if err == nil || !strings.Contains(err.Error(), c.want) {
			t.Errorf("%s: build = %v, want an error naming %q", c.name, err, c.want)
		}
		if _, err := os.Stat(filepath.Join(dir, archiveName("mini"))); err == nil {
			t.Errorf("%s: an archive was left", c.name)
		}
	}
}

// The digest follows the ground and nothing else: another gzip level for
// the same payloads keeps it, a metre moved on one tile changes it, and the
// same build twice is the same bytes.
func TestDigestFollowsTheGround(t *testing.T) {
	a, err := buildMini(t, mosaic{empty: fixtureEmpty}, t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	again, err := buildMini(t, mosaic{empty: fixtureEmpty}, t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	if again.SHA256 != a.SHA256 || again.Digest != a.Digest {
		t.Errorf("a rebuild is %s / %s, the first %s / %s", again.SHA256, again.Digest, a.SHA256, a.Digest)
	}
	fast, err := buildMini(t, mosaic{empty: fixtureEmpty, level: gzip.BestSpeed}, t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	if fast.Digest != a.Digest || fast.SHA256 == a.SHA256 {
		t.Errorf("another gzip level: digest %s (want %s), archive %s (want other bytes)", fast.Digest, a.Digest, fast.SHA256)
	}
	moved, err := buildMini(t, mosaic{empty: fixtureEmpty, shift: func(x tile) int16 {
		if x == (tile{12, 2128, 1460}) {
			return 1
		}
		return 0
	}}, t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	if moved.Digest == a.Digest {
		t.Error("a metre moved on one tile kept the digest")
	}
}

// TestFixtureIsCurrent rebuilds the fixture the app's specs read
// (tests/terrainPack.spec.ts) and compares it with the committed one by
// MEANING: the header, the metadata and each address's payload, never the
// gzip bytes, which another Go may write otherwise. -update rewrites it.
func TestFixtureIsCurrent(t *testing.T) {
	dir := t.TempDir()
	if _, err := buildMini(t, mosaic{empty: fixtureEmpty}, dir); err != nil {
		t.Fatal(err)
	}
	built := filepath.Join(dir, archiveName("mini"))
	if *update {
		b, err := os.ReadFile(built)
		if err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(fixturePath, b, 0o644); err != nil {
			t.Fatal(err)
		}
		return
	}
	want := openArchive(t, fixturePath)
	got := openArchive(t, built)
	if hw, hg := want.Header(), got.Header(); hw.MinZoom != hg.MinZoom || hw.MaxZoom != hg.MaxZoom || hw.TileType != hg.TileType ||
		hw.MinLonE7 != hg.MinLonE7 || hw.MaxLatE7 != hg.MaxLatE7 || hw.AddressedTiles != hg.AddressedTiles {
		t.Errorf("header %+v, committed %+v (go test ./cmd/terrainpack -run Fixture -update)", hg, hw)
	}
	var mw, mg map[string]any
	if err := want.Metadata(&mw); err != nil {
		t.Fatal(err)
	}
	if err := got.Metadata(&mg); err != nil {
		t.Fatal(err)
	}
	if !reflect.DeepEqual(mw, mg) {
		t.Errorf("metadata %v, committed %v (go test ./cmd/terrainpack -run Fixture -update)", mg, mw)
	}
	for _, a := range addresses(lCells, 6, 12) {
		bw, err := want.Get(a.z, a.x, a.y)
		if err != nil {
			t.Fatal(err)
		}
		bg, err := got.Get(a.z, a.x, a.y)
		if err != nil {
			t.Fatal(err)
		}
		if (bw == nil) != (bg == nil) {
			t.Errorf("%v: committed holds %v, built %v", a, bw != nil, bg != nil)
			continue
		}
		if bw == nil {
			continue
		}
		pw, err := terrain.PayloadOf(bw)
		if err != nil {
			t.Fatal(err)
		}
		pg, err := terrain.PayloadOf(bg)
		if err != nil {
			t.Fatal(err)
		}
		if !bytes.Equal(pw, pg) {
			t.Errorf("%v: the committed payload differs", a)
		}
	}
}

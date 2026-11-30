// regions.go names the packs and the ground each covers, and holds the
// coverage rule the app applies to the cells a pack carries.
//
// A region is a list of boxes, snapped outward to CELLS: tiles of the
// mosaic's complete level, the level that covers the whole world (z10,
// GLO-90, map/terrain.ts completeLevel). The cells travel in the archive's
// metadata as integers, so the app decides what a pack covers with the
// builder's own arithmetic and never with a float test of its own that
// could disagree at an edge. Inside the cells a pack's missing tile is an
// answer (the open sea at the complete level and coarser, no finer tier
// deeper), so the two sides must agree exactly.
//
// Coastal waters are kept generous: a sea tile weighs nothing (the mosaic
// holds none), and a covered one answers the sea offline where an uncovered
// one would leave the ground unknown.

package main

import (
	"cmp"
	"maps"
	"math"
	"slices"

	"github.com/0intro/loxodrome/internal/pmtiles"
)

// cellZoom is the mosaic's complete level, the level of a pack's cells.
const cellZoom = 10

// A region is one pack: its id (the archive's name, terrain-<id>, and the
// app's catalogue key, offline/terrainPacks.ts), its name in the archive's
// metadata, and its boxes, each west, south, east, north in degrees.
type region struct {
	ID    string
	Name  string
	Boxes [][4]float64
}

// regions are the packs built. A box change rolls the pack's edition, a
// download of the whole pack for every pilot holding it, so the boxes reach
// past the land they are drawn for: every aerodrome of the French AIP data
// lies inside its pack with 20 NM around it (regions_test.go).
var regions = []region{
	{ID: "fr", Name: "France", Boxes: [][4]float64{
		{-5.8, 47.0, 8.7, 51.6}, // Brittany to Alsace, the Channel and the Ardennes
		{-3.6, 43.0, 8.1, 47.0}, // the Atlantic coast to the Alps
		{-2.3, 41.9, 8.1, 43.0}, // the Pyrenees and the Mediterranean coast
		{8.0, 40.9, 10.2, 43.5}, // Corsica
	}},
	{ID: "fr-overseas", Name: "Overseas France", Boxes: [][4]float64{
		{-63.6, 14.0, -60.4, 18.7},     // the Antilles, Martinique to Saint-Martin, and the islands between
		{-55.1, 1.6, -51.1, 6.3},       // French Guiana
		{-57.0, 46.2, -55.6, 47.6},     // Saint-Pierre-et-Miquelon
		{54.9, -21.9, 56.2, -20.3},     // Réunion
		{44.7, -13.3, 45.7, -12.3},     // Mayotte
		{163.1, -23.1, 168.6, -19.2},   // New Caledonia and the Loyalty Islands
		{-153.4, -24.4, -134.3, -8.3},  // French Polynesia, its five archipelagos
		{-178.7, -14.9, -175.6, -12.7}, // Wallis and Futuna
	}},
}

// A cell is a tile of the complete level.
type cell struct {
	x, y uint32
}

// A tile is one address of the mosaic.
type tile struct {
	z    uint8
	x, y uint32
}

func (t tile) id() uint64 { return pmtiles.ZxyToID(t.z, t.x, t.y) }

// tileRange is the window of tiles at level z covering a box, edges
// included: the tiles holding its corners and every tile between.
func tileRange(z uint8, b [4]float64) (x0, y0, x1, y1 uint32) {
	n := float64(uint32(1) << z)
	lonX := func(lon float64) float64 { return (lon + 180) / 360 * n }
	latY := func(lat float64) float64 {
		lat = math.Max(-85.05112878, math.Min(85.05112878, lat))
		r := lat * math.Pi / 180
		return (1 - math.Log(math.Tan(r)+1/math.Cos(r))/math.Pi) / 2 * n
	}
	clamp := func(v float64) uint32 {
		return uint32(math.Max(0, math.Min(n-1, math.Floor(v))))
	}
	return clamp(lonX(b[0])), clamp(latY(b[3])), clamp(lonX(b[2])), clamp(latY(b[1]))
}

// cellsOf returns the cells under the boxes, sorted by row, then column.
func cellsOf(boxes [][4]float64) []cell {
	seen := map[cell]bool{}
	for _, b := range boxes {
		x0, y0, x1, y1 := tileRange(cellZoom, b)
		for y := y0; y <= y1; y++ {
			for x := x0; x <= x1; x++ {
				seen[cell{x, y}] = true
			}
		}
	}
	out := slices.Collect(maps.Keys(seen))
	slices.SortFunc(out, func(a, b cell) int {
		return cmp.Or(cmp.Compare(a.y, b.y), cmp.Compare(a.x, b.x))
	})
	return out
}

// runs folds sorted cells into rows of consecutive columns, [y, x0, x1]
// each: the form the metadata carries (loxodrome:cells).
func runs(cells []cell) [][3]uint32 {
	var out [][3]uint32
	for _, c := range cells {
		if n := len(out); n > 0 && out[n-1][0] == c.y && out[n-1][2]+1 == c.x {
			out[n-1][2] = c.x
			continue
		}
		out = append(out, [3]uint32{c.y, c.x, c.x})
	}
	return out
}

// covers reports whether a tile lies in the coverage of cells, levels lo to
// hi: at the complete level and deeper, when its ancestor there is a cell,
// and above it, when a cell lies under it. offline/terrainPacks.ts covers
// is the same rule over the same integers.
func covers(set map[cell]bool, lo, hi uint8, t tile) bool {
	if t.z < lo || t.z > hi {
		return false
	}
	if t.z >= cellZoom {
		k := t.z - cellZoom
		return set[cell{t.x >> k, t.y >> k}]
	}
	k := cellZoom - t.z
	for c := range set {
		if c.x>>k == t.x && c.y>>k == t.y {
			return true
		}
	}
	return false
}

// addresses returns every tile the cells cover at levels lo to hi, in
// TileID order, the order the archive is written in.
func addresses(cells []cell, lo, hi uint8) []tile {
	var out []tile
	above := map[tile]bool{}
	for z := lo; z <= hi; z++ {
		for _, c := range cells {
			if z < cellZoom {
				k := cellZoom - z
				t := tile{z, c.x >> k, c.y >> k}
				if !above[t] {
					above[t] = true
					out = append(out, t)
				}
				continue
			}
			k := z - cellZoom
			for dy := range uint32(1) << k {
				for dx := range uint32(1) << k {
					out = append(out, tile{z, c.x<<k + dx, c.y<<k + dy})
				}
			}
		}
	}
	slices.SortFunc(out, func(a, b tile) int { return cmp.Compare(a.id(), b.id()) })
	return out
}

// cellBounds is the union of the cells' tiles: west, south, east, north.
func cellBounds(cells []cell) [4]float64 {
	n := float64(uint32(1) << cellZoom)
	lon := func(x uint32) float64 { return float64(x)/n*360 - 180 }
	lat := func(y uint32) float64 {
		return math.Atan(math.Sinh(math.Pi*(1-2*float64(y)/n))) * 180 / math.Pi
	}
	b := [4]float64{180, 90, -180, -90}
	for _, c := range cells {
		b[0] = min(b[0], lon(c.x))
		b[2] = max(b[2], lon(c.x+1))
		b[1] = min(b[1], lat(c.y+1))
		b[3] = max(b[3], lat(c.y))
	}
	return b
}

// meets reports whether a box and any of the region's boxes overlap.
func (r region) meets(b [4]float64) bool {
	for _, a := range r.Boxes {
		if a[0] < b[2] && b[0] < a[2] && a[1] < b[3] && b[1] < a[3] {
			return true
		}
	}
	return false
}

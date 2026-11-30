package main

import (
	"fmt"
	"math"
	"reflect"
	"slices"
	"sort"
	"strings"
	"testing"
	"time"

	"github.com/0intro/loxodrome/internal/aixm5"
	"github.com/0intro/loxodrome/internal/aixm5build"
)

const sampleOFMX = `<?xml version="1.0" encoding="utf-8"?>
<OFMX-Snapshot version="0.1" effective="2026-08-13T12:33:32Z">
  <Ase>
    <AseUid mid="m-fir" region="LI"><codeType>FIR</codeType><codeId>LI6C8E8</codeId></AseUid>
    <txtName>MILANO</txtName><codeClass>G</codeClass>
    <codeDistVerUpper>STD</codeDistVerUpper><valDistVerUpper>195</valDistVerUpper><uomDistVerUpper>FL</uomDistVerUpper>
    <codeDistVerLower>HEI</codeDistVerLower><valDistVerLower>0</valDistVerLower><uomDistVerLower>FT</uomDistVerLower>
  </Ase>
  <Ase>
    <AseUid mid="m-p" region="LI"><codeType>P</codeType><codeId>LIP215</codeId></AseUid>
    <txtName>LI P215 - SALUZZO</txtName>
  </Ase>
  <Ase>
    <AseUid mid="m-park" region="LI"><codeType>P</codeType><codeId>LIPARK</codeId></AseUid>
    <txtName>PARCO NAZIONALE GRAN PARADISO</txtName>
    <codeDistVerUpper>HEI</codeDistVerUpper><valDistVerUpper>1600</valDistVerUpper><uomDistVerUpper>FT</uomDistVerUpper>
  </Ase>
  <Ase>
    <AseUid mid="m-nra" region="LI"><codeType>NRA</codeType><codeId>LINRA</codeId></AseUid>
    <txtName>SACRA DI SAN MICHELE</txtName>
  </Ase>
  <Ase>
    <AseUid mid="m-vas" region="LI"><codeType>VAS</codeType><codeId>LIVAS</codeId></AseUid>
    <txtName>VOLCANIC ASH CLOUD SECTOR C2</txtName>
  </Ase>
  <Ase>
    <AseUid mid="m-circle" region="LI"><codeType>D</codeType><codeId>LICIRC</codeId></AseUid>
    <txtName>ROUND DANGER</txtName>
  </Ase>
  <Abd>
    <AbdUid mid="b1"><AseUid mid="m-fir" region="LI"><codeType>FIR</codeType><codeId>LI6C8E8</codeId></AseUid></AbdUid>
    <Avx><codeType>GRC</codeType><geoLat>45.00000000N</geoLat><geoLong>007.00000000E</geoLong></Avx>
    <Avx><codeType>GRC</codeType><geoLat>45.10000000N</geoLat><geoLong>007.10000000E</geoLong></Avx>
    <Avx><codeType>FNT</codeType><GbrUid><txtName>FRANCE_ITALY</txtName></GbrUid><geoLat>45.20000000N</geoLat><geoLong>006.90000000E</geoLong></Avx>
  </Abd>
  <Abd>
    <AbdUid mid="b2"><AseUid mid="m-p" region="LI"><codeType>P</codeType><codeId>LIP215</codeId></AseUid></AbdUid>
    <Avx><codeType>GRC</codeType><geoLat>44.60000000N</geoLat><geoLong>007.40000000E</geoLong></Avx>
    <Avx><codeType>GRC</codeType><geoLat>44.70000000N</geoLat><geoLong>007.50000000E</geoLong></Avx>
    <Avx><codeType>GRC</codeType><geoLat>44.60000000N</geoLat><geoLong>007.60000000E</geoLong></Avx>
  </Abd>
  <Abd>
    <AbdUid mid="b3"><AseUid mid="m-park" region="LI"><codeType>P</codeType><codeId>LIPARK</codeId></AseUid></AbdUid>
    <Avx><codeType>GRC</codeType><geoLat>45.50000000N</geoLat><geoLong>007.20000000E</geoLong></Avx>
    <Avx><codeType>GRC</codeType><geoLat>45.60000000N</geoLat><geoLong>007.30000000E</geoLong></Avx>
    <Avx><codeType>GRC</codeType><geoLat>45.50000000N</geoLat><geoLong>007.40000000E</geoLong></Avx>
  </Abd>
  <Abd>
    <AbdUid mid="b4"><AseUid mid="m-nra" region="LI"><codeType>NRA</codeType><codeId>LINRA</codeId></AseUid></AbdUid>
    <Avx><codeType>GRC</codeType><geoLat>45.10000000N</geoLat><geoLong>007.30000000E</geoLong></Avx>
    <Avx><codeType>GRC</codeType><geoLat>45.20000000N</geoLat><geoLong>007.40000000E</geoLong></Avx>
    <Avx><codeType>GRC</codeType><geoLat>45.10000000N</geoLat><geoLong>007.50000000E</geoLong></Avx>
  </Abd>
  <Abd>
    <AbdUid mid="b5"><AseUid mid="m-circle" region="LI"><codeType>D</codeType><codeId>LICIRC</codeId></AseUid></AbdUid>
    <Avx><codeType>CWA</codeType><geoLat>45.76659938N</geoLat><geoLong>006.90000000E</geoLong>
      <geoLatArc>45.71666667N</geoLatArc><geoLongArc>006.90000000E</geoLongArc></Avx>
  </Abd>
  <Gbr>
    <GbrUid><txtName>FRANCE_ITALY</txtName></GbrUid>
    <Gbv><geoLat>45.20000000N</geoLat><geoLong>006.90000000E</geoLong></Gbv>
    <Gbv><geoLat>45.15000000N</geoLat><geoLong>006.95000000E</geoLong></Gbv>
    <Gbv><geoLat>45.00000000N</geoLat><geoLong>007.00000000E</geoLong></Gbv>
  </Gbr>
  <Ahp>
    <AhpUid mid="a1" region="LI"><codeId>LIMW</codeId></AhpUid>
    <txtName>AOSTA</txtName><codeType>AD</codeType>
    <geoLat>45.73833333N</geoLat><geoLong>007.36861111E</geoLong>
    <valElev>1791</valElev><uomDistVer>FT</uomDistVer>
  </Ahp>
  <Rwy>
    <RwyUid mid="r1"><AhpUid mid="a1" region="LI"><codeId>LIMW</codeId></AhpUid><txtDesig>09/27</txtDesig></RwyUid>
    <valLen>1500</valLen><valWid>30</valWid><uomDimRwy>M</uomDimRwy><codeComposition>ASPH</codeComposition>
  </Rwy>
  <Vor>
    <VorUid mid="v1" region="LI"><codeId>CSL</codeId><geoLat>45.21972222N</geoLat><geoLong>007.64955556E</geoLong></VorUid>
    <txtName>CASELLE</txtName><valFreq>116.75</valFreq><uomFreq>MHZ</uomFreq>
  </Vor>
  <Dme>
    <DmeUid mid="d1" region="LI"><codeId>CSL</codeId><geoLat>45.21972222N</geoLat><geoLong>007.64955556E</geoLong></DmeUid>
    <VorUid mid="v1" region="LI"><codeId>CSL</codeId></VorUid>
    <txtName>CASELLE</txtName>
  </Dme>
  <Ndb>
    <NdbUid mid="n1" region="LI"><codeId>SVC</codeId><geoLat>45.74527778N</geoLat><geoLong>007.71527778E</geoLong></NdbUid>
    <txtName>SAINT-VINCENT</txtName><valFreq>418</valFreq><uomFreq>KHZ</uomFreq>
  </Ndb>
  <Dpn>
    <DpnUid mid="p1" region="LI"><codeId>MMNW1=LA SALLE</codeId><geoLat>45.74555556N</geoLat><geoLong>007.07111111E</geoLong></DpnUid>
    <codeType>VFR-MRP</codeType><txtName>LA SALLE</txtName>
  </Dpn>
</OFMX-Snapshot>`

func decodeSample(t *testing.T) *Snapshot {
	t.Helper()
	snap, err := DecodeOFMX(strings.NewReader(sampleOFMX))
	if err != nil {
		t.Fatal(err)
	}
	return snap
}

func TestDecodeOFMXCoordinates(t *testing.T) {
	snap := decodeSample(t)
	if snap.Effective != "2026-08-13T12:33:32Z" {
		t.Errorf("effective = %q", snap.Effective)
	}
	if len(snap.Airspaces) != 6 {
		t.Fatalf("got %d airspaces", len(snap.Airspaces))
	}
	// OFMX writes decimal degrees with a hemisphere suffix.
	if len(snap.Airports) != 1 || snap.Airports[0].Lat < 45.73 || snap.Airports[0].Lat > 45.74 {
		t.Errorf("aerodrome position wrong: %+v", snap.Airports)
	}
	if len(snap.Airports[0].Runways) != 1 || snap.Airports[0].Runways[0].Designator != "09/27" {
		t.Errorf("runway not joined to its aerodrome: %+v", snap.Airports[0].Runways)
	}
}

// TestProhibitedVersusPark is the split that keeps 200 national parks
// from being drawn as prohibited airspace.
func TestProhibitedVersusPark(t *testing.T) {
	snap := decodeSample(t)
	var stats buildStats
	rows, nature := airspaceRows(snap, &stats)

	byID := map[string]string{}
	for _, r := range rows {
		byID[r.ID] = r.Type
	}
	if byID["LIP215"] != "P" {
		t.Errorf("a designated prohibited area must stay P, got %q", byID["LIP215"])
	}
	if _, drawn := byID["LIPARK"]; drawn {
		t.Error("a national park must not be drawn as airspace")
	}
	if _, drawn := byID["LINRA"]; drawn {
		t.Error("a nature reserve must not be drawn as airspace")
	}
	if len(nature) != 2 {
		t.Fatalf("got %d nature zones, want the park and the reserve", len(nature))
	}
	// The volcanic-ash contingency sector is not drawn either.
	if _, drawn := byID["LIVAS"]; drawn {
		t.Error("a volcanic-ash contingency sector must not be drawn")
	}
	if stats.skippedType != 1 {
		t.Errorf("skippedType = %d, want the ash sector counted", stats.skippedType)
	}
}

// The app reads a FIR row's first four letters as the ICAO indicator a
// NOTAM fetch asks it by, and the snapshot of 2026-11-23 codes Italy's FIRs
// by their names: its MILANO must not read as a FIR MILA.
func TestFirIDNamesNoIndicator(t *testing.T) {
	for _, tc := range []struct{ code, want string }{
		{"LI6C8E8", "LI6C8E8"},
		{"MILANO", "LI-MILANO"},
	} {
		snap, err := DecodeOFMX(strings.NewReader(strings.ReplaceAll(sampleOFMX, "LI6C8E8", tc.code)))
		if err != nil {
			t.Fatal(err)
		}
		var stats buildStats
		rows, _ := airspaceRows(snap, &stats)
		var ids []string
		for _, r := range rows {
			if r.Type == "FIR" {
				ids = append(ids, r.ID)
			}
		}
		if len(ids) != 1 || ids[0] != tc.want {
			t.Errorf("FIR coded %s: ids %q, want %q", tc.code, ids, tc.want)
		}
	}
}

// The snapshot of 2026-11-23 files the model flying fields and the
// military helicopter areas, MODEL and MTA before, under one code, DRA.
func TestDroneAreaIsActivity(t *testing.T) {
	const area = `<Ase>
    <AseUid mid="m-dra" region="LI"><codeType>DRA</codeType><codeId>0171221A41</codeId></AseUid>
    <txtName>FONTANONE</txtName>
  </Ase>
  <Abd>
    <AbdUid mid="b-dra"><AseUid mid="m-dra" region="LI"><codeType>DRA</codeType><codeId>0171221A41</codeId></AseUid></AbdUid>
    <Avx><codeType>GRC</codeType><geoLat>45.00000000N</geoLat><geoLong>007.00000000E</geoLong></Avx>
    <Avx><codeType>GRC</codeType><geoLat>45.10000000N</geoLat><geoLong>007.10000000E</geoLong></Avx>
    <Avx><codeType>GRC</codeType><geoLat>45.00000000N</geoLat><geoLong>007.20000000E</geoLong></Avx>
  </Abd>
</OFMX-Snapshot>`
	snap, err := DecodeOFMX(strings.NewReader(strings.Replace(sampleOFMX, "</OFMX-Snapshot>", area, 1)))
	if err != nil {
		t.Fatal(err)
	}
	var stats buildStats
	rows, _ := airspaceRows(snap, &stats)
	for _, r := range rows {
		if r.ID == "0171221A41" {
			if r.Type != "ACTIVITY" {
				t.Errorf("DRA row typed %q, want ACTIVITY", r.Type)
			}
			return
		}
	}
	t.Error("the DRA area is not drawn")
}

func TestDesignatorID(t *testing.T) {
	for _, tc := range []struct{ name, want string }{
		{"LI R64/BIS - BARGE", "LIR64BIS"},
		{"LI R83C - IVREA", "LIR83C"},
		{"LI R309/A - CASACALENDA", "LIR309A"},
		{"LI P215 - SALUZZO", "LIP215"},
		{"LI D05 - SALTO DI QUIRRA", "LID5"},
		{"LI TRA424 - CAMERI", "LITRA424"},
		{"LI TRA600/A - GHEDI F35", "LITRA600A"},
		{"LI TSA113 - FOLIGNO", "LITSA113"},
		{"LI/LD D35/A - CRIT", ""},
		{"RADIO DISCONTINUITY 1", ""},
		{"PARCO NAZIONALE GRAN PARADISO", ""},
	} {
		if got := designatorID(tc.name); got != tc.want {
			t.Errorf("designatorID(%q) = %q, want %q", tc.name, got, tc.want)
		}
	}
}

// TestCircleBoundary covers the AIXM full-circle idiom: one arc vertex
// about a centre. A quarter of Italy's boundaries are filed that way.
func TestCircleBoundary(t *testing.T) {
	snap := decodeSample(t)
	var stats buildStats
	rows, _ := airspaceRows(snap, &stats)
	var circle *int
	for i := range rows {
		if rows[i].ID == "LICIRC" {
			circle = &i
		}
	}
	if circle == nil {
		t.Fatal("the one-vertex circle produced no airspace")
	}
	ring := rows[*circle].Ring
	if len(ring) < 16 {
		t.Errorf("circle ring has %d points, want it tessellated", len(ring))
	}
	if stats.skippedNoGeo != 0 {
		t.Errorf("skippedNoGeo = %d, want 0", stats.skippedNoGeo)
	}
}

// TestBorderStitching covers the FNT leg: the Milano FIR follows the
// French frontier rather than cutting across the Alps.
func TestBorderStitching(t *testing.T) {
	snap := decodeSample(t)
	var stats buildStats
	rows, _ := airspaceRows(snap, &stats)
	if stats.borderStitched != 1 || stats.borderChords != 0 {
		t.Errorf("stitched %d / chords %d, want 1 / 0", stats.borderStitched, stats.borderChords)
	}
	for _, r := range rows {
		if r.ID != "LI6C8E8" {
			continue
		}
		// The border's intermediate vertex must appear in the ring.
		found := false
		for _, p := range r.Ring {
			if p[0] > 45.14 && p[0] < 45.16 {
				found = true
			}
		}
		if !found {
			t.Error("the FIR ring does not follow the border's intermediate vertex")
		}
		return
	}
	t.Fatal("no FIR row")
}

// TestArcLegLeavesItsVertex: an Avx says how the edge leaving it is
// drawn. The Aosta ATZ's two arcs are its east and west sides, its north
// and south sides chords. ROMA ZONE 9 repeats the vertex its arc leaves
// from: read as the edge reaching it, that arc joined the vertex to
// itself, a circle 260 km across over Puglia.
func TestArcLegLeavesItsVertex(t *testing.T) {
	const src = `<?xml version="1.0" encoding="utf-8"?>
<OFMX-Snapshot version="0.1" effective="2026-09-05T20:46:26Z">
  <Ase>
    <AseUid mid="m-aosta" region="LI"><codeType>ATZ</codeType><codeId>LID456D</codeId></AseUid>
    <txtName>AOSTA</txtName><codeClass>G</codeClass>
  </Ase>
  <Ase>
    <AseUid mid="m-roma9" region="LI"><codeType>CTA</codeType><codeId>LI04915</codeId></AseUid>
    <txtName>ROMA ZONE 9 GOLFO MANFREDONIA</txtName><codeClass>D</codeClass>
  </Ase>
  <Abd>
    <AbdUid mid="b-aosta"><AseUid mid="m-aosta" region="LI"><codeType>ATZ</codeType><codeId>LID456D</codeId></AseUid></AbdUid>
    <Avx><codeType>GRC</codeType><geoLat>45.76527778N</geoLat><geoLong>007.26750000E</geoLong></Avx>
    <Avx><codeType>CWA</codeType><geoLat>45.77750000N</geoLat><geoLong>007.45888889E</geoLong>
      <geoLatArc>45.73833333N</geoLatArc><geoLongArc>007.36750000E</geoLongArc></Avx>
    <Avx><codeType>GRC</codeType><geoLat>45.71111111N</geoLat><geoLong>007.46722222E</geoLong></Avx>
    <Avx><codeType>CWA</codeType><geoLat>45.69888889N</geoLat><geoLong>007.27638889E</geoLong>
      <geoLatArc>45.73833333N</geoLatArc><geoLongArc>007.36750000E</geoLongArc></Avx>
    <Avx><codeType>GRC</codeType><geoLat>45.76527778N</geoLat><geoLong>007.26750000E</geoLong></Avx>
  </Abd>
  <Abd>
    <AbdUid mid="b-roma9"><AseUid mid="m-roma9" region="LI"><codeType>CTA</codeType><codeId>LI04915</codeId></AseUid></AbdUid>
    <Avx><codeType>GRC</codeType><geoLat>41.39694444N</geoLat><geoLong>016.34444444E</geoLong></Avx>
    <Avx><codeType>GRC</codeType><geoLat>41.41444444N</geoLat><geoLong>016.52333333E</geoLong></Avx>
    <Avx><codeType>GRC</codeType><geoLat>41.53027778N</geoLat><geoLong>016.63638889E</geoLong></Avx>
    <Avx><codeType>GRC</codeType><geoLat>41.82666667N</geoLat><geoLong>016.81722222E</geoLong></Avx>
    <Avx><codeType>GRC</codeType><geoLat>41.82666667N</geoLat><geoLong>016.81722222E</geoLong></Avx>
    <Avx><codeType>CCA</codeType><geoLat>41.82666667N</geoLat><geoLong>016.81722222E</geoLong>
      <geoLatArc>40.69222222N</geoLatArc><geoLongArc>017.21416667E</geoLongArc></Avx>
    <Avx><codeType>GRC</codeType><geoLat>41.55194444N</geoLat><geoLong>016.15805556E</geoLong></Avx>
  </Abd>
</OFMX-Snapshot>`
	snap, err := DecodeOFMX(strings.NewReader(src))
	if err != nil {
		t.Fatal(err)
	}
	var stats buildStats
	rows, _ := airspaceRows(snap, &stats)
	// extent is a ring's south, north, west and east edges.
	extent := map[string][4]float64{}
	for _, r := range rows {
		e := [4]float64{90, -90, 180, -180}
		for _, p := range r.Ring {
			e[0], e[1] = min(e[0], p[0]), max(e[1], p[0])
			e[2], e[3] = min(e[2], p[1]), max(e[3], p[1])
		}
		extent[r.ID] = e
	}
	// The Aosta arcs, about 45.73833N 7.3675E at 8.3 km, reach 7.2603E and
	// 7.4747E. The north and south chords end at 45.7775N and 45.69889N:
	// arcs there would bulge to 45.8132N and 45.6635N.
	if e, want := extent["LID456D"], [4]float64{45.69889, 45.7775, 7.2603, 7.4747}; math.Abs(e[0]-want[0]) > 0.0005 || math.Abs(e[1]-want[1]) > 0.0005 ||
		math.Abs(e[2]-want[2]) > 0.0005 || math.Abs(e[3]-want[3]) > 0.0005 {
		t.Errorf("Aosta ATZ spans %v (S, N, W, E), want about %v", e, want)
	}
	// ROMA ZONE 9: from 41.39694N 16.34444E to the arc's ends at 41.82667N
	// 16.81722E and 41.55194N 16.15806E.
	if e, want := extent["LI04915"], [4]float64{41.39694, 41.82667, 16.15806, 16.81722}; math.Abs(e[0]-want[0]) > 0.0005 || math.Abs(e[1]-want[1]) > 0.0005 ||
		math.Abs(e[2]-want[2]) > 0.0005 || math.Abs(e[3]-want[3]) > 0.0005 {
		t.Errorf("ROMA ZONE 9 spans %v (S, N, W, E), want about %v", e, want)
	}
}

// TestNavaidComposites covers the co-located pair fold: a DME filed
// under a VOR's ident is that VOR's distance half, so one VOR-DME row
// comes out rather than two.
func TestNavaidComposites(t *testing.T) {
	snap := decodeSample(t)
	navs, _ := navaidValues(snap)
	byIdent := map[string]string{}
	for _, n := range navs {
		byIdent[n.Designator] = n.Type
	}
	if byIdent["CSL"] != "VOR-DME" {
		t.Errorf("CSL = %q, want VOR-DME", byIdent["CSL"])
	}
	if n := len(navs); n != 3 {
		t.Errorf("got %d navaids, want the VOR-DME, the NDB and the reporting point", n)
	}
	if byIdent["SVC"] != "NDB" {
		t.Errorf("SVC = %q", byIdent["SVC"])
	}
	// Every Italian designated point is a VFR reporting point.
	if byIdent["MMNW1=LA SALLE"] != "VFR_REPORTING_POINT" {
		t.Errorf("designated point = %q", byIdent["MMNW1=LA SALLE"])
	}
}

// TestTacanFoldsIntoVortac: a TACAN standing with the VOR whose ident it
// shares is that VORTAC's half, its channel carried on the one row.
// ALGHERO was drawn twice at one position, the VORTAC with the frequency
// and the TACAN with the channel. FALCONARA's TACAN stands alone, and
// TRAPANI's NDB shares its VORTAC's ident 2.7 km away.
func TestTacanFoldsIntoVortac(t *testing.T) {
	const src = `<?xml version="1.0" encoding="utf-8"?>
<OFMX-Snapshot version="0.1" effective="2026-09-05T20:46:26Z">
  <Vor>
    <VorUid mid="v-alg" region="LI"><codeId>ALG</codeId><geoLat>40.62805556N</geoLat><geoLong>008.24388889E</geoLong></VorUid>
    <txtName>ALGHERO</txtName><valFreq>113.8</valFreq><uomFreq>MHZ</uomFreq>
  </Vor>
  <Tcn>
    <TcnUid mid="t-alg" region="LI"><codeId>ALG</codeId><geoLat>40.62805556N</geoLat><geoLong>008.24388889E</geoLong></TcnUid>
    <VorUid mid="v-alg" region="LI"><codeId>ALG</codeId><geoLat>40.62805556N</geoLat><geoLong>008.24388889E</geoLong></VorUid>
    <txtName>ALGHERO</txtName><codeChannel>85X</codeChannel><valGhostFreq>113.80</valGhostFreq>
  </Tcn>
  <Tcn>
    <TcnUid mid="t-fal" region="LI"><codeId>FAL</codeId><geoLat>43.57686111N</geoLat><geoLong>013.29952778E</geoLong></TcnUid>
    <txtName>FALCONARA</txtName><codeChannel>35X</codeChannel>
  </Tcn>
  <Vor>
    <VorUid mid="v-trp" region="LI"><codeId>TRP</codeId><geoLat>37.89597222N</geoLat><geoLong>012.51338889E</geoLong></VorUid>
    <txtName>TRAPANI</txtName><valFreq>108.80</valFreq><uomFreq>MHZ</uomFreq>
  </Vor>
  <Tcn>
    <TcnUid mid="t-trp" region="LI"><codeId>TRP</codeId><geoLat>37.89597222N</geoLat><geoLong>012.51338889E</geoLong></TcnUid>
    <VorUid mid="v-trp" region="LI"><codeId>TRP</codeId><geoLat>37.89597222N</geoLat><geoLong>012.51338889E</geoLong></VorUid>
    <txtName>TRAPANI</txtName><codeChannel>25X</codeChannel>
  </Tcn>
  <Ndb>
    <NdbUid mid="n-trp" region="LI"><codeId>TRP</codeId><geoLat>37.91433333N</geoLat><geoLong>012.49297222E</geoLong></NdbUid>
    <txtName>TRAPANI</txtName><valFreq>317.50</valFreq><uomFreq>KHZ</uomFreq>
  </Ndb>
</OFMX-Snapshot>`
	snap, err := DecodeOFMX(strings.NewReader(src))
	if err != nil {
		t.Fatal(err)
	}
	navs, _ := navaidValues(snap)
	var got []string
	for _, n := range navs {
		row := n.ID + " " + n.Channel
		if n.FreqMHz != nil {
			row += fmt.Sprintf(" %g MHz", *n.FreqMHz)
		}
		if n.FreqKHz != nil {
			row += fmt.Sprintf(" %g kHz", *n.FreqKHz)
		}
		got = append(got, row)
	}
	sort.Strings(got)
	want := []string{"NDB:TRP  317.5 kHz", "TACAN:FAL 35X", "VORTAC:ALG 85X 113.8 MHz", "VORTAC:TRP 25X 108.8 MHz"}
	if !slices.Equal(got, want) {
		t.Errorf("navaids = %q, want %q", got, want)
	}
}

// TestNavaidFrequencyUnits: an NDB carrier is filed in kHz and written in
// kHz, the unit the app prints beside an NDB's frequency. Carried in MHz,
// SAINT-VINCENT's 418 kHz read "0.418 kHz".
func TestNavaidFrequencyUnits(t *testing.T) {
	snap := decodeSample(t)
	navs, _ := navaidValues(snap)
	msg := aixm5.Message{Navaids: navs}
	art, _, err := aixm5build.BuildNavaids(&msg, "test", nil, "2026-08-13T00:00:00.000Z", aixm5build.NavaidsOptions{
		IDPrefix: "it", Country: "IT", MinNavaids: 1, MaxNavaids: 100,
	})
	if err != nil {
		t.Fatal(err)
	}
	ident, freq := slices.Index(art.Fields, "ident"), slices.Index(art.Fields, "freq")
	got := map[string]any{}
	for _, r := range art.Rows {
		row := r.([]any)
		got[row[ident].(string)] = row[freq]
	}
	for id, want := range map[string]string{"SVC": "418", "CSL": "116.750"} {
		if got[id] != want {
			t.Errorf("%s freq = %v, want %q", id, got[id], want)
		}
	}
}

// TestVerticalTriple: the code says what a limit is, and a unit the
// community data files against it gives way. MILANO ZONE 26 PINEROLO's
// ceiling is filed STD 95 FT and is FL95, PADOVA ZONE 26 DELTA's floor
// ALT 5500 FL and is 5500 ft: read by the unit, the class D zones rose
// from 5500 ft to 95 ft and from FL5500 to FL195.
func TestVerticalTriple(t *testing.T) {
	cases := []struct {
		ref, val, uom string
		want          []string
		repaired      bool
	}{
		{"STD", "195", "FL", []string{"STD", "195", "FL"}, false},
		{"ALT", "5000", "FT", []string{"ALT", "5000", "FT"}, false},
		{"HEI", "0", "FT", []string{"HEI", "0", "FT"}, false},
		{"HEI", "500", "M", []string{"HEI", "500", "M"}, false},
		{"ALT", "5500", "", []string{"ALT", "5500", "FT"}, false},
		{"SFC", "", "", []string{"HEI", "0", "FT"}, false},
		{"UNL", "", "", []string{"UNL", "", ""}, false},
		{"", "", "", nil, false},
		{"STD", "95", "FT", []string{"STD", "95", "FL"}, true},
		{"STD", "210", "FT", []string{"STD", "210", "FL"}, true},
		{"STD", "6000", "FT", []string{"STD", "60", "FL"}, true},
		{"ALT", "5500", "FL", []string{"ALT", "5500", "FT"}, true},
		{"HEI", "400", "FL", []string{"HEI", "400", "FT"}, true},
	}
	for _, c := range cases {
		got, repaired := verticalTriple(c.ref, c.val, c.uom)
		if !reflect.DeepEqual(got, c.want) || repaired != c.repaired {
			t.Errorf("verticalTriple(%q, %q, %q) = %v, %v, want %v, %v", c.ref, c.val, c.uom, got, repaired, c.want, c.repaired)
		}
	}
}

// TestDpnFarFromAerodrome covers a reporting point filed twice under one
// id: open flightmaps carries LNNE1=BINAGO at Varese and again at 16.51E,
// in the Balkans, both copies associated with LILN. A point more than
// dpnMaxFromAerodromeNM from the aerodrome it is filed under is dropped and
// counted; of two copies of one id both near their aerodrome, the nearer
// stays; a point filed under no aerodrome is kept as it is.
func TestDpnFarFromAerodrome(t *testing.T) {
	const src = `<?xml version="1.0" encoding="utf-8"?>
<OFMX-Snapshot version="0.1" effective="2026-09-05T20:46:26Z">
  <Ahp>
    <AhpUid mid="a-liln" region="LI"><codeId>LILN</codeId></AhpUid>
    <txtName>VARESE VENEGONO</txtName><codeType>AD</codeType>
    <geoLat>45.74222222N</geoLat><geoLong>008.88861111E</geoLong>
  </Ahp>
  <Dpn>
    <DpnUid mid="p1" region="LI"><codeId>LNNE1=BINAGO</codeId><geoLat>45.78000000N</geoLat><geoLong>008.92333333E</geoLong></DpnUid>
    <AhpUidAssoc mid="a-liln" region="LI"><codeId>LILN</codeId></AhpUidAssoc>
    <codeType>VFR-MRP</codeType><txtName>BINAGO</txtName>
  </Dpn>
  <Dpn>
    <DpnUid mid="p2" region="LI"><codeId>LNNE1=BINAGO</codeId><geoLat>45.78000000N</geoLat><geoLong>016.50666667E</geoLong></DpnUid>
    <AhpUidAssoc mid="a-liln" region="LI"><codeId>LILN</codeId></AhpUidAssoc>
    <codeType>VFR-MRP</codeType><txtName>BINAGO</txtName>
  </Dpn>
  <Dpn>
    <DpnUid mid="p3" region="LI"><codeId>LNNE2=TWICE</codeId><geoLat>45.90000000N</geoLat><geoLong>008.90000000E</geoLong></DpnUid>
    <AhpUidAssoc mid="a-liln" region="LI"><codeId>LILN</codeId></AhpUidAssoc>
    <codeType>VFR-RP</codeType><txtName>TWICE</txtName>
  </Dpn>
  <Dpn>
    <DpnUid mid="p4" region="LI"><codeId>LNNE2=TWICE</codeId><geoLat>45.80000000N</geoLat><geoLong>008.90000000E</geoLong></DpnUid>
    <AhpUidAssoc mid="a-liln" region="LI"><codeId>LILN</codeId></AhpUidAssoc>
    <codeType>VFR-RP</codeType><txtName>TWICE</txtName>
  </Dpn>
  <Dpn>
    <DpnUid mid="p5" region="LI"><codeId>ENR=LONER</codeId><geoLat>44.00000000N</geoLat><geoLong>012.00000000E</geoLong></DpnUid>
    <codeType>VFR-ENR</codeType><txtName>LONER</txtName>
  </Dpn>
</OFMX-Snapshot>`
	snap, err := DecodeOFMX(strings.NewReader(src))
	if err != nil {
		t.Fatal(err)
	}
	navs, drops := navaidValues(snap)
	if drops.far != 1 || drops.farther != 1 {
		t.Errorf("skipped far = %d, farther = %d; want 1 (BINAGO's Balkan copy) and 1 (TWICE's farther copy)", drops.far, drops.farther)
	}
	got := map[string][2]float64{}
	count := map[string]int{}
	for _, n := range navs {
		got[n.Designator] = [2]float64{n.Lat, n.Lon}
		count[n.Designator]++
	}
	for ident, want := range map[string][2]float64{
		"LNNE1=BINAGO": {45.78, 8.92333333},
		"LNNE2=TWICE":  {45.8, 8.9},
		"ENR=LONER":    {44, 12},
	} {
		if count[ident] != 1 || got[ident] != want {
			t.Errorf("%s: %d rows at %v, want one at %v", ident, count[ident], got[ident], want)
		}
	}
}

// TestDpnTieAndMidless: of two copies of one id at exactly the same
// distance from their aerodrome, the southernmost then westernmost stays,
// whatever the file order (the nearer-stays rule kept the first met). And
// an aerodrome filed with no mid is nobody's: indexed under "", every
// en-route point, filed under no aerodrome, was measured against it and
// dropped as far from it.
func TestDpnTieAndMidless(t *testing.T) {
	east := `<Dpn>
    <DpnUid mid="e" region="LI"><codeId>LNNE3=EVEN</codeId><geoLat>45.75000000N</geoLat><geoLong>009.50000000E</geoLong></DpnUid>
    <AhpUidAssoc mid="a-lixx" region="LI"><codeId>LIXX</codeId></AhpUidAssoc>
    <codeType>VFR-RP</codeType><txtName>EVEN</txtName>
  </Dpn>`
	west := strings.Replace(strings.Replace(east, `mid="e"`, `mid="w"`, 1), "009.50000000E", "008.50000000E", 1)
	for _, order := range [][2]string{{east, west}, {west, east}} {
		src := `<?xml version="1.0" encoding="utf-8"?>
<OFMX-Snapshot version="0.1" effective="2026-09-05T20:46:26Z">
  <Ahp>
    <AhpUid mid="a-lixx" region="LI"><codeId>LIXX</codeId></AhpUid>
    <txtName>SOMEWHERE</txtName><codeType>AD</codeType>
    <geoLat>45.75000000N</geoLat><geoLong>009.00000000E</geoLong>
  </Ahp>
  <Ahp>
    <AhpUid region="LI"><codeId>LINO</codeId></AhpUid>
    <txtName>NO MID</txtName><codeType>AD</codeType>
    <geoLat>38.00000000N</geoLat><geoLong>015.00000000E</geoLong>
  </Ahp>
  ` + order[0] + `
  ` + order[1] + `
  <Dpn>
    <DpnUid mid="p5" region="LI"><codeId>ENR=LONER</codeId><geoLat>45.00000000N</geoLat><geoLong>007.00000000E</geoLong></DpnUid>
    <codeType>VFR-ENR</codeType><txtName>LONER</txtName>
  </Dpn>
</OFMX-Snapshot>`
		snap, err := DecodeOFMX(strings.NewReader(src))
		if err != nil {
			t.Fatal(err)
		}
		navs, _ := navaidValues(snap)
		got := map[string][][2]float64{}
		for _, n := range navs {
			got[n.Designator] = append(got[n.Designator], [2]float64{n.Lat, n.Lon})
		}
		if want := [][2]float64{{45.75, 8.5}}; !reflect.DeepEqual(got["LNNE3=EVEN"], want) {
			t.Errorf("EVEN = %v, want the western copy alone, %v", got["LNNE3=EVEN"], want)
		}
		if want := [][2]float64{{45, 7}}; !reflect.DeepEqual(got["ENR=LONER"], want) {
			t.Errorf("LONER = %v, want it kept, %v", got["ENR=LONER"], want)
		}
	}
}

// TestDpnFarFromAWrongAerodrome: a point far from the aerodrome it is
// filed under is dropped when that aerodrome has a point near it (the far
// copy of BINAGO, a longitude typed wrong). One whose own position is wrong
// has none, and dropping by distance lost every correct point filed under
// it: its points stay when they agree among themselves. A lone far point,
// or scattered ones, cannot say which position is wrong, and go.
func TestDpnFarFromAWrongAerodrome(t *testing.T) {
	src := `<?xml version="1.0" encoding="utf-8"?>
<OFMX-Snapshot version="0.1" effective="2026-09-05T20:46:26Z">
  <Ahp>
    <AhpUid mid="a-wrong" region="LI"><codeId>LIWR</codeId></AhpUid>
    <txtName>WRONG POSITION</txtName><codeType>AD</codeType>
    <geoLat>38.00000000N</geoLat><geoLong>015.00000000E</geoLong>
  </Ahp>
  <Ahp>
    <AhpUid mid="a-ok" region="LI"><codeId>LIOK</codeId></AhpUid>
    <txtName>RIGHT POSITION</txtName><codeType>AD</codeType>
    <geoLat>45.50000000N</geoLat><geoLong>009.00000000E</geoLong>
  </Ahp>
  <Dpn>
    <DpnUid mid="w1" region="LI"><codeId>LIWR1=ALFA</codeId><geoLat>45.60000000N</geoLat><geoLong>009.10000000E</geoLong></DpnUid>
    <AhpUidAssoc mid="a-wrong" region="LI"><codeId>LIWR</codeId></AhpUidAssoc>
    <codeType>VFR-RP</codeType><txtName>ALFA</txtName>
  </Dpn>
  <Dpn>
    <DpnUid mid="w2" region="LI"><codeId>LIWR2=BRAVO</codeId><geoLat>45.40000000N</geoLat><geoLong>008.90000000E</geoLong></DpnUid>
    <AhpUidAssoc mid="a-wrong" region="LI"><codeId>LIWR</codeId></AhpUidAssoc>
    <codeType>VFR-RP</codeType><txtName>BRAVO</txtName>
  </Dpn>
  <Dpn>
    <DpnUid mid="o1" region="LI"><codeId>LIOK1=NEAR</codeId><geoLat>45.60000000N</geoLat><geoLong>009.10000000E</geoLong></DpnUid>
    <AhpUidAssoc mid="a-ok" region="LI"><codeId>LIOK</codeId></AhpUidAssoc>
    <codeType>VFR-RP</codeType><txtName>NEAR</txtName>
  </Dpn>
  <Dpn>
    <DpnUid mid="o2" region="LI"><codeId>LIOK2=STRAY</codeId><geoLat>45.60000000N</geoLat><geoLong>016.50000000E</geoLong></DpnUid>
    <AhpUidAssoc mid="a-ok" region="LI"><codeId>LIOK</codeId></AhpUidAssoc>
    <codeType>VFR-RP</codeType><txtName>STRAY</txtName>
  </Dpn>
  <Ahp>
    <AhpUid mid="a-lone" region="LI"><codeId>LILN</codeId></AhpUid>
    <txtName>LONE POINT</txtName><codeType>AD</codeType>
    <geoLat>44.00000000N</geoLat><geoLong>011.00000000E</geoLong>
  </Ahp>
  <Dpn>
    <DpnUid mid="l1" region="LI"><codeId>LILN1=TYPO</codeId><geoLat>44.00000000N</geoLat><geoLong>017.00000000E</geoLong></DpnUid>
    <AhpUidAssoc mid="a-lone" region="LI"><codeId>LILN</codeId></AhpUidAssoc>
    <codeType>VFR-RP</codeType><txtName>TYPO</txtName>
  </Dpn>
  <Ahp>
    <AhpUid mid="a-spread" region="LI"><codeId>LISP</codeId></AhpUid>
    <txtName>SCATTERED POINTS</txtName><codeType>AD</codeType>
    <geoLat>41.00000000N</geoLat><geoLong>013.00000000E</geoLong>
  </Ahp>
  <Dpn>
    <DpnUid mid="s1" region="LI"><codeId>LISP1=EAST</codeId><geoLat>44.00000000N</geoLat><geoLong>017.50000000E</geoLong></DpnUid>
    <AhpUidAssoc mid="a-spread" region="LI"><codeId>LISP</codeId></AhpUidAssoc>
    <codeType>VFR-RP</codeType><txtName>EAST</txtName>
  </Dpn>
  <Dpn>
    <DpnUid mid="s2" region="LI"><codeId>LISP2=WEST</codeId><geoLat>44.00000000N</geoLat><geoLong>007.50000000E</geoLong></DpnUid>
    <AhpUidAssoc mid="a-spread" region="LI"><codeId>LISP</codeId></AhpUidAssoc>
    <codeType>VFR-RP</codeType><txtName>WEST</txtName>
  </Dpn>
</OFMX-Snapshot>`
	snap, err := DecodeOFMX(strings.NewReader(src))
	if err != nil {
		t.Fatal(err)
	}
	navs, drops := navaidValues(snap)
	var got []string
	for _, n := range navs {
		got = append(got, n.Designator)
	}
	sort.Strings(got)
	if want := []string{"LIOK1=NEAR", "LIWR1=ALFA", "LIWR2=BRAVO"}; !reflect.DeepEqual(got, want) {
		t.Errorf("points = %v, want %v", got, want)
	}
	if drops.far != 4 {
		t.Errorf("far = %d, want 4 (LIOK's stray copy, LILN's lone point, LISP's two scattered ones)", drops.far)
	}
}

// TestDpnSamePositionByContent: two copies of one point at one position
// are told apart by their content, never by the file's order.
func TestDpnSamePositionByContent(t *testing.T) {
	a := `<Dpn>
    <DpnUid mid="x1" region="LI"><codeId>LNNE3=TWIN</codeId><geoLat>45.75000000N</geoLat><geoLong>009.50000000E</geoLong></DpnUid>
    <AhpUidAssoc mid="a-lixx" region="LI"><codeId>LIXX</codeId></AhpUidAssoc>
    <codeType>VFR-RP</codeType><txtName>TWIN A</txtName>
  </Dpn>`
	b := strings.Replace(strings.Replace(a, `mid="x1"`, `mid="x2"`, 1), "TWIN A", "TWIN B", 1)
	var picked []string
	for _, order := range [][2]string{{a, b}, {b, a}} {
		src := `<?xml version="1.0" encoding="utf-8"?>
<OFMX-Snapshot version="0.1" effective="2026-09-05T20:46:26Z">
  <Ahp>
    <AhpUid mid="a-lixx" region="LI"><codeId>LIXX</codeId></AhpUid>
    <txtName>SOMEWHERE</txtName><codeType>AD</codeType>
    <geoLat>45.75000000N</geoLat><geoLong>009.00000000E</geoLong>
  </Ahp>
  ` + order[0] + `
  ` + order[1] + `
</OFMX-Snapshot>`
		snap, err := DecodeOFMX(strings.NewReader(src))
		if err != nil {
			t.Fatal(err)
		}
		navs, _ := navaidValues(snap)
		for _, n := range navs {
			if n.Designator == "LNNE3=TWIN" {
				picked = append(picked, n.Name)
			}
		}
	}
	if len(picked) != 2 || picked[0] != picked[1] {
		t.Errorf("picked %v: the file's order chose", picked)
	}
}

// TestMinimumAltitudeUnits: a park's minimum overflight height is written
// in feet, the unit the nature row carries. Two thirds of the Italian
// parks are filed in metres (PARCO ALPI MARITTIME at HEI 1500 M, GRAN
// PARADISO at ALT 4500 M), converted to whole feet rounded up, the safe
// side of a minimum.
func TestMinimumAltitudeUnits(t *testing.T) {
	cases := []struct {
		ref, val, uom string
		want          any
		wantRef       string
	}{
		{"HEI", "500", "M", "1641", "AGL"},
		{"HEI", "1500", "M", "4922", "AGL"},
		{"ALT", "4500", "M", "14764", "AMSL"},
		{"HEI", "1000", "FT", "1000", "AGL"},
		{"ALT", "4430", "FT", "4430", "AMSL"},
		{"STD", "115", "FL", "115", "FL"},
		{"HEI", "5", "KM", nil, ""},
		{"HEI", "", "M", nil, ""},
	}
	for _, c := range cases {
		s := Airspace{UpperRef: c.ref, UpperVal: c.val, UpperUOM: c.uom}
		got, ref := minimumAltitude(&s)
		if got != c.want || ref != c.wantRef {
			t.Errorf("minimumAltitude(%s %s %s) = %v %q, want %v %q", c.ref, c.val, c.uom, got, ref, c.want, c.wantRef)
		}
	}
}

// TestAerodromeUsage: who may use a field is its Ahu's PERMIT, and a field
// that permits military flights alone is a military aerodrome, restricted.
// GHEDI MIL and TRAPANI/BIRGI ("Military airport open to authorized civil
// traffic") were written civil and open to public air traffic. The flight
// rules come from the same permits: CASELLE takes IFR and VFR, AOSTA VFR.
func TestAerodromeUsage(t *testing.T) {
	ahp := func(mid, id, name string) string {
		return `<Ahp><AhpUid mid="` + mid + `" region="LI"><codeId>` + id + `</codeId></AhpUid>
    <txtName>` + name + `</txtName><codeType>AD</codeType>
    <geoLat>45.00000000N</geoLat><geoLong>009.00000000E</geoLong></Ahp>`
	}
	ahu := func(mid, id, rule, mil string, reserv bool) string {
		s := `<Ahu><AhuUid mid="u-` + mid + `"><AhpUid mid="` + mid + `" region="LI"><codeId>` + id + `</codeId></AhpUid></AhuUid>
    <UsageLimitation><codeUsageLimitation>PERMIT</codeUsageLimitation>
      <UsageCondition><AircraftClass><codeType>L</codeType></AircraftClass>
        <FlightClass><codeRule>` + rule + `</codeRule><codeMil>` + mil + `</codeMil><codeOrigin>ANY</codeOrigin></FlightClass>
      </UsageCondition></UsageLimitation>`
		if reserv {
			s += `<UsageLimitation><codeUsageLimitation>RESERV</codeUsageLimitation></UsageLimitation>`
		}
		return s + `</Ahu>`
	}
	src := `<?xml version="1.0" encoding="utf-8"?>
<OFMX-Snapshot version="0.1" effective="2026-09-05T20:46:26Z">` +
		ahp("a-lipl", "LIPL", "GHEDI MIL") + ahu("a-lipl", "LIPL", "IV", "MIL", false) +
		ahp("a-lict", "LICT", "TRAPANI/BIRGI") + ahu("a-lict", "LICT", "IV", "MIL", true) +
		ahp("a-limf", "LIMF", "TORINO/CASELLE") + ahu("a-limf", "LIMF", "IV", "OTHER", true) +
		ahp("a-limw", "LIMW", "AOSTA") + ahu("a-limw", "LIMW", "V", "CIVIL", false) +
		`</OFMX-Snapshot>`
	snap, err := DecodeOFMX(strings.NewReader(src))
	if err != nil {
		t.Fatal(err)
	}
	type usage struct {
		military, joint bool
		access          string
		vfr, ifr        bool
	}
	want := map[string]usage{
		"LIPL": {military: true, access: "restricted", vfr: true, ifr: true},
		"LICT": {military: true, access: "restricted", vfr: true, ifr: true},
		"LIMF": {access: "cap", vfr: true, ifr: true},
		"LIMW": {access: "cap", vfr: true},
	}
	for _, ap := range airportValues(snap) {
		got := usage{ap.Military, ap.Joint, ap.Access, ap.VFR, ap.IFR}
		if got != want[ap.Designator] {
			t.Errorf("%s: %+v, want %+v", ap.Designator, got, want[ap.Designator])
		}
	}
}

// TestNatureCircleCentre: a park filed as a circle is one arc vertex on
// the circle with the centre beside it, and the bullseye stands at the
// centre. Averaged as a polygon's vertices, it stood a radius north, 5.5 km
// for PARCO NAZIONALE DEL VESUVIO.
func TestNatureCircleCentre(t *testing.T) {
	site := Airspace{CodeID: "LICIRC", Name: "CIRCLE PARK", UpperRef: "HEI", UpperVal: "1000", UpperUOM: "FT",
		Vertices: []Vertex{{Kind: "CWA", Pt: Point{Lat: 45.76659938, Lon: 6.9}, Centre: Point{Lat: 45.71666667, Lon: 6.9}}}}
	art, _, err := buildNature([]Airspace{site}, "test", "", "2026-09-05T00:00:00.000Z", time.Now, 1, 10)
	if err != nil {
		t.Fatal(err)
	}
	row := art.Rows[0].([]any)
	if lat, lon := row[3], row[4]; lat != 45.71667 || lon != 6.9 {
		t.Errorf("circle park at %v, %v, want its centre 45.71667, 6.9", lat, lon)
	}
}

// station.go gives the numbers naming a tower, at an aerodrome no tower
// works, to the station working it.

package tel

import "regexp"

// stationUnits are the units of the station working an aerodrome's radio
// where no tower does, in the order a number naming a tower takes them.
var stationUnits = []string{AFIS, FIS, AA}

// Towerless returns the unit a number naming a tower reaches at an
// aerodrome whose radios work units, "" at one with a tower or no radio:
// the tower words name the building its station works from, "OPS (Turm)"
// at Lüneburg being LUENEBURG RADIO's (FIS), "(Tower)" at Wellesbourne its
// AFIS's, "TWR TEL" at Saint-Brieuc its AFIS's.
func Towerless(units []string) string {
	has := map[string]bool{}
	for _, u := range units {
		has[u] = true
	}
	if has[TWR] {
		return ""
	}
	for _, u := range stationUnits {
		if has[u] {
			return u
		}
	}
	return ""
}

// namedTowerRe is a label naming a tower by its aerodrome, "TWR ST
// PIERRE", the words after the tower's printed in capitals.
var namedTowerRe = regexp.MustCompile(`\b(?:TWR|TOWER|TOUR|TURM)\s+(?:DE\s+|OF\s+)?([A-Z][A-Z'-]+)`)

// towerWords are the capitals a tower's own label may go on with.
var towerWords = map[string]bool{"TEL": true, "PHONE": true, "OPS": true, "PPR": true, "CONTROL": true, "CONTROLE": true, "H24": true}

// AtStation returns es with each number naming a tower given to the
// station working an aerodrome whose radios work units and no tower
// (Towerless). A tower named after an aerodrome is that aerodrome's
// tower: Miquelon's "TWR ST PIERRE" is Saint-Pierre's, and keeps its unit.
func AtStation(es []Entry, units []string) []Entry {
	u := Towerless(units)
	if u == "" {
		return es
	}
	for i, e := range es {
		if e.Unit != TWR {
			continue
		}
		if m := namedTowerRe.FindStringSubmatch(e.Label); m != nil && !towerWords[m[1]] {
			continue
		}
		es[i].Unit = u
	}
	return es
}

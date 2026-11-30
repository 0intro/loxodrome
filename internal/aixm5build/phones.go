// phones.go reads an aerodrome's telephone numbers out of its AIXM 5.1
// record through internal/tel (docs/ats-phones.md): the notes of the
// services serving it, each in its service's unit, the numbers of the
// units providing them, each labelled by its unit's name ("KUTAISI TWR"),
// then the numbers of its contacts, each with the label its publisher
// files beside it ("01252-526017 (ATC - Visual)"), the operator's where
// the label names no unit.

package aixm5build

import (
	"slices"

	"github.com/0intro/loxodrome/internal/aixm5"
	"github.com/0intro/loxodrome/internal/tel"
)

// serviceUnits are the units a service's aixm:type names, the context of
// its notes and of its unit's numbers. Other services' (a briefing office,
// a NOTAM office) are read for no number, and a note with no type for the
// numbers its words give a unit.
var serviceUnits = map[string]string{
	"ATIS":      tel.ATIS,
	"TWR":       tel.TWR,
	"GND":       tel.TWR,
	"DEL":       tel.TWR,
	"APP":       tel.APP,
	"ACS":       tel.ACS,
	"AFIS":      tel.AFIS,
	"FIS":       tel.FIS,
	"TAF":       tel.MET,
	"OTHER:ATS": tel.ATS,
	"OTHER:MET": tel.MET,
}

// airportPhones returns an aerodrome's numbers, each once: its services'
// first, then their units', then its contacts', then an eAIP's prose's.
// An ATIS service's number is the ATIS's, whatever its sentence names, and
// the sentence labels nothing ("ATIS also available by telephone
// externally on"). radios are the aerodrome's curated radio rows, [freq,
// unit, call].
func airportPhones(a *aixm5.Airport, radios []any, p *tel.Plan, c *tel.Counts) []tel.Entry {
	var out []tel.Entry
	add := func(es []tel.Entry) {
		for _, e := range es {
			if !hasLine(out, e) {
				out = append(out, e)
			}
		}
	}
	// A number a radio-failure procedure prints, printed before too, takes
	// the procedure's label there: it is why a pilot would call it.
	failure := func(es []tel.Entry, label string) {
		for _, e := range es {
			for i := range out {
				if tel.Line(out[i]) == tel.Line(e) {
					out[i].Label = label
				}
			}
		}
	}
	note := func(n aixm5.ServiceNote) {
		unit, ok := serviceUnits[n.Type]
		if !ok && n.Type != "" {
			return
		}
		es := tel.Read(n.Text, unit, p, c)
		if n.Type == "" {
			// The aerodrome's own prose: a number its words give no ATS
			// unit, ATIS or weather service is another party's.
			es = slices.DeleteFunc(es, func(e tel.Entry) bool { return e.Unit == "" || e.Unit == tel.AD })
		}
		for i := range es {
			switch {
			case unit == tel.ATIS:
				es[i].Unit, es[i].Label = tel.ATIS, ""
			case n.Label != "":
				es[i].Label = n.Label
			}
		}
		if n.Label != "" {
			failure(es, n.Label)
		}
		add(es)
	}
	// The services' notes, then the numbers of the units providing them,
	// then the aerodrome's contacts. An eAIP's prose comes last, adding
	// the numbers the rest do not print: Kortrijk's AFIS line keeps the
	// words of its AD 2.2 entry, not those of its PPR sentence.
	prose := func(n aixm5.ServiceNote) bool { return n.Type == "" || n.Label != "" }
	for _, n := range a.ServiceNotes {
		if !prose(n) {
			note(n)
		}
	}
	for _, sc := range a.ServiceContacts {
		unit, ok := serviceUnits[sc.Type]
		if !ok {
			continue
		}
		for _, ph := range sc.Phone {
			if e, ok := tel.Parse(ph, sc.Name, unit, p, nil); ok {
				add([]tel.Entry{e})
				continue
			}
			// A number printed with words of its own, "01582-395029
			// (ATC)", or with another.
			es := tel.ReadField(ph, unit, p, c)
			for i := range es {
				if es[i].Label == "" {
					es[i].Label = sc.Name
				}
			}
			add(es)
		}
	}
	for _, ct := range a.Contacts {
		for _, ph := range ct.Phone {
			add(tel.ReadField(ph, tel.AD, p, c))
		}
	}
	for _, n := range a.ServiceNotes {
		if prose(n) {
			note(n)
		}
	}
	return tel.AtStation(out, radioUnits(radios))
}

// radioUnits returns the units of an aerodrome's radio rows, [freq, unit,
// call].
func radioUnits(radios []any) []string {
	var out []string
	for _, r := range radios {
		if row, ok := r.([]any); ok && len(row) > 1 {
			if u, ok := row[1].(string); ok {
				out = append(out, u)
			}
		}
	}
	return out
}

// hasLine reports whether es holds the number e reaches (tel.Line).
func hasLine(es []tel.Entry, e tel.Entry) bool {
	l := tel.Line(e)
	for _, x := range es {
		if tel.Line(x) == l {
			return true
		}
	}
	return false
}

// phoneRows returns an aerodrome's entries as the dataset writes them,
// never nil so the JSON column is always a (possibly empty) array.
func phoneRows(es []tel.Entry) []any {
	out := make([]any, 0, len(es))
	for _, e := range es {
		out = append(out, e.Row())
	}
	return out
}

// unit.go decodes aixm:Unit, the ATS units, offices and services a
// publisher files with their contacts. Georgia writes its ATS numbers on
// its units alone (KUTAISI TWR's on the unit), which reach an aerodrome
// through the services they provide: a service's serviceProvider names
// the unit and its clientAirport the aerodrome (resolveAirportServices).

package aixm5

import (
	"encoding/xml"
	"strings"
)

type xmlUnit struct {
	GMLID      string         `xml:"id,attr"`
	Identifier string         `xml:"identifier"`
	TimeSlices []xmlUnitSlice `xml:"timeSlice>UnitTimeSlice"`
}

type xmlUnitSlice struct {
	Interpretation string           `xml:"interpretation"`
	Name           string           `xml:"name"`
	Contacts       []xmlContactInfo `xml:"contact>ContactInformation"`
}

// decodeUnitFeature records each BASELINE unit's contacts, named after
// the unit, for the services that link it.
func decodeUnitFeature(dec *xml.Decoder, start *xml.StartElement, msg *Message, raw *rawServices) error {
	var f xmlUnit
	if err := dec.DecodeElement(&f, start); err != nil {
		return err
	}
	for i := range f.TimeSlices {
		s := &f.TimeSlices[i]
		if !strings.EqualFold(strings.TrimSpace(s.Interpretation), "BASELINE") {
			msg.SkippedNonBaseline++
			continue
		}
		cs := collectContacts(s.Contacts)
		if len(cs) == 0 {
			continue
		}
		c := Contact{Name: strings.TrimSpace(s.Name)}
		for _, x := range cs {
			c.Phone = append(c.Phone, x.Phone...)
			c.Fax = append(c.Fax, x.Fax...)
		}
		if len(c.Phone) == 0 {
			continue
		}
		key := featureIdentifier(f.GMLID, f.Identifier)
		if key == "" {
			// A unit no service can name.
			continue
		}
		if raw.units == nil {
			raw.units = map[string]Contact{}
		}
		raw.units[key] = c
	}
	return nil
}

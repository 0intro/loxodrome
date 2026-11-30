// phones.go reads the telephone numbers the SIA's own XML prints for each
// aerodrome (internal/tel): the ATS row of AD 2.3 (<Ad><HorAtsTxt>), each
// ATIS frequency's national remark (<Frequence><Remarque>), the AD 2.11
// weather office (<Ad><MetRem>), the operator's AD 2.2 entry
// (<Ad><AdTel>) and the AD 2.2 remarks (<Ad><AdRem>), where the military
// fields file their towers' and approaches' lines ("05.58.35.95.56
// (TWR)"). The AIXM half of the export prints the English remark of a
// frequency alone, which no ATIS number is in, and its AD 2.3 rows
// unnamed.

package main

import (
	"bytes"
	"encoding/xml"
	"fmt"
	"io"
	"strings"

	"github.com/0intro/loxodrome/internal/tel"
)

// frPhoneFloors are the fewest aerodromes a build writes with a number,
// with an ATS unit's and with an ATIS's: of the 26 November 2026 export's,
// 276 carry one, 83 an ATS unit's and 47 an ATIS's. A source whose layout
// moved fails rather than ship a France without its numbers, or without
// the AD 2.3 rows and ATIS remarks the operator's entries would hide.
var frPhoneFloors = [3]int{150, 50, 35}

// atsPhoneUnits are the units of an ATS unit's number.
var atsPhoneUnits = map[string]bool{tel.TWR: true, tel.AFIS: true, tel.ATS: true, tel.AA: true, tel.APP: true, tel.ACS: true, tel.FIS: true}

// siaPhoneTexts is one aerodrome's texts that print numbers.
type siaPhoneTexts struct {
	ats   string   // AD 2.3 row "ATS"
	atis  []string // the national remarks of its ATIS frequencies
	met   string   // AD 2.11
	adTel string   // AD 2.2
	adRem string   // AD 2.2 remarks, where the military fields file their units' lines
}

// siaAd is the part of an <Ad> record the numbers are read from.
type siaAd struct {
	Lk        string `xml:"lk,attr"`
	HorAtsTxt string `xml:"HorAtsTxt"`
	AdTel     string `xml:"AdTel"`
	MetRem    string `xml:"MetRem"`
	AdRem     string `xml:"AdRem"`
}

// siaAdIdent returns the aerodrome an lk names, "[LF][PN]" being LFPN
// ("[lf][VP]" for Saint-Pierre), "" for a link naming none.
func siaAdIdent(lk string) string {
	t := bracketTokens(lk)
	if len(t) < 2 || len(t[0]) != 2 || len(t[1]) != 2 {
		return ""
	}
	return strings.ToUpper(t[0] + t[1])
}

// parseSIAPhoneTexts streams the SIA XML once and returns each aerodrome's
// texts by ident.
func parseSIAPhoneTexts(src []byte) (map[string]*siaPhoneTexts, error) {
	out := map[string]*siaPhoneTexts{}
	at := func(ident string) *siaPhoneTexts {
		t, ok := out[ident]
		if !ok {
			t = &siaPhoneTexts{}
			out[ident] = t
		}
		return t
	}
	dec := xml.NewDecoder(bytes.NewReader(src))
	dec.CharsetReader = newCharsetReader
	for {
		tok, err := dec.Token()
		if err == io.EOF {
			return out, nil
		}
		if err != nil {
			return nil, fmt.Errorf("SIA XML: %w", err)
		}
		se, ok := tok.(xml.StartElement)
		if !ok {
			continue
		}
		switch se.Name.Local {
		case "Ad":
			var ad siaAd
			if err := dec.DecodeElement(&ad, &se); err != nil {
				return nil, fmt.Errorf("SIA XML: Ad: %w", err)
			}
			// A <Service> names its aerodrome by an empty <Ad>, which
			// leaves the record's texts as they are.
			if ident := siaAdIdent(ad.Lk); ident != "" && ad.HorAtsTxt+ad.AdTel+ad.MetRem+ad.AdRem != "" {
				t := at(ident)
				t.ats, t.adTel, t.met, t.adRem = ad.HorAtsTxt, ad.AdTel, ad.MetRem, ad.AdRem
			}
		case "Frequence":
			if attrValue(se, "lk") == "" {
				continue
			}
			var f siaFreq
			if err := dec.DecodeElement(&f, &se); err != nil {
				return nil, fmt.Errorf("SIA XML: Frequence: %w", err)
			}
			unit, _ := lkUnitCallsign(f.Service.Lk)
			kind, _, _ := strings.Cut(unit, " ")
			ident := siaAdIdent(f.Service.Lk)
			if ident != "" && (kind == "ATIS" || kind == "D-ATIS") && strings.TrimSpace(f.Remarque) != "" {
				t := at(ident)
				t.atis = append(t.atis, f.Remarque)
			}
		}
	}
}

func attrValue(se xml.StartElement, name string) string {
	for _, a := range se.Attr {
		if a.Name.Local == name {
			return a.Value
		}
	}
	return ""
}

// phonePlan returns the numbering plan of an aerodrome's numbers: the
// Pacific collectivities' own, else the French plan, whose overseas ranges
// take the overseas departments' codes.
func phonePlan(ident string) *tel.Plan {
	switch countryFromIcao(ident) {
	case "PF":
		return tel.Polynesia
	case "NC":
		return tel.NewCaledonia
	case "WF":
		return tel.Wallis
	}
	return tel.France
}

// atsUnit returns the unit an aerodrome's AD 2.3 ATS row speaks for, read
// off its radios: its TWR, its AFIS, else an ATS unit it does not name.
func atsUnit(radios []any) string {
	twr, afis := false, false
	for _, r := range radios {
		f, ok := r.([]any)
		if !ok || len(f) < 2 {
			continue
		}
		switch f[1] {
		case "TWR":
			twr = true
		case "AFIS":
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

// aerodromePhones returns an aerodrome's numbers, each once: the ATS row's
// first, then its ATIS's, its weather office's and its operator's. A number
// printed twice keeps the unit of the first text printing it, and a tower's
// at a field no tower works is its station's (tel.AtStation).
func aerodromePhones(ident string, t *siaPhoneTexts, radios []any, c *tel.Counts) []tel.Entry {
	if t == nil {
		return nil
	}
	p := phonePlan(ident)
	var out []tel.Entry
	add := func(es []tel.Entry) {
		for _, e := range es {
			if !hasLine(out, e) {
				out = append(out, e)
			}
		}
	}
	add(tel.Read(t.ats, atsUnit(radios), p, c))
	for _, r := range t.atis {
		es := tel.Read(r, tel.ATIS, p, c)
		// An ATIS frequency's remark prints the ATIS's number, whoever it
		// names as running it ("Exploitant / operator : SNA/OI"). Its words
		// describe the broadcast ("Diffusion des paramètres de DEP et
		// ARR") and label the number only where they name the ATIS
		// ("ATIS/V", the VFR ATIS of reduced range).
		for i := range es {
			es[i].Unit = tel.ATIS
			if !strings.Contains(strings.ToUpper(es[i].Label), "ATIS") {
				es[i].Label = ""
			}
		}
		add(es)
	}
	add(tel.ReadField(t.met, tel.MET, p, c))
	add(tel.ReadField(t.adTel, tel.AD, p, c))
	add(tel.ReadField(t.adRem, tel.AD, p, c))
	return tel.AtStation(out, radioUnits(radios))
}

// radioUnits returns the units of an aerodrome's radio rows, [freq, unit,
// call].
func radioUnits(radios []any) []string {
	var out []string
	for _, r := range radios {
		if f, ok := r.([]any); ok && len(f) > 1 {
			if u, ok := f[1].(string); ok {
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

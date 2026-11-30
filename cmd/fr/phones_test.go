package main

import (
	"os"
	"path/filepath"
	"slices"
	"testing"

	"github.com/0intro/loxodrome/internal/tel"
)

func TestParseSIAPhoneTexts(t *testing.T) {
	src, err := os.ReadFile(filepath.Join("testdata", "airports", "sia.xml"))
	if err != nil {
		t.Fatal(err)
	}
	texts, err := parseSIAPhoneTexts(src)
	if err != nil {
		t.Fatal(err)
	}
	// The <Service>'s empty <Ad> after the record leaves its texts whole.
	pg := texts["LFPG"]
	if pg == nil || pg.adTel != "01 48 62 02 59" || pg.met != "TEL MET (IFR) : 01 74 04 18 05." || len(pg.atis) != 1 {
		t.Errorf("LFPG = %+v, want its AD 2.2, AD 2.11 and one ATIS remark", pg)
	}
	if pn := texts["LFPN"]; pn == nil || !slices.Equal(pn.atis, []string{"TEL : 01 39 56 54 70"}) {
		t.Errorf("LFPN = %+v, want its ATIS remark", pn)
	}
	// A FIR's frequency names no aerodrome.
	if len(texts) != 2 {
		t.Errorf("parseSIAPhoneTexts = %d aerodromes, want 2", len(texts))
	}
}

// The texts are the SIA's, 26 November 2026.
func TestAerodromePhones(t *testing.T) {
	radio := func(units ...string) []any {
		var out []any
		for _, u := range units {
			out = append(out, []any{"118.000", u, ""})
		}
		return out
	}
	for _, c := range []struct {
		ident  string
		texts  siaPhoneTexts
		radios []any
		want   []tel.Entry
	}{
		{
			"LFPN",
			siaPhoneTexts{
				ats:   "TWR : 0600-2100.#SNA RP : Service de contrôle TEL : 01 39 56 34 75 - FAX : 01 39 56 43 26",
				atis:  []string{"TEL : 01 39 56 54 70"},
				met:   "TEL MET (IFR) : 01 75 64 22 42.",
				adTel: "06 69 58 04 03",
			},
			radio("TWR", "GND", "ATIS"),
			[]tel.Entry{
				{Unit: tel.ATS, Number: "01 39 56 34 75", Dial: "+33139563475", Label: "SNA RP : Service de contrôle"},
				{Unit: tel.ATIS, Number: "01 39 56 54 70", Dial: "+33139565470"},
				{Unit: tel.MET, Number: "01 75 64 22 42", Dial: "+33175642242", Label: "(IFR)"},
				{Unit: tel.AD, Number: "06 69 58 04 03", Dial: "+33669580403"},
			},
		},
		{
			"FMEE",
			siaPhoneTexts{
				ats:   "H24",
				atis:  []string{"Exploitant / operator : SNA/OI. TEL : +262 (0) 262 72 89 89"},
				met:   "TEL : 02 62 92 11 13",
				adTel: "+262 (0) 262 48 80 00",
			},
			radio("TWR", "APP", "ATIS"),
			[]tel.Entry{
				{Unit: tel.ATIS, Number: "+262 (0) 262 72 89 89", Dial: "+262262728989"},
				{Unit: tel.MET, Number: "02 62 92 11 13", Dial: "+262262921113"},
				{Unit: tel.AD, Number: "+262 (0) 262 48 80 00", Dial: "+262262488000"},
			},
		},
		{
			"NTAA",
			siaPhoneTexts{
				ats:   "H24 - TEL : (+689) 40 54 77 20 ou/or 40 86 11 55",
				atis:  []string{"TEL : (689) 40 86 13 00"},
				adTel: "(+689) 40 86 60 60",
			},
			radio("TWR", "APP", "ATIS"),
			[]tel.Entry{
				{Unit: tel.TWR, Number: "(+689) 40 54 77 20", Dial: "+68940547720"},
				{Unit: tel.TWR, Number: "40 86 11 55", Dial: "+68940861155"},
				{Unit: tel.ATIS, Number: "(689) 40 86 13 00", Dial: "+68940861300"},
				{Unit: tel.AD, Number: "(+689) 40 86 60 60", Dial: "+68940866060"},
			},
		},
		{
			"LFPE",
			siaPhoneTexts{atis: []string{"ATIS/V-TEL 01 60 04 88 75"}},
			radio("TWR", "ATIS"),
			[]tel.Entry{{Unit: tel.ATIS, Number: "01 60 04 88 75", Dial: "+33160048875", Label: "ATIS/V"}},
		},
		{
			"LFQQ",
			siaPhoneTexts{atis: []string{"Diffusion des parametres DEP et ARR.TEL 0320161954."}},
			radio("TWR", "ATIS"),
			[]tel.Entry{{Unit: tel.ATIS, Number: "0320161954", Dial: "+33320161954"}},
		},
		{
			"LFST",
			siaPhoneTexts{
				ats:   "H24",
				atis:  []string{"ATIS disponible au 03 88 59 94 16"},
				met:   "TEL MET (IFR) : 03 68 08 11 08",
				adTel: "(0)3 88 64 67 67",
			},
			radio("TWR", "APP", "ATIS"),
			[]tel.Entry{
				{Unit: tel.ATIS, Number: "03 88 59 94 16", Dial: "+33388599416"},
				{Unit: tel.MET, Number: "03 68 08 11 08", Dial: "+33368081108", Label: "(IFR)"},
				{Unit: tel.AD, Number: "(0)3 88 64 67 67", Dial: "+33388646767"},
			},
		},
	} {
		got := aerodromePhones(c.ident, &c.texts, c.radios, nil)
		if !slices.Equal(got, c.want) {
			t.Errorf("aerodromePhones(%s) =\n\t%q\nwant\n\t%q", c.ident, got, c.want)
		}
	}
}

func TestATSUnit(t *testing.T) {
	r := func(u string) []any { return []any{"118.000", u, ""} }
	for _, c := range []struct {
		radios []any
		want   string
	}{
		{[]any{r("TWR"), r("GND")}, tel.TWR},
		{[]any{r("AFIS")}, tel.AFIS},
		{[]any{r("TWR"), r("AFIS")}, tel.ATS},
		{[]any{r("A/A")}, tel.ATS},
	} {
		if got := atsUnit(c.radios); got != c.want {
			t.Errorf("atsUnit(%v) = %s, want %s", c.radios, got, c.want)
		}
	}
}

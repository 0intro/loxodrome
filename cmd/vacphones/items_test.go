package main

import (
	"os"
	"reflect"
	"strings"
	"testing"
	"time"

	"github.com/0intro/loxodrome/internal/tel"
)

const failure = failureLabel

// The plates of 2026-10-29, cut to their header, their item 2 and their
// radio-failure block, as poppler's -layout prints them.
func TestPlatePhones(t *testing.T) {
	cases := []struct {
		ident string
		unit  string
		want  []tel.Entry
	}{
		{
			// The ATIS of the header, the ATS item's numbers, and the
			// radio-failure block's, which a page break ends.
			ident: "LFKJ", unit: tel.TWR,
			want: []tel.Entry{
				{Unit: tel.ATIS, Number: "04 95 23 59 85", Dial: "+33495235985"},
				{Unit: tel.TWR, Number: "04 95 23 59 70", Dial: "+33495235970"},
				{Unit: tel.ATS, Number: "04 95 23 59 73", Dial: "+33495235973", Label: "Chef CA / ATC manager"},
				{Unit: tel.ATS, Number: "06 86 87 85 22", Dial: "+33686878522", Label: "Chef CA / ATC manager"},
				{Unit: tel.TWR, Number: "(+33)4 95 23 59 60", Dial: "+33495235960", Label: failure},
				{Unit: tel.TWR, Number: "04 95 20 11 95", Dial: "+33495201195", Label: failure},
			},
		},
		{
			// A military plate prints a telephone pictogram for TEL.
			ident: "LFQE", unit: tel.TWR,
			want: []tel.Entry{
				{Unit: tel.ATS, Number: "03 29 87 83 52", Dial: "+33329878352", Label: "chef CLA"},
				{Unit: tel.TWR, Number: "03 29 87 82 51", Dial: "+33329878251", Label: "Principal"},
				{Unit: tel.TWR, Number: "03 29 87 82 74", Dial: "+33329878274", Label: "Secondaire"},
				{Unit: tel.TWR, Number: "03 54 65 80 97", Dial: "+33354658097", Label: "Secours"},
			},
		},
	}
	for _, tc := range cases {
		t.Run(tc.ident, func(t *testing.T) {
			b, err := os.ReadFile("testdata/" + tc.ident + ".txt")
			if err != nil {
				t.Fatal(err)
			}
			var c tel.Counts
			if got := platePhones(plateText(b), tc.unit, &c); !reflect.DeepEqual(got, tc.want) {
				t.Errorf("platePhones(%s) =\n\t%q\nwant\n\t%q", tc.ident, got, tc.want)
			}
		})
	}
}

func TestHeaderPhones(t *testing.T) {
	cases := []struct {
		name string
		line string
		want []tel.Entry
	}{
		{
			name: "LFLC the ATIS after the FIS",
			line: "FIS : 122.230 ATIS : 136.405 04 73 62 74 38",
			want: []tel.Entry{{Unit: tel.ATIS, Number: "04 73 62 74 38", Dial: "+33473627438"}},
		},
		{
			name: "LFNR another aerodrome's ATIS",
			line: "ATIS : PROVENCE 125.355      04 42 31 15 15                                     VDF",
			want: []tel.Entry{{Unit: tel.ATIS, Number: "04 42 31 15 15", Dial: "+33442311515", Label: "PROVENCE"}},
		},
		{
			name: "LFNZ two aerodromes' ATIS",
			line: "ATIS : 125.355 (PROVENCE)     04 42 31 15 15 - 120.830 (AVIGNON)                                       04 90 84 32 84",
			want: []tel.Entry{
				{Unit: tel.ATIS, Number: "04 42 31 15 15", Dial: "+33442311515", Label: "PROVENCE"},
				{Unit: tel.ATIS, Number: "04 90 84 32 84", Dial: "+33490843284", Label: "AVIGNON"},
			},
		},
		{
			name: "LFPO an ATIS in each language",
			line: "ATIS 126.505 (FR)     01 87 36 68 28 (FR) - 131.355 (EN) 01 87 36 68 30 (EN)                 ILS/DME RWY 02 OLN 110.3",
			want: []tel.Entry{
				{Unit: tel.ATIS, Number: "01 87 36 68 28", Dial: "+33187366828", Label: "FR"},
				{Unit: tel.ATIS, Number: "01 87 36 68 30", Dial: "+33187366830", Label: "EN"},
			},
		},
		{
			name: "LFPE the VFR ATIS",
			line: "ATIS/V 126.725 FR seulement /only     01 60 04 88 75",
			want: []tel.Entry{{Unit: tel.ATIS, Number: "01 60 04 88 75", Dial: "+33160048875", Label: "ATIS/V"}},
		},
		{
			name: "LFCR the weather station beside the tower",
			line: "TWR : 118.130                                                     STAP: absence ATS 118.130    05 65 77 17 67",
			want: []tel.Entry{{Unit: tel.MET, Number: "05 65 77 17 67", Dial: "+33565771767", Label: "STAP"}},
		},
		{
			name: "LFBO a note in the right column",
			line: "ATIS : 123.130   05 67 22 94 34                                  (1) Réservé aux VFR en espace D sur clairance CTL",
			want: []tel.Entry{{Unit: tel.ATIS, Number: "05 67 22 94 34", Dial: "+33567229434"}},
		},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			var c tel.Counts
			if got := headerPhones(tc.line, &c); !reflect.DeepEqual(got, tc.want) {
				t.Errorf("headerPhones(%q) =\n\t%q\nwant\n\t%q", tc.line, got, tc.want)
			}
		})
	}
}

func TestAtsItem(t *testing.T) {
	cases := []struct {
		name string
		page string
		body string
		ok   bool
	}{
		{
			name: "ended by the next item",
			page: "  1 - Situation / Location : 5 km SW Pontoise.\n  2 - ATS : 0800-1900\n             Chef CA / ATC Manager - TEL : 01 30 31 13 25\n  3 - VFR de nuit / Night VFR : Agréé / Approved.\n",
			body: "0800-1900#Chef CA / ATC Manager - TEL : 01 30 31 13 25",
			ok:   true,
		},
		{
			name: "LFLA a head printed twice",
			page: "  2 - ATS : ATS : AFIS : Du 01/04 au 30/09 : 0830-1200, 1300-1730\n              TEL : 03 86 48 31 89 - FAX : 03 86 42 97 06.\n  3 - VFR de nuit / Night VFR : NIL.\n",
			body: "AFIS : Du 01/04 au 30/09 : 0830-1200, 1300-1730#TEL : 03 86 48 31 89 - FAX : 03 86 42 97 06.",
			ok:   true,
		},
		{
			name: "cut by a page break",
			page: "  2 - ATS : NIL.\n\nAMDT 04/22    © Service de l'Information Aéronautique, France\n  AIP FRANCE                        AD 2 LFNO TXT 02\n  3 - VFR de nuit : NIL.\n",
			body: "NIL.",
			ok:   true,
		},
		{
			name: "no item",
			page: "  1 - Situation / Location : 5 km E Ajaccio.\n",
		},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			body, ok := atsItem(plateText([]byte(tc.page)))
			if body != tc.body || ok != tc.ok {
				t.Errorf("atsItem(%q) = %q, %v, want %q, %v", tc.page, body, ok, tc.body, tc.ok)
			}
		})
	}
}

// A radio-failure block printed last on its page runs into the next page's
// list with no blank line between (Brest): the list's numbers are other
// parties', the CAA's and the customs'.
func TestFailureBlockStopsAtTheList(t *testing.T) {
	page := strings.Join([]string{
		"   Panne de radiocommunication à l’arrivée                     Radiocommunication failure on arrival",
		"   Signaux visuels et moyens pyrotechniques indisponibles.     Visual signals and pyrotechnic means unavailable.",
		"                                        Informations diverses / Miscellaneous",
		"  1 - Situation / Location : 10,2 km NE Brest (29 - Finistère).",
		"  2 - ATS : H24.",
		"             CAA TEL : 02 98 32 02 36 - FAX : 02 98 32 04 82.",
		"  3 - VFR de nuit / Night VFR : Agréé.",
		"  9 - Douanes, Police / Customs, Police : TEL : 09 70 27 51 58.",
	}, "\n")
	body, ok := failureBlock(page)
	if want := "Signaux visuels et moyens pyrotechniques indisponibles. Visual signals and pyrotechnic means unavailable."; body != want || !ok {
		t.Errorf("failureBlock = %q, %v, want %q, true", body, ok, want)
	}
	var c tel.Counts
	want := []tel.Entry{{Unit: tel.TWR, Number: "02 98 32 02 36", Dial: "+33298320236", Label: "CAA"}}
	if got := platePhones(page, tel.TWR, &c); !reflect.DeepEqual(got, want) {
		t.Errorf("platePhones = %q, want %q", got, want)
	}
}

func TestPlateText(t *testing.T) {
	in := "← 2 - ATS : chef CLA  03 29 87 83 52"
	if got, want := plateText([]byte(in)), "  2 - ATS : chef CLA  TEL  03 29 87 83 52"; got != want {
		t.Errorf("plateText(%q) = %q, want %q", in, got, want)
	}
}

// The sidecar counts each plate number the AIP prints too, and names the
// aerodromes whose plate gives their ATIS another number.
func TestBuildArtifactAgreement(t *testing.T) {
	airports := map[string]aerodrome{
		"LFPN": {phones: []tel.Entry{{Unit: tel.ATIS, Number: "01 39 56 54 70", Dial: "+33139565470"}}},
		"LFKJ": {phones: []tel.Entry{{Unit: tel.ATIS, Number: "04 95 23 59 86", Dial: "+33495235986"}}},
	}
	rows := []row{
		{"LFKJ", []tel.Entry{{Unit: tel.ATIS, Number: "04 95 23 59 85", Dial: "+33495235985"}}},
		{"LFPN", []tel.Entry{
			{Unit: tel.ATIS, Number: "01 39 56 54 70", Dial: "+33139565470"},
			{Unit: tel.ATS, Number: "01 39 56 34 75", Dial: "+33139563475"},
		}},
	}
	art, meta := buildArtifact(rows, airports, plateStats{}, tel.Counts{}, time.Unix(0, 0), "2026-10-29", "2026-10-29", "", "fr-adcharts.json", "fr-airports.json")
	if len(art.Rows) != 2 {
		t.Fatalf("rows = %d, want 2", len(art.Rows))
	}
	if want := map[string]int{"same": 1, "plate": 2}; !reflect.DeepEqual(meta.Agreement, want) {
		t.Errorf("agreement = %v, want %v", meta.Agreement, want)
	}
	if want := []string{"LFKJ"}; !reflect.DeepEqual(meta.AtisDiffers, want) {
		t.Errorf("atisDiffers = %v, want %v", meta.AtisDiffers, want)
	}
}

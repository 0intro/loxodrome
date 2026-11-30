package aixm5build

import (
	"reflect"
	"testing"

	"github.com/0intro/loxodrome/internal/aixm5"
	"github.com/0intro/loxodrome/internal/tel"
)

// TestDeriveAirportType pins the AIXM type + longest runway mapping onto
// the OurAirports size vocabulary. These cases moved here from cmd/de
// when the per-command airport builders were merged.
func TestDeriveAirportType(t *testing.T) {
	metres := func(m float64) *float64 { return &m }
	cases := []struct {
		name string
		a    aixm5.Airport
		want string
	}{
		// aixm:abandoned outranks the shape: the DFS rows for EDOP /
		// EDHP / EDCK still publish runways and opening hours.
		{"abandoned landing site", aixm5.Airport{Type: "LS", Abandoned: true}, "closed"},
		{"abandoned aerodrome with a long runway", aixm5.Airport{
			Type:      "AD",
			Abandoned: true,
			Runways:   []aixm5.Runway{{LengthM: metres(2500)}},
		}, "closed"},
		{"heliport", aixm5.Airport{Type: "HP"}, "heliport"},
		{"landing site", aixm5.Airport{Type: "LS"}, "small_airport"},
		{"aerodrome, no runway length", aixm5.Airport{Type: "AD"}, "small_airport"},
		{"aerodrome, 1500 m", aixm5.Airport{
			Type:    "AD",
			Runways: []aixm5.Runway{{LengthM: metres(1500)}},
		}, "medium_airport"},
		{"aerodrome, 3000 m", aixm5.Airport{
			Type:    "AD",
			Runways: []aixm5.Runway{{LengthM: metres(3000)}},
		}, "large_airport"},
	}
	for _, c := range cases {
		if got := deriveAirportType(&c.a); got != c.want {
			t.Errorf("%s: deriveAirportType = %q, want %q", c.name, got, c.want)
		}
	}
}

func TestIcaoCountry(t *testing.T) {
	uk := IcaoCountry(map[string]string{"EG": "GB", "EI": "IE"}, "GB")
	cases := []struct{ in, want string }{
		{"EGLL", "GB"},
		{"EINN", "IE"},
		{"LFPG", "GB"}, // outside the table: the AIP's own State
		{"E", "GB"},    // too short to carry a prefix
		{"", "GB"},
	}
	for _, c := range cases {
		if got := uk(c.in); got != c.want {
			t.Errorf("IcaoCountry(%q) = %q, want %q", c.in, got, c.want)
		}
	}
}

// TestBuildAirportsPrefersRicherDuplicate covers the rule that lets one
// designator appear in two documents: ENAIRE files an aerodrome both in
// its own per-aerodrome document, with runways, and in the bundled
// ADHP_Restricted / ADHP_Temp lists, header only. The header-only copy
// must not win, whichever order they decode in.
func TestBuildAirportsPrefersRicherDuplicate(t *testing.T) {
	metres := func(m float64) *float64 { return &m }
	rich := aixm5.Airport{
		Designator: "LEMD", Type: "AD", Name: "MADRID",
		Runways: []aixm5.Runway{{Le: "14L", He: "32R", LengthM: metres(3500)}},
	}
	sparse := aixm5.Airport{Designator: "LEMD", Type: "AD", Name: "MADRID"}

	for _, order := range []struct {
		name string
		list []aixm5.Airport
	}{
		{"sparse first", []aixm5.Airport{sparse, rich}},
		{"rich first", []aixm5.Airport{rich, sparse}},
	} {
		msg := &aixm5.Message{Airports: order.list}
		art, meta, err := BuildAirports(msg, "test", nil, "", AirportsOptions{
			Country:         "ES",
			CountryFromIcao: IcaoCountry(map[string]string{"LE": "ES"}, "ES"),
			Now:             testNow,
			MinAirports:     1,
			MaxAirports:     10,
		})
		if err != nil {
			t.Fatalf("%s: %v", order.name, err)
		}
		if len(art.Rows) != 1 {
			t.Fatalf("%s: %d rows, want the duplicate collapsed to 1", order.name, len(art.Rows))
		}
		if meta.RunwayCount != 1 {
			t.Errorf("%s: RunwayCount = %d, want the richer record's 1", order.name, meta.RunwayCount)
		}
	}
}

// TestBuildAirportsMilitary covers the effective military flag: the
// decoder sets Airport.Military from a controlType of MILITARY or JOINT,
// and the builder additionally accepts the abbreviated MIL some
// publishers file. The meta counts what the row says.
func TestBuildAirportsMilitary(t *testing.T) {
	msg := &aixm5.Message{Airports: []aixm5.Airport{
		{Designator: "ETNS", Type: "AD", ControlType: "MIL"},
		{Designator: "EDDF", Type: "AD"},
		{Designator: "EDXX", Type: "AD", Military: true},
	}}
	art, meta, err := BuildAirports(msg, "test", nil, "", AirportsOptions{
		Country:         "DE",
		CountryFromIcao: IcaoCountry(map[string]string{"ED": "DE", "ET": "DE"}, "DE"),
		Now:             testNow,
		MinAirports:     1,
		MaxAirports:     10,
	})
	if err != nil {
		t.Fatal(err)
	}
	if meta.MilitaryCount != 2 {
		t.Errorf("MilitaryCount = %d, want 2 (the MIL controlType and the decoder-set flag)", meta.MilitaryCount)
	}
	// Column 11 is "military"; rows are sorted by ICAO, so EDDF is first.
	if got := art.Rows[0].([]any)[11].(bool); got {
		t.Error("EDDF should not be military")
	}
}

// TestBuildAirportsChartColumn covers the optional trailing column a
// publisher with aerodrome charts appends. Without it neither the column
// nor the chartFields key appears, which is what keeps the other
// publishers' documents unchanged.
func TestBuildAirportsChartColumn(t *testing.T) {
	msg := &aixm5.Message{Airports: []aixm5.Airport{{Designator: "EBAW", Type: "AD"}}}
	opts := AirportsOptions{
		Country:         "BE",
		CountryFromIcao: IcaoCountry(map[string]string{"EB": "BE"}, "BE"),
		Now:             testNow,
		MinAirports:     1,
		MaxAirports:     10,
	}

	plain, plainMeta, err := BuildAirports(msg, "test", nil, "", opts)
	if err != nil {
		t.Fatal(err)
	}
	if plain.ChartFields != nil {
		t.Error("chartFields should be absent without a chart map")
	}
	if n := len(plain.Rows[0].([]any)); n != len(airportsOutputFields) {
		t.Errorf("row width = %d, want %d", n, len(airportsOutputFields))
	}
	if plainMeta.ChartCount != 0 {
		t.Error("chartCount should stay zero without a chart map")
	}

	opts.Charts = map[string][]any{"EBAW": {[]string{"ADC", "Aerodrome chart", "https://example.test/adc.pdf"}}}
	opts.ChartFields = []string{"code", "title", "url"}
	withCharts, chartMeta, err := BuildAirports(msg, "test", nil, "", opts)
	if err != nil {
		t.Fatal(err)
	}
	if len(withCharts.ChartFields) != 3 {
		t.Errorf("chartFields = %v, want the three-column shape", withCharts.ChartFields)
	}
	row := withCharts.Rows[0].([]any)
	if n := len(row); n != len(airportsOutputFields)+1 {
		t.Fatalf("row width = %d, want one more than the base shape", n)
	}
	if got := len(row[len(row)-1].([]any)); got != 1 {
		t.Errorf("trailing charts cell holds %d entries, want 1", got)
	}
	if chartMeta.ChartCount != 1 {
		t.Errorf("ChartCount = %d, want 1", chartMeta.ChartCount)
	}
	if withCharts.Fields[len(withCharts.Fields)-1] != "charts" {
		t.Error("the charts column should be named in Fields")
	}
}

// TestBuildAirportsPhoneColumn: a publisher reading telephone numbers gets
// them at index 19, the chart and pad columns before it null, its services'
// numbers before its contacts', each once.
func TestBuildAirportsPhoneColumn(t *testing.T) {
	msg := &aixm5.Message{Airports: []aixm5.Airport{{
		Designator: "EGGW",
		Type:       "AD",
		ServiceNotes: []aixm5.ServiceNote{
			{Type: "ATIS", Text: "ATIS also available on Tel: 01582-395225"},
			{Type: "BRIEFING", Text: "Flight Plans can be telephoned to 01624-827548"},
		},
		Contacts: []aixm5.Contact{{Phone: []string{"01582-395029 (ATC)", "01582-405100", "01582-395225 (ATIS)"}}},
	}}}
	opts := AirportsOptions{
		Country:         "UK",
		CountryFromIcao: IcaoCountry(map[string]string{"EG": "GB"}, "GB"),
		Now:             testNow,
		MinAirports:     1,
		MaxAirports:     10,
		PhonePlan:       tel.UK,
	}
	art, meta, err := BuildAirports(msg, "test", nil, "", opts)
	if err != nil {
		t.Fatal(err)
	}
	if want := append(append([]string{}, airportsOutputFields...), "charts", "pads", "phones"); !reflect.DeepEqual(art.Fields, want) {
		t.Errorf("fields = %v, want %v", art.Fields, want)
	}
	if !reflect.DeepEqual(art.PhoneFields, tel.Fields) {
		t.Errorf("phoneFields = %v, want %v", art.PhoneFields, tel.Fields)
	}
	row := art.Rows[0].([]any)
	if row[17] != nil || row[18] != nil {
		t.Errorf("charts, pads = %v, %v, want null", row[17], row[18])
	}
	want := []any{
		[]string{"ATIS", "01582-395225", "+441582395225", ""},
		[]string{"ATS", "01582-395029", "+441582395029", "ATC"},
		[]string{"AD", "01582-405100", "+441582405100", ""},
	}
	if got := row[19]; !reflect.DeepEqual(got, want) {
		t.Errorf("phones = %v, want %v", got, want)
	}
	if meta.Phones == nil || meta.Phones.Entries != 3 || meta.Phones.Aerodromes != 1 {
		t.Errorf("meta phones = %+v, want 3 entries at 1 aerodrome", meta.Phones)
	}

	// Georgia's units: a service's provider labels its numbers by name, an
	// extension kept with its number, a briefing office's left out.
	msg.Airports[0].ServiceNotes = nil
	msg.Airports[0].Contacts = nil
	msg.Airports[0].ServiceContacts = []aixm5.ServiceContact{
		{Type: "TWR", Contact: aixm5.Contact{Name: "KUTAISI TWR", Phone: []string{"+995322744270", "+995577223328"}}},
		{Type: "AFIS", Contact: aixm5.Contact{Name: "AMBROLAURI AFIS", Phone: []string{"+995322744477(701)"}}},
		{Type: "BRIEFING", Contact: aixm5.Contact{Name: "KUTAISI BOF", Phone: []string{"+995322744355"}}},
	}
	opts.PhonePlan = tel.Georgia
	units, _, err := BuildAirports(msg, "test", nil, "", opts)
	if err != nil {
		t.Fatal(err)
	}
	wantUnits := []any{
		[]string{"TWR", "+995322744270", "+995322744270", "KUTAISI TWR"},
		[]string{"TWR", "+995577223328", "+995577223328", "KUTAISI TWR"},
		[]string{"AFIS", "+995322744477(701)", "+995322744477", "AMBROLAURI AFIS"},
	}
	if got := units.Rows[0].([]any)[19]; !reflect.DeepEqual(got, wantUnits) {
		t.Errorf("unit phones = %v, want %v", got, wantUnits)
	}
	opts.PhonePlan = tel.UK
	msg.Airports[0].ServiceContacts = nil

	// A field whose radio is an AFIS: "(Tower)" names its building.
	msg.Airports[0].Radio = []aixm5.RadioChannel{{Freq: "124.025", Unit: "AFIS", CallSign: "WELLESBOURNE INFORMATION"}}
	msg.Airports[0].Contacts = []aixm5.Contact{{Phone: []string{"01789-842000 (Tower)"}}}
	towerless, _, err := BuildAirports(msg, "test", nil, "", opts)
	if err != nil {
		t.Fatal(err)
	}
	if got := towerless.Rows[0].([]any)[19].([]any)[0]; !reflect.DeepEqual(got, []string{"AFIS", "01789-842000", "+441789842000", "Tower"}) {
		t.Errorf("tower at an AFIS field = %v, want the AFIS's", got)
	}

	opts.Charts = map[string][]any{}
	opts.ChartFields = []string{"code", "title", "url"}
	withCharts, _, err := BuildAirports(msg, "test", nil, "", opts)
	if err != nil {
		t.Fatal(err)
	}
	if got := withCharts.Rows[0].([]any)[17]; !reflect.DeepEqual(got, []any{}) {
		t.Errorf("charts = %v, want an empty list", got)
	}
}

// An eAIP's prose keeps the numbers its words give a unit, a radio
// failure procedure's numbers take its label wherever the aerodrome
// prints them, and a unit's number printed with words of its own reads.
func TestAirportPhonesNotes(t *testing.T) {
	a := &aixm5.Airport{
		ServiceNotes: []aixm5.ServiceNote{
			{Text: "the schedule shall be coordinated with Helsinki-Vantaa approach supervisor, TEL +358 29 150 2150."},
			{Text: "Approval shall be requested in advance via TEL +358 20 708 3308."},
			{Type: "OTHER:ATS", Text: "Aircraft having telephone, call +358 29 150 2150.", Label: "Radio communication failure"},
		},
		ServiceContacts: []aixm5.ServiceContact{{Type: "TWR", Contact: aixm5.Contact{Name: "HELSINKI TWR", Phone: []string{"+358 29 150 2351 (ATC)"}}}},
	}
	got := airportPhones(a, []any{[]any{"118.600", "TWR", "HELSINKI TOWER"}}, tel.Finland, nil)
	want := []tel.Entry{
		{Unit: tel.ATS, Number: "+358 29 150 2351", Dial: "+358291502351", Label: "ATC"},
		{Unit: tel.APP, Number: "+358 29 150 2150", Dial: "+358291502150", Label: "Radio communication failure"},
	}
	if !reflect.DeepEqual(got, want) {
		t.Errorf("airportPhones =\n\t%+v\nwant\n\t%+v", got, want)
	}
}

// A field of another country in the set dials in its own plan:
// Podgorica's national number in Serbia's set is Montenegro's.
func TestBuildAirportsCountryPlans(t *testing.T) {
	msg := &aixm5.Message{Airports: []aixm5.Airport{{
		Designator: "LYPG",
		Type:       "AD",
		Contacts:   []aixm5.Contact{{Phone: []string{"020 444 233"}}},
	}}}
	opts := AirportsOptions{
		Country:         "RS",
		CountryFromIcao: func(string) string { return "ME" },
		Now:             testNow,
		MinAirports:     1, MaxAirports: 10,
		PhonePlan:    tel.Serbia,
		CountryPlans: map[string]*tel.Plan{"ME": tel.Montenegro},
	}
	art, _, err := BuildAirports(msg, "test", nil, "", opts)
	if err != nil {
		t.Fatal(err)
	}
	if got := art.Rows[0].([]any)[19].([]any)[0].([]string)[2]; got != "+38220444233" {
		t.Errorf("Podgorica's dial = %s, want +38220444233", got)
	}
}

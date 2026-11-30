package tel

import (
	"encoding/json"
	"os"
	"slices"
	"testing"
)

// TestFrenchFixture holds the French plan to the table src/lib/format/phone.ts
// reads too.
func TestFrenchFixture(t *testing.T) {
	b, err := os.ReadFile("../../tests/fixtures/tel-fr.json")
	if err != nil {
		t.Fatal(err)
	}
	var cases [][2]*string
	if err := json.Unmarshal(b, &cases); err != nil {
		t.Fatal(err)
	}
	for _, c := range cases {
		printed := *c[0]
		got, ok := France.Dial(printed)
		switch {
		case c[1] == nil && ok:
			t.Errorf("France.Dial(%q) = %q, want none", printed, got)
		case c[1] != nil && (!ok || got != *c[1]):
			t.Errorf("France.Dial(%q) = %q, %v, want %q", printed, got, ok, *c[1])
		}
	}
}

func TestDial(t *testing.T) {
	for _, c := range []struct {
		plan    *Plan
		printed string
		want    string
	}{
		{UK, "01252-526017", "+441252526017"},
		{UK, "028-9093 5124", "+442890935124"},
		{UK, "07710-364933", "+447710364933"},
		{NANP, "617-455-3003", "+16174553003"},
		{NANP, "(650) 329-2444", "+16503292444"},
		{NANP, "515-974- 8016", "+15159748016"},
		{Iceland, "+354 424 4020", "+3544244020"},
		{Slovakia, "+421/2/48 57 20 90", "+421248572090"},
		{Romania, "+40-(0)240-511581", "+40240511581"},
		// Podgorica, in Serbia's set.
		{Serbia, "+382 20 444 222", "+38220444222"},
		{Belgium, "+32 (0) 71 20 04 12", "+3271200412"},
		{Belgium, "+ 32 (0) 2 442 55 00", "+3224425500"},
		{Germany, "+49 711 948-0", "+497119480"},
		{Germany, "+49 6103 9418-613", "+4961039418613"},
		{Georgia, "+995322744298", "+995322744298"},
		{Italy, "+ 39 06 65650318", "+390665650318"},
		{Ireland, "+ 353 71 916 84 61", "+353719168461"},
		{Polynesia, "40 50 32 32", "+68940503232"},
		{Polynesia, "(689) 40 543 794", "+68940543794"},
		{NewCaledonia, "35 24 24", "+687352424"},
		{Wallis, "(681) 72 12 10", "+681721210"},
		{France, "0 820 811 414", "+33820811414"},
		{France, "04 67 809 909", "+33467809909"},
		{France, "+33 (0) 493 904 110", "+33493904110"},
		// A direct dial is no hours: "1234-2100" is no time range here.
		{Germany, "+49 7541 1234-2100", "+49754112342100"},
		// ROMATSA's bracketed area code and spaced hyphens.
		{Romania, "+40-(268)-410.777", "+40268410777"},
		{Romania, "+40 - (0)241 - 255177", "+40241255177"},
	} {
		if got, ok := c.plan.Dial(c.printed); !ok || got != c.want {
			t.Errorf("+%s Dial(%q) = %q, %v, want %q", c.plan.Code, c.printed, got, ok, c.want)
		}
	}
	for _, c := range []struct {
		plan    *Plan
		printed string
	}{
		{France, "0800-1100"},
		{France, "118.250"},
		{France, "811.526.5001"},
		{France, "02 64 41 23 45"},
		{France, "00 00 00 00 00"},
		{France, "+0123456789"},
		{NewCaledonia, "118.100"},
		{NANP, "118.30 120.25"},
		{Germany, "01.04.-31.10."},
		// Varkaus's old and new figures printed together.
		{Finland, "+358 400 451 458 703 183 020"},
		{France, ""},
		{France, " "},
		{UK, "0800-1100 123"},
		// EBCT's misprinted +32: the code +356 runs past the group.
		{Belgium, "+35 (0) 65 44 71 11"},
		{Romania, "(+4) 0722.361251"},
		{NANP, "0800-1100 12"},
		{Polynesia, "86 10 70"},
	} {
		if got, ok := c.plan.Dial(c.printed); ok {
			t.Errorf("+%s Dial(%q) = %q, want none", c.plan.Code, c.printed, got)
		}
	}
}

// The texts are the SIA's, the UK's, Germany's, Belgium's, Iceland's and
// Slovakia's own.
var readCases = []struct {
	name  string
	text  string
	unit  string
	plan  *Plan
	field bool
	want  []Entry
}{
	{
		name: "LFPN service de contrôle",
		text: "TWR : 0600-2100.#SNA RP : Service de contrôle TEL : 01 39 56 34 75 - FAX : 01 39 56 43 26",
		unit: TWR, plan: France,
		want: []Entry{{ATS, "01 39 56 34 75", "+33139563475", "SNA RP : Service de contrôle"}},
	},
	{
		name: "LFAQ tower, manager and AFIS",
		text: "TWR : HIV : LUN-VEN : 0800-1800. SAM : 0830-1600.#Extension possible sur PPR auprès de l'exploitant d'AD le dernier jour ouvrable avant 1300.#" +
			"TEL : 03 22 75 06 01 - FAX : 03 22 38 13 15 (TWR).#TEL : 03 22 74 38 14 - FAX : 03 22 74 38 13 (Chef CA).#" +
			"AFIS : hors HOR TWR, sur PPR auprès de l'exploitant d'AD le dernier jour ouvrable avant 1000.#TEL : 03 22 74 38 16.\\\\" +
			"TWR :WIN : MON-FRI : 0800-1800.#TEL : 03 22 75 06 01 - FAX : 03 22 38 13 15 (TWR).#TEL : 03 22 74 38 14 - FAX :  03 22 74 38 13 (ATC Manager).#" +
			"AFIS : outside TWR SKED, PPR from AD operator on the last working day before 1000.#TEL : 03 22 74 38 16.",
		unit: TWR, plan: France,
		want: []Entry{
			{TWR, "03 22 75 06 01", "+33322750601", ""},
			{ATS, "03 22 74 38 14", "+33322743814", `Chef CA\\ATC Manager`},
			{AFIS, "03 22 74 38 16", "+33322743816", ""},
		},
	},
	{
		name: "LFRC operator and an AFIS in the tower",
		text: "AFIS.#LUN-VEN : (HIV) 0730-1700, (ETE) 0700-1645#\nTEL : 02 33 22 91 30 (AD) 02 33 22 51 37 (TWR)#E-mail : afis.cherbourg@edeis.com",
		unit: AFIS, plan: France,
		want: []Entry{
			{AD, "02 33 22 91 30", "+33233229130", ""},
			{AFIS, "02 33 22 51 37", "+33233225137", "TWR"},
		},
	},
	{
		name: "LFCK PPR line and the spare number",
		text: "AFIS : #- LUN-VEN : 0500-2045#En dehors de ces horaires, ouverture pour vols commerciaux programmés et EVASAN uniquement sur PPR 05 HR, TEL : 05 63 70 82 54.#" +
			"TEL : 05 63 70 82 55#TEL secours en cas de panne : 06 25 87 09 79.#E-mail : tour@aeroport81.fr\\\\" +
			"AFIS : #Outside these SKED, only for scheduled commercial flights and MEDEVAC upon PPR 05 HR, TEL: 05 63 70 82 54.#" +
			"TEL : 05 63 70 82 55#Spare phone in case of failure : 06 25 87 09 79.#E-mail : tour@aeroport81.fr",
		unit: AFIS, plan: France,
		want: []Entry{
			{AD, "05 63 70 82 54", "+33563708254", ""},
			{AFIS, "05 63 70 82 55", "+33563708255", ""},
			{AFIS, "06 25 87 09 79", "+33625870979", `secours en cas de panne\\Spare phone in case of failure`},
		},
	},
	{
		name: "LFRQ one number, two labels",
		text: "LUN-VEN (sauf JF) : 0700-1900#\nSAM, DIM et JF : 0800-1800\n#Chef CA : TEL : 02 98 94 33 01.\\\\" +
			"MON-FRI (except public HOL): 0700-1900#\nSAT-SUN and public HOL: 0800-1800\n#ATC manager : TEL : 02 98 94 33 01.",
		unit: TWR, plan: France,
		want: []Entry{{ATS, "02 98 94 33 01", "+33298943301", `Chef CA\\ATC manager`}},
	},
	{
		name: "LFBE a handling agent's numbers",
		text: "0700-1900\n#Extension possible pour tout trafic avec PN 48 HR, PPR à EGC AERO pendant les heures de bureau.#TEL : 05 53 22 25 33 - 06 33 35 50 32.",
		unit: TWR, plan: France,
		want: []Entry{
			{AD, "05 53 22 25 33", "+33553222533", ""},
			{AD, "06 33 35 50 32", "+33633355032", ""},
		},
	},
	{
		name: "LFAT a compound number",
		text: "ETE : 0700 - 1130, 1300 - 1700.#Extension possible pour vols commerciaux uniquement. PPR auprès\nde l'exploitant AD (REGIE PUBLIQUE AILE II) 24 HR avant la date prévue du vol.#TEL : 03 21 06 62 86/71#Chef CA : TEL : 03 21 06 62 70.",
		unit: TWR, plan: France,
		want: []Entry{
			{TWR, "03 21 06 62 86", "+33321066286", ""},
			{TWR, "03 21 06 62 71", "+33321066271", ""},
			{ATS, "03 21 06 62 70", "+33321066270", "Chef CA"},
		},
	},
	{
		name: "LFVM another aerodrome's tower under an AFIS",
		text: "Renseignements sur ouverture : TWR ST PIERRE (0)508 41 18 22.",
		unit: AFIS, plan: France,
		want: []Entry{{TWR, "(0)508 41 18 22", "+508411822", "Renseignements sur ouverture : TWR ST PIERRE"}},
	},
	{
		name: "LFQQ a telephone word glued to a word",
		text: "Diffusion des parametres DEP et ARR.TEL 0320161954.",
		unit: ATIS, plan: France,
		want: []Entry{{ATIS, "0320161954", "+33320161954", "Diffusion des parametres DEP et ARR"}},
	},
	{
		name: "LFVM Saint-Pierre's tower",
		text: "TEL : +33 (0)5 08 55 64 60 - FAX : +33 (0)5 08 41 64 60.#Renseignements sur ouverture : TWR ST PIERRE (0)508 41 18 22.",
		unit: ATS, plan: France,
		want: []Entry{
			{ATS, "+33 (0)5 08 55 64 60", "+508556460", ""},
			{TWR, "(0)508 41 18 22", "+508411822", "Renseignements sur ouverture : TWR ST PIERRE"},
		},
	},
	{
		name: "NWWD a list and a fax",
		text: "AFIS - HOR NOTAM, PPR 24 HR ouvrées en dehors, auprès de l'exploitant d'AD.#TEL AFIS : 47 84 30, 95 42 78.  FAX AFIS : 47 84 32",
		unit: AFIS, plan: NewCaledonia,
		want: []Entry{
			{AFIS, "47 84 30", "+687478430", ""},
			{AFIS, "95 42 78", "+687954278", ""},
		},
	},
	{
		name: "NTAA an international form and a local one",
		text: "H24 - TEL : (+689) 40 54 77 20 ou/or 40 86 11 55",
		unit: TWR, plan: Polynesia,
		want: []Entry{
			{TWR, "(+689) 40 54 77 20", "+68940547720", ""},
			{TWR, "40 86 11 55", "+68940861155", ""},
		},
	},
	{
		name: "LFOE AD 2.11 civil and military lines",
		text: "02.32.62.13.93 (CIV) - 811.105.2355 (MIL)",
		unit: MET, plan: France, field: true,
		want: []Entry{{MET, "02.32.62.13.93", "+33232621393", "CIV"}},
	},
	{
		name: "LFOE AD 2.2 a label past a military number",
		text: "02.77.63.32.09 - 862.105.33.38 - 06.76.78.94.41 (Directeur des vols / Flight Director)",
		unit: AD, plan: France, field: true,
		want: []Entry{
			{AD, "02.77.63.32.09", "+33277633209", "Directeur des vols / Flight Director"},
			{AD, "06.76.78.94.41", "+33676789441", "Directeur des vols / Flight Director"},
		},
	},
	{
		name: "LFLS labels kept apart",
		text: "+33 4 76 65 48 48 - +33 4 76 65 55 35 (OPS)",
		unit: AD, plan: France, field: true,
		want: []Entry{
			{AD, "+33 4 76 65 48 48", "+33476654848", ""},
			{AD, "+33 4 76 65 55 35", "+33476655535", "OPS"},
		},
	},
	{
		name: "LFPT a label before a dash",
		text: "Chef CA / ATC Manager - TEL : 01 30 31 13 25",
		unit: TWR, plan: France,
		want: []Entry{{ATS, "01 30 31 13 25", "+33130311325", "Chef CA / ATC Manager"}},
	},
	{
		name: "LFGJ a clause naming no unit labels nothing",
		text: "E-mail : operations.dole@edeis.com, TEL : 03 84 72 87 25.",
		unit: TWR, plan: France,
		want: []Entry{{TWR, "03 84 72 87 25", "+33384728725", ""}},
	},
	{
		name: "LFAC a number wrapped onto the next line",
		text: "AFIS :#HIV / WIN : 0830-1630#En dehors de ces HOR, PPR 48 HR pour EVASAN et vols commerciaux au#03 52 44 04 17 ou 03 21 35 22 66",
		unit: AFIS, plan: France,
		want: []Entry{
			{AD, "03 52 44 04 17", "+33352440417", ""},
			{AD, "03 21 35 22 66", "+33321352266", ""},
		},
	},
	{
		name: "LFMC a parenthesis past a military network's number",
		text: "TEL 04 98 11 74 51 - TEL MIL : 864 834 7451 (CDT ESA)*#TEL 04 98 11 74 55 - TEL MIL : 864 834 7455 (TWR)*",
		unit: TWR, plan: France,
		want: []Entry{
			{TWR, "04 98 11 74 51", "+33498117451", "CDT ESA"},
			{TWR, "04 98 11 74 55", "+33498117455", ""},
		},
	},
	{
		name: "LFMI a list joined by dashes",
		text: "PPR LFMIZPZX - TEL 04 42 56 13 49 - 04 13 93 91 95 - 864 125 9195",
		unit: TWR, plan: France,
		want: []Entry{
			{AD, "04 42 56 13 49", "+33442561349", "PPR LFMIZPZX"},
			{AD, "04 13 93 91 95", "+33413939195", "PPR LFMIZPZX"},
		},
	},
	{
		name: "LFOP a sentence wrapped before its number",
		text: "Pour aéronef autre que ligne régulière, EVASAN ou aéronef d'Etat, PPR au plus tard le dernier jour#ouvrable avant 1500 : par SITA : UROAPXH ou TEL : 02 35 79 41 03 ou FAX : 02 35 79 41 22.#TEL : 02 35 80 46 62 - FAX : 02 35 80 53 03.",
		unit: TWR, plan: France,
		want: []Entry{
			{AD, "02 35 79 41 03", "+33235794103", ""},
			{TWR, "02 35 80 46 62", "+33235804662", ""},
		},
	},
	{
		name: "LFOP a label stops at an alternative",
		text: "ouvrable avant 1500 : par SITA : UROAPXH ou TEL : 02 35 79 41 03 ou FAX : 02 35 79 41 22.",
		unit: TWR, plan: France,
		want: []Entry{{TWR, "02 35 79 41 03", "+33235794103", ""}},
	},
	{
		name: "LFLA an alternative inside the label's condition",
		text: "TEL astreinte hors HOR ATS en cas d'urgence ou EVASAN : 06 17 77 50 05 ou 06 74 97 62 48.",
		unit: AFIS, plan: France,
		want: []Entry{
			{AFIS, "06 17 77 50 05", "+33617775005", ""},
			{AFIS, "06 74 97 62 48", "+33674976248", ""},
		},
	},
	{
		name: "LFLH a fax after an en dash",
		text: "TEL et / and E-mail : voir exploitant / see operator – FAX : 03 85 46 47 56",
		unit: AFIS, plan: France,
	},
	{
		name: "LFMT a postal address labels nothing",
		text: "H24 - Division Circulation Aérienne - Aéroport de Montpellier Méditerranée.#CS 10012 34137 MAUGUIO Cédex TEL : 04 67 13 11 10.",
		unit: TWR, plan: France,
		want: []Entry{{TWR, "04 67 13 11 10", "+33467131110", ""}},
	},
	{
		name: "LFMZ a telephone that is also a fax",
		text: "TEL / FAX : 04 68 27 03 07 - TEL : 06 70 46 28 72 / 09 62 10 58 87.",
		unit: AFIS, plan: France,
		want: []Entry{
			{AFIS, "04 68 27 03 07", "+33468270307", ""},
			{AFIS, "06 70 46 28 72", "+33670462872", ""},
			{AFIS, "09 62 10 58 87", "+33962105887", ""},
		},
	},
	{
		name: "LFSB a tail of two groups",
		text: "TEL : 00 33 (0)3 89 90 26 41 / 78 31.",
		unit: TWR, plan: France,
		want: []Entry{
			{TWR, "00 33 (0)3 89 90 26 41", "+33389902641", ""},
			{TWR, "00 33 (0)3 89 90 78 31", "+33389907831", ""},
		},
	},
	{
		name: "EGAA a parenthesis inside the label",
		text: "079-2087 7721 (NATS ATC, Mon-Fri 0900-1700 (0800-1600))",
		unit: AD, plan: UK, field: true,
		want: []Entry{{ATS, "079-2087 7721", "+447920877721", "NATS ATC, Mon-Fri 0900-1700 (0800-1600)"}},
	},
	{
		name: "EGET the UK's flight information service officer",
		text: "01595-744481 (Duty FISO)",
		unit: AD, plan: UK, field: true,
		want: []Entry{{AFIS, "01595-744481", "+441595744481", "Duty FISO"}},
	},
	{
		name: "EGDP an air/ground station spelt apart",
		text: "01305-700001 (Air Ground / PPR)",
		unit: AD, plan: UK, field: true,
		want: []Entry{{AA, "01305-700001", "+441305700001", "Air Ground / PPR"}},
	},
	{
		name: "ED1764 four figures joined to four that are no time",
		text: "+49 89 3068-2221 \n+49 89 3068-2221 OPS\n",
		unit: AD, plan: Germany, field: true,
		want: []Entry{{AD, "+49 89 3068-2221", "+498930682221", "OPS"}},
	},
	{
		name: "EDDS an airport's operations centre is the operator's",
		text: "+49 711 948-3333 (Airport Operations Center)",
		unit: AD, plan: Germany, field: true,
		want: []Entry{{AD, "+49 711 948-3333", "+497119483333", "Airport Operations Center"}},
	},
	{
		name: "ED1759 a list joined by und",
		text: "+49 721 974 3330 und +49 721 974 3315 OPS (Kindernotaufnahme)",
		unit: AD, plan: Germany, field: true,
		want: []Entry{
			{AD, "+49 721 974 3330", "+497219743330", ""},
			{AD, "+49 721 974 3315", "+497219743315", "OPS (Kindernotaufnahme)"},
		},
	},
	{
		name: "LFBZ the air navigation service",
		text: "SNA-SO : 5, Esplanade de l'Europe 64600 ANGLET - TEL : 05 59 22 43 80.",
		unit: TWR, plan: France,
		want: []Entry{{ATS, "05 59 22 43 80", "+33559224380", ""}},
	},
	{
		name: "FMEP the tower beside the operator",
		text: "(+262) 262 96 80 00 - TWR : (+262) 262 96 80 08",
		unit: AD, plan: France, field: true,
		want: []Entry{
			{AD, "(+262) 262 96 80 00", "+262262968000", ""},
			{TWR, "(+262) 262 96 80 08", "+262262968008", ""},
		},
	},
	{
		name: "a label less the unit it repeats",
		text: "TEL MET (IFR) : 01 75 64 22 42.#MET Istres : 04.13.93.93.14#MET : (IFR) 02 22 51 54 16",
		unit: MET, plan: France, field: true,
		want: []Entry{
			{MET, "01 75 64 22 42", "+33175642242", "(IFR)"},
			{MET, "04.13.93.93.14", "+33413939314", "Istres"},
			{MET, "02 22 51 54 16", "+33222515416", "(IFR)"},
		},
	},
	{
		name: "ATIS remarks",
		text: "Canal 8.33#\nTEL : 02 98 32 02 02",
		unit: ATIS, plan: France,
		want: []Entry{{ATIS, "02 98 32 02 02", "+33298320202", ""}},
	},
	{
		name: "ATIS available at",
		text: "ATIS disponible au 03 88 59 94 16",
		unit: ATIS, plan: France,
		want: []Entry{{ATIS, "03 88 59 94 16", "+33388599416", ""}},
	},
	{
		name: "hours and frequencies are no numbers",
		text: "TWR : LUN-VEN : 0800-1100 1215-1700, 118.250#Code 0320161954",
		unit: TWR, plan: France,
	},
	{
		name: "a field's number needs no word",
		text: "0320161954",
		unit: AD, plan: France, field: true,
		want: []Entry{{AD, "0320161954", "+33320161954", ""}},
	},
	{
		name: "UK an extension and a label",
		text: "01452-857700 Ext 223 (Ops/ATC)",
		unit: AD, plan: UK, field: true,
		want: []Entry{{ATS, "01452-857700 Ext 223", "+441452857700", "Ops/ATC"}},
	},
	{
		name: "UK an extension inside the label",
		text: "01252-471300 (Ext 2 for ATSU/PPR)",
		unit: AD, plan: UK, field: true,
		want: []Entry{{ATS, "01252-471300", "+441252471300", "Ext 2 for ATSU/PPR"}},
	},
	{
		name: "Germany annotation lines",
		text: "+49 7541 284-131 (ATIS)\n+49 711 948-3111 (Airside Duty Management)",
		unit: AD, plan: Germany, field: true,
		want: []Entry{
			{ATIS, "+49 7541 284-131", "+497541284131", ""},
			{AD, "+49 711 948-3111", "+497119483111", "Airside Duty Management"},
		},
	},
	{
		name: "Belgium or joins two numbers of one unit",
		text: "+32 (0) 56 36 20 44 or +32 (0) 56 36 20 42 ( AFIS ) +32 (0) 56 23 29 95 (CEO)",
		unit: AD, plan: Belgium, field: true,
		want: []Entry{
			{AFIS, "+32 (0) 56 36 20 44", "+3256362044", ""},
			{AFIS, "+32 (0) 56 36 20 42", "+3256362042", ""},
			{AD, "+32 (0) 56 23 29 95", "+3256232995", "CEO"},
		},
	},
	{
		name: "Iceland the unit after the number",
		text: "Tel: +354 424 4020 BIEG AFIS",
		unit: AD, plan: Iceland, field: true,
		want: []Entry{{AFIS, "+354 424 4020", "+3544244020", "BIEG AFIS"}},
	},
	{
		name: "Belgium a misprinted country code",
		text: "+35 (0) 65 44 71 11",
		unit: AD, plan: Belgium, field: true,
		want: []Entry{{AD, "(0) 65 44 71 11", "+3265447111", ""}},
	},
	{
		name: "Romania a code its print cut",
		text: "(+4) 0722.361251",
		unit: AD, plan: Romania, field: true,
		want: []Entry{{AD, "0722.361251", "+40722361251", ""}},
	},
	{
		name: "Saint-Pierre a number glued to the one before, PPR to the tower's address",
		text: "PPR PN 72 HR à LFVPZTZX ou ops-lfvp-ld@aviation-civile.gouv.fr ou TEL 05 08 41 18 22/05 08 55 18 05.",
		unit: TWR, plan: France,
		want: []Entry{
			{TWR, "05 08 41 18 22", "+508411822", ""},
			{TWR, "05 08 55 18 05", "+508551805", ""},
		},
	},
	{
		name: "a fax list",
		text: "TEL : 03 22 75 06 01 - FAX : 03 22 38 13 15 / 03 22 38 13 16",
		unit: TWR, plan: France,
		want: []Entry{{TWR, "03 22 75 06 01", "+33322750601", ""}},
	},
	{
		name: "a télécopieur is a fax",
		text: "Télécopieur : 01 39 56 43 26",
		unit: AD, plan: France, field: true,
	},
	{
		name: "LFRI a line opening on ATS opens no section",
		text: "AFIS : 0800-1700#ATS fermé le 25 décembre.#TEL : 02 99 29 60 00",
		unit: AFIS, plan: France,
		want: []Entry{{AFIS, "02 99 29 60 00", "+33299296000", ""}},
	},
	{
		name: "LFBM a word pair joined by the half mark",
		text: "APP : 05.33.94.08.67 - 811.518.5001 - secours\\\\emergency : 05.58.46.28.41",
		unit: AD, plan: France, field: true,
		want: []Entry{
			{APP, "05.33.94.08.67", "+33533940867", ""},
			{APP, "05.58.46.28.41", "+33558462841", "secours/emergency"},
		},
	},
	{
		name: "LFBC a bilingual extension",
		text: "05.40.51.06.20 poste/extension 24716",
		unit: MET, plan: France, field: true,
		want: []Entry{{MET, "05.40.51.06.20 poste/extension 24716", "+33540510620", ""}},
	},
	{
		name: "NWWM a frequency after a telephone word",
		text: "Actual activity known on 118.100 MHz.",
		unit: AFIS, plan: NewCaledonia,
	},
	{
		name: "LFMD the hours printed after the number",
		text: "TEL : 04 93 48 73 10 HOR bureau / working SKED",
		unit: TWR, plan: France,
		want: []Entry{{TWR, "04 93 48 73 10", "+33493487310", "HOR bureau / working SKED"}},
	},
	{
		name: "LFBS a unit's name before the number",
		text: "Chef CA 05 58 82 86 28",
		unit: TWR, plan: France,
		want: []Entry{{ATS, "05 58 82 86 28", "+33558828628", "Chef CA"}},
	},
	{
		name: "Oradea tails of six figures",
		text: "+40-(0)259-416082 / 413952 / 410867",
		unit: AD, plan: Romania, field: true,
		want: []Entry{
			{AD, "+40-(0)259-416082", "+40259416082", ""},
			{AD, "+40-(0)259-413952", "+40259413952", ""},
			{AD, "+40-(0)259-410867", "+40259410867", ""},
		},
	},
	{
		name: "Brasov an interior extension",
		text: "+40-(268)-410.777 (int 212)",
		unit: AD, plan: Romania, field: true,
		want: []Entry{{AD, "+40-(268)-410.777 (int 212)", "+40268410777", ""}},
	},
	{
		name: "Guadeloupe a number in the parenthesis after another",
		text: "CAA : Délégation GUADELOUPE#TEL : 0590 48 20 03 (06 96 95 63 08 hors horaires de bureau / outside office hours) - FAX : 0590 48 20 50.",
		unit: AD, plan: France, field: true,
		want: []Entry{
			{AD, "0590 48 20 03", "+590590482003", ""},
			{AD, "06 96 95 63 08", "+596696956308", "hors horaires de bureau / outside office hours"},
		},
	},
	{
		name: "LFMC a flight director's line outside ATS hours",
		text: "DV Hors ATS : HIV/WIN : 1600/0700 ; ETE/SUM : 1500/0600 / Flight director outside SKED : 06.14.63.62.69",
		unit: AD, plan: France, field: true,
		want: []Entry{{AD, "06.14.63.62.69", "+33614636269", "ETE/SUM : 1500/0600 / Flight director outside SKED"}},
	},
	{
		name: "LFMC the hours after the number, a parenthesis kept whole",
		text: "04.98.11.72.44 : Permanence Base (H24)",
		unit: AD, plan: France, field: true,
		want: []Entry{{AD, "04.98.11.72.44", "+33498117244", "Permanence Base (H24)"}},
	},
	{
		name: "Slovakia a compound list",
		text: "ATIS information is also available on telephone numbers: +421/2/48 57 20 90 / 91 / 92",
		unit: ATIS, plan: Slovakia,
		want: []Entry{
			{ATIS, "+421/2/48 57 20 90", "+421248572090", ""},
			{ATIS, "+421/2/48 57 20 91", "+421248572091", ""},
			{ATIS, "+421/2/48 57 20 92", "+421248572092", ""},
		},
	},
}

func TestRead(t *testing.T) {
	for _, c := range readCases {
		t.Run(c.name, func(t *testing.T) {
			var got []Entry
			if c.field {
				got = ReadField(c.text, c.unit, c.plan, nil)
			} else {
				got = Read(c.text, c.unit, c.plan, nil)
			}
			if !slices.Equal(got, c.want) {
				t.Errorf("Read(%q) =\n\t%q\nwant\n\t%q", c.text, got, c.want)
			}
		})
	}
}

func TestLine(t *testing.T) {
	for _, c := range []struct {
		e    Entry
		want string
	}{
		{Entry{AFIS, "+995322744477(701)", "+995322744477", ""}, "+995322744477;ext=701"},
		{Entry{ATS, "01452-857700 Ext 223", "+441452857700", ""}, "+441452857700;ext=223"},
		{Entry{TWR, "+33 (0)1 39 56 34 75", "+33139563475", ""}, "+33139563475"},
		{Entry{TWR, "01 39 56 34 75", "+33139563475", ""}, "+33139563475"},
	} {
		if got := Line(c.e); got != c.want {
			t.Errorf("Line(%q) = %q, want %q", c.e.Number, got, c.want)
		}
	}
}

func TestParse(t *testing.T) {
	for _, c := range []struct {
		printed, label, unit string
		plan                 *Plan
		want                 Entry
	}{
		{"01252-526017", "ATC - Visual", AD, UK, Entry{ATS, "01252-526017", "+441252526017", "ATC - Visual"}},
		{"01223-295631", "ATIS", AD, UK, Entry{ATIS, "01223-295631", "+441223295631", ""}},
		{"+995322744477(701)", "AMBROLAURI AFIS", AFIS, Georgia, Entry{AFIS, "+995322744477(701)", "+995322744477", "AMBROLAURI AFIS"}},
		{"650-858-0606", "", ATIS, NANP, Entry{ATIS, "650-858-0606", "+16508580606", ""}},
	} {
		got, ok := Parse(c.printed, c.label, c.unit, c.plan, nil)
		if !ok || got != c.want {
			t.Errorf("Parse(%q, %q) = %q, %v, want %q", c.printed, c.label, got, ok, c.want)
		}
	}
	var n Counts
	if got, ok := Parse("DSN 312-555-1234 ext", "", ATIS, NANP, &n); ok || n.Refused["unplaced"] != 1 {
		t.Errorf("Parse(DSN) = %q, %v, refused %v, want none, 1 unplaced", got, ok, n.Refused)
	}
}

func TestCounts(t *testing.T) {
	var n Counts
	es := Read("TEL : 03 22 75 06 01 - FAX : 03 22 38 13 15 (TWR).", TWR, France, &n)
	n.Add(es)
	if n.Aerodromes != 1 || n.Entries != 1 || n.Units[TWR] != 1 || n.Refused["fax"] != 1 {
		t.Errorf("Counts = %+v, want 1 aerodrome, 1 TWR entry, 1 fax refused", n)
	}
}

func FuzzRead(f *testing.F) {
	for _, c := range readCases {
		f.Add(c.text)
	}
	f.Fuzz(func(t *testing.T, text string) {
		for _, p := range []*Plan{France, UK, NANP, Polynesia, Slovakia} {
			for _, e := range Read(text, ATS, p, nil) {
				if e.Dial == "" || e.Dial[0] != '+' || len(e.Dial) > maxE164+1 {
					t.Errorf("Read(%q) gave dial %q", text, e.Dial)
				}
			}
			ReadField(text, AD, p, nil)
		}
	})
}

func TestAtStation(t *testing.T) {
	for _, c := range []struct {
		units []string
		label string
		want  string
	}{
		{[]string{AFIS, AA}, "", AFIS},
		{[]string{FIS}, "OPS (Turm)", FIS},
		{[]string{AFIS}, "Tower when manned", AFIS},
		{[]string{AA}, "", AA},
		{[]string{TWR, AFIS}, "", TWR},
		{nil, "", TWR},
		// Miquelon's AFIS gives Saint-Pierre's tower for news of its opening.
		{[]string{AFIS}, `Renseignements sur ouverture : TWR ST PIERRE\\Information during opening : TWR ST PIERRE`, TWR},
	} {
		es := AtStation([]Entry{{Unit: TWR, Number: "x", Dial: "+33", Label: c.label}}, c.units)
		if es[0].Unit != c.want {
			t.Errorf("AtStation(%q at %v) = %s, want %s", c.label, c.units, es[0].Unit, c.want)
		}
	}
}

func FuzzParse(f *testing.F) {
	for _, s := range []string{"01252-526017", "+995322744477(701)", "+40-(268)-410.777 (int 212)", " ", ""} {
		f.Add(s)
	}
	f.Fuzz(func(t *testing.T, s string) {
		for _, p := range []*Plan{France, UK, NANP, Georgia, Romania} {
			if e, ok := Parse(s, "", AD, p, nil); ok && (e.Dial == "" || e.Dial[0] != '+' || len(e.Dial) > maxE164+1) {
				t.Errorf("Parse(%q) gave dial %q", s, e.Dial)
			}
			p.Dial(s)
		}
	})
}

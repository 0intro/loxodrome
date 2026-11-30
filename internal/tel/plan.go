// plan.go is the numbering plans: how a country's numbers are written and
// how each dials from abroad, as an E.164 string (ITU-T E.164).

package tel

import (
	"strconv"
	"strings"
)

// A Plan is as much of a country's numbering plan as a printed number needs
// to be dialled from abroad.
type Plan struct {
	Code  string // country code, "33"
	Trunk string // prefix a national number opens on, "0", "" where none
	Min   int    // shortest national significant number, in digits
	Max   int    // longest
	// french marks a segment of the French plan, whose overseas ranges
	// dial under their own codes (frenchCode).
	french bool
}

// The plans of the publications the datasets read. A national significant
// number is the number less its trunk prefix.
var (
	France       = &Plan{Code: "33", Trunk: "0", Min: 9, Max: 9, french: true}
	Polynesia    = &Plan{Code: "689", Min: 8, Max: 8}
	NewCaledonia = &Plan{Code: "687", Min: 6, Max: 6}
	Wallis       = &Plan{Code: "681", Min: 6, Max: 6}
	UK           = &Plan{Code: "44", Trunk: "0", Min: 9, Max: 10}
	NANP         = &Plan{Code: "1", Trunk: "1", Min: 10, Max: 10}
	Germany      = &Plan{Code: "49", Trunk: "0", Min: 5, Max: 13}
	Belgium      = &Plan{Code: "32", Trunk: "0", Min: 8, Max: 9}
	Luxembourg   = &Plan{Code: "352", Min: 4, Max: 11}
	Georgia      = &Plan{Code: "995", Trunk: "0", Min: 9, Max: 9}
	Romania      = &Plan{Code: "40", Trunk: "0", Min: 9, Max: 9}
	Slovakia     = &Plan{Code: "421", Trunk: "0", Min: 9, Max: 9}
	Ireland      = &Plan{Code: "353", Trunk: "0", Min: 7, Max: 9}
	Serbia       = &Plan{Code: "381", Trunk: "0", Min: 6, Max: 12}
	Kosovo       = &Plan{Code: "383", Trunk: "0", Min: 8, Max: 8}
	Montenegro   = &Plan{Code: "382", Trunk: "0", Min: 8, Max: 9}
	Finland      = &Plan{Code: "358", Trunk: "0", Min: 5, Max: 12}
	Iceland      = &Plan{Code: "354", Min: 7, Max: 7}
	Switzerland  = &Plan{Code: "41", Trunk: "0", Min: 9, Max: 9}
	Italy        = &Plan{Code: "39", Min: 6, Max: 11}
	Austria      = &Plan{Code: "43", Trunk: "0", Min: 4, Max: 13}
	Spain        = &Plan{Code: "34", Min: 9, Max: 9}
	Netherlands  = &Plan{Code: "31", Trunk: "0", Min: 9, Max: 9}
)

// The French plan's segments besides metropolitan France (ARCEP, plan
// national de numérotation, version of 1 January 2026, section 2.1), each
// a plan of its own for a number printed under its code.
var (
	frenchAntilles = &Plan{Code: "590", Trunk: "0", Min: 9, Max: 9, french: true}
	frenchGuiana   = &Plan{Code: "594", Trunk: "0", Min: 9, Max: 9, french: true}
	martinique     = &Plan{Code: "596", Trunk: "0", Min: 9, Max: 9, french: true}
	reunion        = &Plan{Code: "262", Trunk: "0", Min: 9, Max: 9, french: true}
	saintPierre    = &Plan{Code: "508", Trunk: "0", Min: 6, Max: 9, french: true}
)

// plans maps a country code to its plan, for a number printed in its
// international form. E.164 codes are a prefix code, so the first code a
// number opens on is its code.
var plans = func() map[string]*Plan {
	m := map[string]*Plan{}
	for _, p := range []*Plan{
		France, Polynesia, NewCaledonia, Wallis, UK, NANP, Germany, Belgium,
		Luxembourg, Georgia, Romania, Slovakia, Ireland, Serbia, Kosovo,
		Montenegro, Finland, Iceland, Switzerland, Italy, Austria, Spain,
		Netherlands,
		frenchAntilles, frenchGuiana, martinique, reunion, saintPierre,
	} {
		m[p.Code] = p
	}
	return m
}()

// The overseas national prefixes of the French plan, trunk 0 included, by
// the country code they dial under, a range written "first-last" (section
// 2.3: the mobile, polyvalent, verified polyvalent, technical platform and
// general interest numbers). The empty code is the plan's reserve. Every
// other national number is metropolitan France's. The same table is
// src/lib/format/phone.ts's, and tests/fixtures/tel-fr.json holds both.
var frenchRanges = []struct{ code, prefixes string }{
	{"590", "0590 0591 0690 0691 05987 09395 09475 09760 09761 09768 059850-059854 094700-094701"},
	{"594", "0594 0694 05988 09396 09476 09764 09765 059855-059859 094702-094703"},
	{"596", "0596 0597 0696 0697 05989 09397 09477 09766 09767 059860-059864 094704-094705"},
	{"262", "0262 0263 0269 0692 0693 02687-02689 06390-06398 063990-063997 063999 " +
		"09398 09399 09478 09479 09762 09763 09769 09900 094706-094709"},
	{"508", "0508 070840-070845 070850-070855"},
	{"", "079 0264 0592 0593 0595 0599 02680-02686 05980-05984 059865-059869"},
}

var frenchPrefix = func() map[string]string {
	m := map[string]string{}
	for _, r := range frenchRanges {
		for _, p := range strings.Fields(r.prefixes) {
			first, last, ok := strings.Cut(p, "-")
			if !ok {
				last = first
			}
			lo, err1 := strconv.Atoi(first)
			hi, err2 := strconv.Atoi(last)
			if err1 != nil || err2 != nil || len(first) != len(last) {
				panic("tel: bad French range " + p)
			}
			for n := lo; n <= hi; n++ {
				m[pad(n, len(first))] = r.code
			}
		}
	}
	return m
}()

func pad(n, width int) string {
	s := strconv.Itoa(n)
	return strings.Repeat("0", width-len(s)) + s
}

// spmPolyvalent opens Saint-Pierre-et-Miquelon's polyvalent numbers, which
// dial from abroad as +508 and their last six digits (section 2.3.2 b).
const spmPolyvalent = "0508"

// frenchDial returns the E.164 form of a French national number, its trunk
// 0 and nine digits, the four digits after the 0 naming its territory
// (section 2.3.2 b).
func frenchDial(national string) (string, bool) {
	if len(national) != 10 || national[0] != '0' {
		return "", false
	}
	code := "33"
	for n := 6; n >= 3; n-- {
		if c, ok := frenchPrefix[national[:n]]; ok {
			code = c
			break
		}
	}
	switch {
	case code == "":
		return "", false
	case code == "508" && strings.HasPrefix(national, spmPolyvalent):
		return "+508" + national[4:], true
	}
	return "+" + code + national[1:], true
}

// national returns the E.164 form of digits written as a national number
// of the plan, its trunk prefix included where the plan has one.
func (p *Plan) national(digits string) (string, bool) {
	if p.french {
		return frenchDial(digits)
	}
	nsn := digits
	switch {
	case p.Trunk == "0":
		var ok bool
		if nsn, ok = strings.CutPrefix(digits, "0"); !ok {
			return "", false
		}
	case p.Trunk != "" && len(digits) > p.Max:
		// "1-617-455-3003": the NANP's trunk 1, printed or left out.
		nsn = strings.TrimPrefix(digits, p.Trunk)
	}
	if len(nsn) < p.Min || len(nsn) > p.Max || p == NANP && !nanpNumber(nsn) {
		return "", false
	}
	return "+" + p.Code + nsn, true
}

// nanpNumber reports whether ten figures are a NANP number: its area code
// and its exchange each open on 2 to 9, so that "118.30 120.25", two
// frequencies, is no number.
func nanpNumber(nsn string) bool {
	return len(nsn) == 10 && nsn[0] >= '2' && nsn[3] >= '2'
}

// international returns the E.164 form of digits written after an
// international prefix, the country code first.
func international(digits string) (string, bool) {
	if digits == "" || digits[0] == '0' {
		// No country code opens on 0: "00 00 00 00 00" is no number.
		return "", false
	}
	for n := 1; n <= 3 && n < len(digits); n++ {
		p, ok := plans[digits[:n]]
		if !ok {
			continue
		}
		nsn := digits[n:]
		if p.Trunk == "0" && strings.HasPrefix(nsn, "0") {
			// "+33 06 14 96 68 87": a trunk 0 kept after the code.
			nsn = nsn[1:]
		}
		if p.french {
			if p.Code == "508" && len(nsn) == 6 {
				return "+508" + nsn, true
			}
			return frenchDial("0" + nsn)
		}
		if len(nsn) < p.Min || len(nsn) > p.Max || p == NANP && !nanpNumber(nsn) {
			return "", false
		}
		return "+" + p.Code + nsn, true
	}
	if len(digits) < minE164 || len(digits) > maxE164 {
		return "", false
	}
	return "+" + digits, true
}

// The lengths of an international number of a plan this package does not
// hold, country code included (ITU-T E.164 allows 15).
const (
	minE164 = 8
	maxE164 = 15
)

// Dial returns the E.164 form of a number printed alone, in the plan's
// national form or in an international one: "01 39 56 34 75",
// "+33 (0)1 39 56 34 75", "00 41 (0)61 325 31 11", "(689) 40 86 13 00".
func (p *Plan) Dial(printed string) (string, bool) {
	s := strings.TrimSpace(printed)
	n, ok := scan(s, 0, p)
	if !ok || n.end != len(s) {
		return "", false
	}
	return n.dial, true
}

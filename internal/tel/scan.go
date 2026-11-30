// scan.go finds a telephone number where a text prints one: the digit
// groups the number is written in, the country code before them, a "(0)"
// trunk, and after them an extension or the tails of a compound number
// ("03 21 06 62 86/71" prints two numbers).

package tel

import (
	"regexp"
	"strconv"
	"strings"
)

// A number is one telephone number a text prints.
type number struct {
	start, end int    // the printed number, its extension included
	printed    string // as printed, or for a tail as it reads expanded
	dial       string // E.164
	intl       bool   // printed in an international form
	marked     bool   // printed with a "+" or a "(0)", a telephone's marks
	tail       bool   // a compound number's tail ("/71")
}

// A group is a run of digits, with the separator printed before it.
type group struct {
	digits     string
	start, end int
	sep        string
}

func isDigit(c byte) bool { return '0' <= c && c <= '9' }

// maxSep is the most separator characters between two digit groups of one
// number: "974- 8016" has two, " - " three, which divides two numbers.
const maxSep = 2

// maxTail is the most digits a compound number's tail replaces: Oradea's
// "+40-(0)259-416082 / 413952" replaces a group of six.
const maxTail = 6

// minIntl is the fewest digits an international number is read with,
// country code included: Saint-Pierre-et-Miquelon's "+508 41 18 22" has
// nine, New Caledonia's "+687 35 24 24" nine.
const minIntl = 7

// maxFigures is the most digits read for one number: E.164's fifteen, a
// trunk prefix and a little more, past which a run of figures is no
// number.
const maxFigures = maxE164 + 3

// bareCode reports whether a code printed in parentheses with no plus sign
// ("(689) 40 86 13 00") is a country code where plan p is read: its own,
// or within the French plan's segments and the Pacific collectivities, the
// publications of one State.
func bareCode(code string, p *Plan) bool {
	if code == p.Code {
		return true
	}
	q, ok := plans[code]
	return ok && frenchFamily(q) && frenchFamily(p)
}

func frenchFamily(p *Plan) bool {
	return p.french || p == Polynesia || p == NewCaledonia || p == Wallis
}

// trunkParen reports the end of a "(0)" at s[i], the trunk prefix a number
// prints for callers at home and drops for callers abroad.
func trunkParen(s string, i int) (int, bool) {
	j := i
	if j >= len(s) || s[j] != '(' {
		return 0, false
	}
	j++
	for j < len(s) && s[j] == ' ' {
		j++
	}
	if j >= len(s) || s[j] != '0' {
		return 0, false
	}
	j++
	for j < len(s) && s[j] == ' ' {
		j++
	}
	if j >= len(s) || s[j] != ')' {
		return 0, false
	}
	return j + 1, true
}

func skipSpaces(s string, i int) int {
	for i < len(s) && s[i] == ' ' {
		i++
	}
	return i
}

// scan reads the number printed at s[i], if one is: the longest run of
// digit groups that the plan, or the country code before them, reads as a
// number, the tails and the extension after it included.
func scan(s string, i int, p *Plan) (number, bool) {
	if i >= len(s) {
		return number{}, false
	}
	j := i
	code := ""
	intl := false
	paren := false
	switch {
	case s[j] == '+':
		intl = true
		j = skipSpaces(s, j+1)
	case strings.HasPrefix(s[j:], "00") && j+2 < len(s) && (isDigit(s[j+2]) || s[j+2] == ' '):
		intl = true
		j = skipSpaces(s, j+2)
	case s[j] == '(':
		k := skipSpaces(s, j+1)
		if k < len(s) && s[k] == '+' {
			intl, paren = true, true
			j = skipSpaces(s, k+1)
			break
		}
		e := k
		for e < len(s) && isDigit(s[e]) {
			e++
		}
		if e-k == 3 && e < len(s) && s[e] == ')' {
			c := s[k:e]
			switch {
			case bareCode(c, p):
				intl = true
				code = c
				j = skipSpaces(s, e+1)
			case p == NANP:
				// "(650) 329-2444": an area code in parentheses.
			default:
				return number{}, false
			}
		} else if _, ok := trunkParen(s, j); !ok {
			return number{}, false
		}
	case !isDigit(s[j]):
		return number{}, false
	}

	lo, hi := minIntl, maxFigures
	if !intl {
		lo, hi = len(p.Trunk)+p.Min, len(p.Trunk)+p.Max
		if p.Trunk == "1" {
			lo = p.Min
		}
	}
	var groups []group
	sep := ""
	figures := len(code)
	for j < len(s) && figures <= maxFigures {
		if e, d, ok := areaParen(s, j); ok && intl && len(groups) > 0 {
			// "+40-(268)-410.777": an area code in parentheses after the
			// country code.
			groups = append(groups, group{digits: d, start: j, end: e, sep: sep})
			figures += len(d)
			j = e
			if k := sepEnd(s, j, figures < lo); k > j && k < len(s) && isDigit(s[k]) {
				sep = s[j:k]
				j = k
				continue
			}
			break
		}
		if k, ok := trunkParen(s, j); ok {
			if !intl && len(groups) == 0 {
				groups = append(groups, group{digits: "0", start: j, end: k})
			}
			figures++
			j = skipSpaces(s, k)
			continue
		}
		if p == NANP && len(groups) == 0 && s[j] == '(' {
			j++
		}
		k := j
		for k < len(s) && isDigit(s[k]) {
			k++
		}
		if k == j {
			break
		}
		groups = append(groups, group{digits: s[j:k], start: j, end: k, sep: sep})
		figures += k - j
		j = k
		if j < len(s) && s[j] == ')' && (paren || p == NANP) && len(groups) == 1 {
			// "(+33)4 95 23 59 60", "(650)329-2444": the code's
			// parenthesis closes, the number goes on.
			paren = false
			j = skipSpaces(s, j+1)
			sep = " "
			continue
		}
		k = sepEnd(s, j, figures < lo)
		next := s[j:k]
		if k >= len(s) || next == "" && s[k] != '(' {
			break
		}
		if strings.Contains(next, "/") && strings.Contains(next, " ") {
			// " /" or "/ ": a list, or a compound number's tail.
			break
		}
		if strings.Contains(next, ".") && strings.Contains(next, "-") {
			// "01.04.-31.10.": dates, a day and a month each.
			break
		}
		if !isDigit(s[k]) {
			_, ok := trunkParen(s, k)
			if _, _, area := areaParen(s, k); !ok && !(area && intl) {
				break
			}
		}
		sep = next
		j = k
	}
	if len(groups) == 0 {
		return number{}, false
	}
	if intl && code == "" && len(groups[0].digits) < codeLen(groups) {
		// A country code is printed whole before its first separator:
		// "+35 (0) 65 44 71 11" is a misprint, no Maltese +356 number.
		return number{}, false
	}

	if isFrequency(groups) {
		// "118.100", a radio's channel: no plan's number reads so.
		return number{}, false
	}

	// The longest run of groups that reads as a number.
	total := make([]int, len(groups)+1)
	total[0] = len(code)
	for k, g := range groups {
		total[k+1] = total[k] + len(g.digits)
	}
	hours := !intl && hoursAt(groups)
	m := len(groups)
	var dial string
	for ; m > 0; m-- {
		if total[m] < lo || total[m] > hi || hours {
			continue
		}
		digits := code
		for _, g := range groups[:m] {
			digits += g.digits
		}
		ok := false
		if intl {
			dial, ok = international(digits)
		} else {
			dial, ok = p.national(digits)
		}
		if ok {
			break
		}
	}
	if m == 0 {
		return number{}, false
	}
	if m < len(groups) && groups[m].sep == " " && len(groups[m].digits) >= 3 && variable(intl, groups, p) && !hoursAt(groups[m:]) {
		// The run goes on past the number its plan reads, over a space
		// alone, a number printed longer than its country's: Varkaus's
		// old and new figures, "+358 400 451 458 703 183 020", are no
		// number its first five groups make.
		return number{}, false
	}
	n := number{start: i, end: groups[m-1].end, dial: dial, intl: intl}
	n.marked = intl || groups[0].digits == "0" && s[groups[0].start] == '('
	n.printed = s[n.start:n.end]
	return n, true
}

// twoDigitCodes are the country codes of two digits (ITU-T E.164). The
// codes are a prefix code: 1 and 7 are the codes of one digit, and every
// code opening on two digits other than these has three.
var twoDigitCodes = map[string]bool{
	"20": true, "27": true, "30": true, "31": true, "32": true, "33": true,
	"34": true, "36": true, "39": true, "40": true, "41": true, "43": true,
	"44": true, "45": true, "46": true, "47": true, "48": true, "49": true,
	"51": true, "52": true, "53": true, "54": true, "55": true, "56": true,
	"57": true, "58": true, "60": true, "61": true, "62": true, "63": true,
	"64": true, "65": true, "66": true, "81": true, "82": true, "84": true,
	"86": true, "90": true, "91": true, "92": true, "93": true, "94": true,
	"95": true, "98": true,
}

// codeLen returns the length of the country code an international number's
// groups open on.
func codeLen(groups []group) int {
	var d string
	for _, g := range groups {
		if d += g.digits; len(d) >= 2 {
			break
		}
	}
	switch {
	case d[0] == '1' || d[0] == '7':
		return 1
	case len(d) >= 2 && twoDigitCodes[d[:2]]:
		return 2
	}
	return 3
}

// variable reports whether the plan a run is read in gives its numbers
// more than one length: the plan of an international number's code, else
// the text's plan.
func variable(intl bool, groups []group, p *Plan) bool {
	if intl {
		var d string
		for _, g := range groups {
			d += g.digits
		}
		for n := 1; n <= 3 && n < len(d); n++ {
			if q, ok := plans[d[:n]]; ok {
				return q.Min < q.Max
			}
		}
		return true
	}
	return p.Min < p.Max
}

// hoursAt reports whether groups open on hours, "0800-1100": two times of
// day joined by a hyphen are a time range, never one number. Munich's
// "+49 89 3068-2221" is a number, 30:68 no time, and so is a direct dial
// opening on no time ("07541 1234-2100").
func hoursAt(groups []group) bool {
	return len(groups) > 1 && isTime(groups[0].digits) && isTime(groups[1].digits) && strings.TrimSpace(groups[1].sep) == "-"
}

// isFrequency reports whether groups print a radio channel in MHz,
// "118.100": three figures from 108 to 137 and a dot.
func isFrequency(groups []group) bool {
	if len(groups) != 2 || len(groups[0].digits) != 3 || groups[1].sep != "." || len(groups[1].digits) > 3 {
		return false
	}
	mhz, _ := strconv.Atoi(groups[0].digits)
	return 108 <= mhz && mhz <= 137
}

// sepEnd returns where the separator at s[j] between two digit groups
// ends, "" being none: at most maxSep marks, and one more inside a number
// read short of its plan's least figures, ROMATSA spacing its hyphens
// ("+40 - (0)241 - 255177").
func sepEnd(s string, j int, short bool) int {
	limit := maxSep
	if short {
		limit++
	}
	k := j
	for k < len(s) && k-j < limit && strings.IndexByte(" .-/", s[k]) >= 0 {
		k++
	}
	if k-j > maxSep && s[j:k] != " - " {
		// Only the spaced hyphen takes the extra mark.
		k = j + maxSep
	}
	return k
}

// areaParen returns the end and the figures of an area code printed in
// parentheses at s[i], "(268)": two to four figures, the "(0)" trunk
// excepted.
func areaParen(s string, i int) (int, string, bool) {
	if i >= len(s) || s[i] != '(' {
		return 0, "", false
	}
	e := i + 1
	for e < len(s) && isDigit(s[e]) {
		e++
	}
	if d := e - i - 1; d < 2 || d > 4 || e >= len(s) || s[e] != ')' {
		return 0, "", false
	}
	return e + 1, s[i+1 : e], true
}

// isTime reports whether four figures are a time of day, 0000 to 2400.
func isTime(d string) bool {
	if len(d) != 4 {
		return false
	}
	h := int(d[0]-'0')*10 + int(d[1]-'0')
	m := int(d[2]-'0')*10 + int(d[3]-'0')
	return (h < 24 && m < 60) || d == "2400"
}

// tails reads the tails a compound number prints after n, "/71", " / 91 /
// 92" or "/ 78 31", each the number with its last figures replaced, and
// returns where they end.
func tails(s string, n number) ([]number, int) {
	var out []number
	j := n.end
	for {
		k := skipSpaces(s, j)
		if k >= len(s) || s[k] != '/' {
			break
		}
		k = skipSpaces(s, k+1)
		// A tail's groups join over one space: "/ 78 31".
		e := k
		var figures []byte
		for e < len(s) && (isDigit(s[e]) || (s[e] == ' ' && e > k && e+1 < len(s) && isDigit(s[e+1]))) {
			if isDigit(s[e]) {
				figures = append(figures, s[e])
			}
			e++
		}
		if len(figures) == 0 || len(figures) > maxTail || continues(s, e) || !aligned(n.printed, len(figures)) {
			break
		}
		t := n
		t.tail = true
		t.printed = replaceLast(n.printed, string(figures))
		t.dial = replaceLast(n.dial, string(figures))
		t.start, t.end = k, e
		out = append(out, t)
		j = e
	}
	return out, j
}

// aligned reports whether a tail of k figures replaces whole groups of a
// printed number, its last or its last few: "86/71" the last pair,
// "26 41 / 78 31" the last two, "416082 / 413952" the last six.
func aligned(printed string, k int) bool {
	n := 0
	for i := len(printed) - 1; i >= 0; {
		if !isDigit(printed[i]) {
			i--
			continue
		}
		j := i
		for j >= 0 && isDigit(printed[j]) {
			j--
		}
		if n += i - j; n == k {
			return true
		}
		if n > k {
			return false
		}
		i = j
	}
	return false
}

// continues reports whether more digit groups follow s[i], as when a list
// goes on with a whole number: "/ 06 31 95 92 06".
func continues(s string, i int) bool {
	k := i
	for k < len(s) && k-i < maxSep && strings.IndexByte(" .-", s[k]) >= 0 {
		k++
	}
	return k < len(s) && isDigit(s[k])
}

// replaceLast returns s with its last figures replaced by tail, digit for
// digit, the separators kept.
func replaceLast(s, tail string) string {
	b := []byte(s)
	t := len(tail) - 1
	for i := len(b) - 1; i >= 0 && t >= 0; i-- {
		if isDigit(b[i]) {
			b[i] = tail[t]
			t--
		}
	}
	return string(b)
}

// extension returns where the extension printed after a number ends:
// "Ext 223", "EXTN 1", "poste 24813", "poste/extension 24716", "(701)",
// "(int 212)". It returns i where none is.
func extension(s string, i int) int {
	if m := extWordRe.FindStringSubmatchIndex(s[i:]); m != nil {
		return i + m[1]
	}
	if m := extParenRe.FindStringSubmatchIndex(s[i:]); m != nil {
		return i + m[1]
	}
	return i
}

// extWordRe is an extension printed after its word, extParenRe one in
// parentheses just after the number, Georgia's "+995322744477(701)".
var (
	extWordRe  = regexp.MustCompile(`(?i)^\s*(?:poste\s*/\s*extension|extension|extn|ext\.?|poste|int\.?)\s*:?\s*\d{1,6}`)
	extParenRe = regexp.MustCompile(`(?i)^ ?\(\s*(?:(?:ext\.?|int\.?|poste)\s*)?\d{1,6}\s*\)`)
)

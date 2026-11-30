// label.go reads the words printed around a number: the unit they name,
// the label they give it, and the numbers they refuse (a fax).
//
// The words run over a FOLDED copy (accents stripped, upper cased), so one
// set of patterns reads the French and the English halves alike, and the
// label kept is the verbatim text.

package tel

import (
	"regexp"
	"strings"
	"unicode"
)

// fold strips the accents French uses and upper-cases, byte for byte where
// the text is ASCII.
func fold(s string) string {
	var b strings.Builder
	b.Grow(len(s))
	for _, r := range s {
		switch r {
		case 'à', 'á', 'â', 'ä', 'À', 'Á', 'Â', 'Ä':
			r = 'A'
		case 'ç', 'Ç':
			r = 'C'
		case 'è', 'é', 'ê', 'ë', 'È', 'É', 'Ê', 'Ë':
			r = 'E'
		case 'ì', 'í', 'î', 'ï', 'Ì', 'Í', 'Î', 'Ï':
			r = 'I'
		case 'ò', 'ó', 'ô', 'ö', 'Ò', 'Ó', 'Ô', 'Ö':
			r = 'O'
		case 'ù', 'ú', 'û', 'ü', 'Ù', 'Ú', 'Û', 'Ü':
			r = 'U'
		case '’', '‘', 'ʼ':
			r = '\''
		case ' ', ' ', '\t':
			r = ' '
		}
		b.WriteRune(r)
	}
	return strings.ToUpper(b.String())
}

// unitWords name the unit a number reaches, as the AIPs print it, the
// first that matches deciding: a named ATS unit before the words that make
// a number the operator's ("Ops/ATC", "OPS (TWR)", "Ext 2 for ATSU/PPR").
var unitWords = []struct {
	unit string
	re   *regexp.Regexp
}{
	{ATIS, regexp.MustCompile(`\bATIS\b`)},
	{AFIS, regexp.MustCompile(`\b(?:AFIS|FISO)\b`)},
	{TWR, regexp.MustCompile(`\b(?:TWR|TOUR|TOWER|TURM|ATCT|VISUAL CONTROL ROOM|VCR|RADIO ROOM|[A-Z]{4}ZTZ[A-Z])\b`)},
	{APP, regexp.MustCompile(`\b(?:APP|APPROACH|APPROCHE|APCH|RADAR|TRACON|RAPCON|CERAP)\b`)},
	{ACS, regexp.MustCompile(`\b(?:ARTCC|AREA CONTROL CENT(?:RE|ER))\b|\b[A-Z][A-Z'-]+ ACC\b`)},
	{FIS, regexp.MustCompile(`\b(?:FIS|FSS|SIV)\b`)},
	{AA, regexp.MustCompile(`\b(?:A/G|A/A|AIR/GROUND|AIR-GROUND|AIR GROUND)\b`)},
	{MET, regexp.MustCompile(`\b(?:MET|METEO|METAR|METEOROLOG\w*|FORECASTER|PREVI|STAP|AWOS|ASOS|(?:AUTOMATED|AUTOMATIC) WEATHER STATION)\b`)},
	{ATS, regexp.MustCompile(`\b(?:ATC|ATSU|ATS|CLA|ESCA|SNA|SERVICE DE CONTROLE|SERVICES? DE LA CIRCULATION AERIENNE|AIR TRAFFIC (?:SERVICES?|CONTROL)|ONA|CHEF CA|CHEF C\. ?A\.|ATC MANAGER|WATCH MANAGER)\b`)},
	{AD, regexp.MustCompile(`\(AD\)|\b(?:AD|EXPLOITANT|EXPLOITATION|GESTIONNAIRE|PPR|HANDLING|OPERATIONS?|OPS|ADMIN|ADMINISTRATION|STANDARD|SWITCHBOARD|DIRECTION|ACCUEIL|INSPECTION)\b`)},
}

// hoursRe is words naming the hours a number is kept, printed after it.
var hoursRe = regexp.MustCompile(`\b(?:HOR|HORAIRES|SKED|H24|HJ|HX|HO|BUREAU|OFFICE HOURS|HEURES OUVRABLES)\b`)

// hoursWords are the words naming a unit's hours rather than the unit:
// "hors HOR TWR", "outside ATS SKED", Le Luc's "DV Hors ATS", the flight
// director's line outside ATS hours.
var hoursWords = regexp.MustCompile(`\bHOR(?:AIRES?)? (?:TWR|ATS|ATC|AFIS)\b|\b(?:TWR|ATS|ATC|AFIS) SKED\b|\b(?:HORS|OUTSIDE) (?:TWR|ATS|ATC|AFIS)\b`)

// addressWords are an e-mail or a web address, whose words name nothing
// ("tour@aeroport81.fr"), with the parenthesis it opens on itself
// ("www.ilmailusaa.fi (self-briefing)").
var addressWords = regexp.MustCompile(`(?i)(?:\S+@\S+|\bhttps?://\S+|\bwww\.\S+)(?:\s*\([^()]*\))?`)

// unitOf returns the unit words name, "" where they name none.
func unitOf(words string) string {
	f := addressWords.ReplaceAllString(fold(words), " ")
	f = hoursWords.ReplaceAllString(f, " ")
	for _, w := range unitWords {
		if w.re.MatchString(f) {
			return w.unit
		}
	}
	return ""
}

// headingRe is a line that opens a unit's section, the AD 2.3 ATS row's
// "TWR : 0600-2100.", "AFIS :#", "HOR ATC :", "AFIS HOR NOTAM".
var headingRe = regexp.MustCompile(`^[-\s]*(?:HOR(?:AIRES?)?\s+)?(TWR|AFIS|ATC|ATS|A/A|APP)\s*(?:[:.]|$|\s+HOR\b)`)

// heading returns the unit a line opens a section for, "" where it opens
// none.
func heading(line string) string {
	m := headingRe.FindStringSubmatch(fold(line))
	if m == nil {
		return ""
	}
	switch m[1] {
	case "ATC", "ATS":
		return ATS
	}
	return m[1]
}

// faxRe is the word that makes a number a fax's, telRe the one that makes
// it a telephone's as well ("TEL/FAX").
var (
	faxRe = regexp.MustCompile(`\b(?:FAX|TELEFAX|TELECOPIE(?:UR)?)\b`)
	telRe = regexp.MustCompile(`\b(?:TEL|TELEPHONE|PHONE)\b`)
)

// milTelRe is the words a military network's number is printed after,
// beside the civil one: "04 98 11 74 55 - TEL MIL : 864 834 7455 (TWR)".
var milTelRe = regexp.MustCompile(`\b(?:TEL\s+)?MIL\b`)

// isFax reports whether the words just before a number make it a fax.
func isFax(before string) bool {
	f := fold(lastClause(before))
	return faxRe.MatchString(f) && !telRe.MatchString(f)
}

// phoneRe is a word after which a sentence prints a number: "TEL :",
// "PPR ... au", "available on", "CTC ... AT". It reads the verbatim text,
// its accents as printed.
var phoneRe = regexp.MustCompile(`(?i)\b(?:t[eé]l[eé]?(?:phone)?s?|phone|gsm|portable|mobile|au|aupr[eè]s|at|on|num[eé]ro|numbers?|call|appeler|contacter|joindre|ctc)\b|n°`)

// announceRe is a line ending on such a word, and wrapRe a line opening on
// a number: "… PPR 48 HR pour EVASAN et vols commerciaux au#03 52 44 04 17"
// is one sentence a layout wrapped.
var (
	announceRe = regexp.MustCompile(`(?:` + phoneRe.String() + `)\s*:?\s*$`)
	wrapRe     = regexp.MustCompile(`^\s*[+(0-9]`)
)

// listRe is the words a list of numbers is joined by, the list's numbers
// reaching the unit the words before its first one name ("TEL AFIS :
// 47 84 30, 95 42 78"), and orRe the ones after which a number also takes
// the label printed after the next ("x or y (AFIS)", "x / y (hors HOR)").
var (
	listRe = regexp.MustCompile(`^\s*(?:,|/|-|OU/OR|OU|OR|ET|AND|UND)\s*$`)
	orRe   = regexp.MustCompile(`^\s*(?:/|OU/OR|OU|OR)\s*$`)
)

// noiseWords say only that a number follows: "TEL :", "au", "on".
var noiseWords = map[string]bool{
	"TEL": true, "TEL.": true, "TELS": true, "TELEPHONE": true, "TELEPHONES": true,
	"PHONE": true, "GSM": true, "N°": true, "AU": true, "AT": true, "ON": true,
	"OU": true, "OR": true, "OU/OR": true, "ET": true, "AND": true, "UND": true,
	"TEL/PHONE": true, "TEL/FAX": true, "TEL./FAX": true,
	"DISPONIBLE": true, "AVAILABLE": true, "SIMI": true,
}

// extRe is the extension a printed number ends on: "(701)", "Ext 223",
// "poste 24813".
var extRe = regexp.MustCompile(`(?i)(?:\(\s*(?:(?:ext\.?|int\.?|poste)\s*)?(\d{1,6})\s*\)|\b(?:poste\s*/\s*extension|extension|extn|ext\.?|poste|int\.?)\s*:?\s*(\d{1,6}))\s*$`)

// telSuffix is a telephone word glued to a label's last word, "ATIS/V-TEL",
// "ARR.TEL".
var telSuffix = regexp.MustCompile(`(?i)[-/.]t[eé]l\.?$`)

// Labels run over at most maxLabelWords words, a sentence being longer,
// and over maxParenWords inside parentheses, which the AIP prints as a
// label: "(Numéro accessible à ces horaires : LUN-VEN sauf JF, 0800-1100)".
const (
	maxLabelWords = 6
	maxParenWords = 15
)

func isWordRune(r rune) bool { return unicode.IsLetter(r) || unicode.IsDigit(r) }

// isNoise reports whether a word says only that a number follows.
func isNoise(w string) bool {
	t := strings.Trim(fold(w), ":.,;-–/()")
	return t == "" || noiseWords[t] || codeRe.MatchString(t)
}

// codeRe is a country code left before a number its print cut from it:
// Romania's "(+4) 0722.361251" for +40, Chièvres' "+35 (0) 65 44 71 11".
var codeRe = regexp.MustCompile(`^\+\d{1,3}$`)

// clauseSeps are the breaks between a line's clauses.
var clauseSeps = []string{" - ", " – ", ", ", "; ", ". ", "#"}

// altRe joins a clause's alternatives. Where the words after it say only
// that a number follows, the words before it are another way to reach the
// party: "par SITA : UROAPXH ou TEL : 02 35 79 41 03".
var altRe = regexp.MustCompile(`(?i)\s(?:ou|or)\s`)

// opensLower reports whether a line's first letter is lower case, the
// line going on with a sentence a layout wrapped.
func opensLower(line string) bool {
	for _, r := range line {
		if unicode.IsLetter(r) {
			return unicode.IsLower(r)
		}
		if !unicode.IsSpace(r) {
			return false
		}
	}
	return false
}

// lastClause returns the words of before after its last clause break: a
// line's earlier clauses are another number's, or another subject's.
func lastClause(before string) string {
	cut := 0
	for _, sep := range clauseSeps {
		if i := strings.LastIndex(before, sep); i >= 0 && i+len(sep) > cut {
			cut = i + len(sep)
		}
	}
	return before[cut:]
}

// firstClause returns the words of s before its first clause break
// outside parentheses, less a parenthesis it closes and never opened:
// "OPS (H24, Empfang Hotel)" whole, "hors horaires de bureau / outside
// office hours) - FAX" up to its parenthesis.
func firstClause(s string) string {
	s = strings.TrimLeft(s, " ,;-–#")
	depth := 0
	for i := 0; i < len(s); i++ {
		switch s[i] {
		case '(':
			depth++
		case ')':
			if depth == 0 {
				return s[:i]
			}
			depth--
		}
		if depth > 0 {
			continue
		}
		for _, sep := range clauseSeps {
			if strings.HasPrefix(s[i:], sep) {
				return s[:i]
			}
		}
	}
	return s
}

// labelClause returns the clause of before that labels the number after
// it: the last, past an alternative's words ("par SITA : UROAPXH ou TEL :"),
// or where the last says only that a number follows, the one before when
// it names a unit in words alone ("Chef CA / ATC Manager - TEL : 01 30 31
// 13 25"). A clause with figures is another number's or hours, and one
// naming no unit qualifies the line ("En dehors de ces HOR, PPR 48HR …
// au").
func labelClause(before string) string {
	last := lastClause(before)
	if loc := altRe.FindAllStringIndex(last, -1); loc != nil {
		if rest := last[loc[len(loc)-1][1]:]; cleanLabel(rest, maxLabelWords) == "" {
			return rest
		}
	}
	if cleanLabel(last, maxLabelWords) != "" || len(last) == len(before) {
		return last
	}
	prev := lastClause(strings.TrimRight(before[:len(before)-len(last)], " -,;.#"))
	if strings.ContainsAny(prev, "0123456789") || unitOf(prev) == "" {
		return last
	}
	return prev
}

// postalRe is a postal code, telFaxRe the "TEL / FAX" a number serves
// both as.
var (
	postalRe = regexp.MustCompile(`\b\d{5}\b`)
	telFaxRe = regexp.MustCompile(`(?i)\bt[eé]l\.?\s*/\s*fax\b`)
)

// cleanLabel returns the label words give a number, "" for none: the words
// less the ones that say a number follows, nothing for a sentence of more
// than max words or for a postal address ("CS 10012 34137 MAUGUIO Cédex").
func cleanLabel(words string, max int) string {
	if postalRe.MatchString(words) {
		return ""
	}
	words = telFaxRe.ReplaceAllString(words, "TEL/FAX")
	w := strings.Fields(addressWords.ReplaceAllString(words, " "))
	for len(w) > 0 && isNoise(w[0]) {
		w = w[1:]
	}
	for len(w) > 0 && isNoise(w[len(w)-1]) {
		w = w[:len(w)-1]
	}
	if len(w) > 0 {
		w[len(w)-1] = telSuffix.ReplaceAllString(w[len(w)-1], "")
		w[len(w)-1] = strings.TrimRight(w[len(w)-1], ":.,;")
	}
	n := 0
	for _, x := range w {
		if strings.IndexFunc(x, isWordRune) >= 0 {
			n++
		}
	}
	if n == 0 || n > max {
		return ""
	}
	return dropUnmatched(strings.Join(w, " "))
}

// dropUnmatched returns a label less the parentheses it opens or closes
// without their pair, a line's wrap or a clause's cut having taken it:
// "PPR ( AFIS" is "PPR AFIS".
func dropUnmatched(s string) string {
	b := []byte(s)
	var open []int
	drop := map[int]bool{}
	for i, c := range b {
		switch c {
		case '(':
			open = append(open, i)
		case ')':
			if len(open) == 0 {
				drop[i] = true
			} else {
				open = open[:len(open)-1]
			}
		}
	}
	for _, i := range open {
		drop[i] = true
	}
	if len(drop) == 0 {
		return s
	}
	var out []byte
	for i, c := range b {
		if !drop[i] {
			out = append(out, c)
		}
	}
	return strings.Trim(strings.Join(strings.Fields(string(out)), " "), " -–:,;")
}

// partyRe is a line asking for prior permission, or an opening on
// request, from a party it names: "PPR à EGC AERO pendant les heures de
// bureau.", "PPR 5 HR auprès du gestionnaire d'AD.".
var partyRe = regexp.MustCompile(`\b(?:PPR|O/R)\b.*?\b(?:A|AUPRES D(?:E|U|ES)|FROM|TO)\s+(?:L'|LA |LE |LES )?([A-Z][A-Z'/ -]*)`)

// namesParty reports whether a line asks for permission from a party other
// than an ATS unit, whose number the next line prints: the line after
// "PPR à EGC AERO …" is EGC AERO's, the operator's, not the tower's.
func namesParty(line string) bool {
	m := partyRe.FindStringSubmatch(fold(line))
	if m == nil {
		return false
	}
	switch unitOf(m[1]) {
	case "", AD:
		return true
	}
	return false
}

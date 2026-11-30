// Package tel reads the telephone numbers an aeronautical publication
// prints: each number with the unit it reaches, the words printed beside
// it, and its E.164 form, the string a tel: URI dials (RFC 3966).
//
// A number is found by its shape in the numbering plan of the country the
// text is about, or by an international prefix (plan.go, scan.go). Its
// unit comes from the words around it ("TWR TEL : 02 96 76 78 24",
// "+32 (0) 71 20 04 12 (TWR)", label.go), else from the section a heading
// opens ("AFIS :#…#TEL : 02 41 62 12 22"), else from the context the
// caller states: the AD 2.3 ATS row's numbers are the ATS unit's, an AD 2.2
// entry's the aerodrome operator's.
package tel

import (
	"regexp"
	"strings"
)

// The units a number reaches, in the order Units lists them. ATS is an
// air traffic services unit the publication does not name, A/A an
// air/ground station, MET a weather service or an automatic weather
// station, AD the aerodrome operator.
const (
	TWR  = "TWR"
	AFIS = "AFIS"
	ATS  = "ATS"
	AA   = "A/A"
	APP  = "APP"
	ACS  = "ACS"
	FIS  = "FIS"
	ATIS = "ATIS"
	MET  = "MET"
	AD   = "AD"
)

// Units are the units an entry may name, in the order the app lists them.
var Units = []string{TWR, AFIS, ATS, AA, APP, ACS, FIS, ATIS, MET, AD}

// An Entry is one telephone number a publication prints.
type Entry struct {
	Unit   string // one of Units
	Number string // as printed: "01 39 56 34 75", "01452-857700 Ext 223"
	Dial   string // E.164: "+33139563475"
	Label  string // the words printed beside it, "" where it prints none
}

// Fields name an entry's columns, in the order Row writes them.
var Fields = []string{"unit", "number", "dial", "label"}

// Row returns the entry as a dataset writes it.
func (e Entry) Row() []string { return []string{e.Unit, e.Number, e.Dial, e.Label} }

// Counts tally what a build read: the aerodromes with a number, the
// entries by unit, and the numbers refused by reason.
type Counts struct {
	Aerodromes int            `json:"aerodromes"`
	Entries    int            `json:"entries"`
	Units      map[string]int `json:"units"`
	Refused    map[string]int `json:"refused,omitempty"`
}

// Add counts one aerodrome's entries.
func (c *Counts) Add(entries []Entry) {
	if len(entries) == 0 {
		return
	}
	if c.Units == nil {
		c.Units = map[string]int{}
	}
	c.Aerodromes++
	c.Entries += len(entries)
	for _, e := range entries {
		c.Units[e.Unit]++
	}
}

func (c *Counts) refuse(reason string) {
	if c == nil {
		return
	}
	if c.Refused == nil {
		c.Refused = map[string]int{}
	}
	c.Refused[reason]++
}

// halfSep joins the French and the English half of an SIA text.
const halfSep = `\\`

// Read returns the telephone numbers prose prints, in order, each once. A
// national number counts after a telephone word on its line ("TEL", "au",
// "on") or after another number, so that a run of figures in a sentence is
// no number. A number naming no unit reaches the unit of its section, else
// unit.
//
// A text in two halves, French then English, joined by a "\\" as the SIA
// writes them, is read whole: a number printed in both is one entry with
// both labels, "Chef CA\\ATC manager", for formatAipRemark to choose from.
func Read(text, unit string, p *Plan, c *Counts) []Entry {
	return read(text, unit, p, false, c)
}

// ReadField is Read for a field that holds numbers alone, an AD 2.2
// telephone entry, where every number counts.
func ReadField(text, unit string, p *Plan, c *Counts) []Entry {
	return read(text, unit, p, true, c)
}

func read(text, unit string, p *Plan, field bool, c *Counts) []Entry {
	var out []Entry
	refused := map[string]bool{}
	for h, half := range halves(text, p) {
		for _, e := range readHalf(half, unit, p, field, refused) {
			out = merge(out, e, h > 0)
		}
	}
	for range refused {
		c.refuse("fax")
	}
	return out
}

// halves returns a text's French and English halves, or the text whole
// where its "\\" joins two words of one line: a second half reprints the
// first's numbers, and Mont-de-Marsan's "APP : 05.33.94.08.67 - … -
// secours\\emergency : 05.58.46.28.41" prints its approach's backup line
// once.
func halves(text string, p *Plan) []string {
	parts := strings.Split(text, halfSep)
	if len(parts) != 2 {
		return parts
	}
	dials := func(s string) map[string]bool {
		m := map[string]bool{}
		for _, line := range strings.FieldsFunc(s, func(r rune) bool { return r == '#' || r == '\n' || r == '\r' }) {
			for _, n := range lineNumbers(line, p, true) {
				m[n.dial] = true
			}
		}
		return m
	}
	first, second := dials(parts[0]), dials(parts[1])
	if len(first) == 0 || len(second) == 0 {
		return parts
	}
	for d := range second {
		if first[d] {
			return parts
		}
	}
	return []string{parts[0] + "/" + parts[1]}
}

// merge adds e to entries, joining it to the entry of the same number: an
// English half's label goes after the French one's.
func merge(entries []Entry, e Entry, english bool) []Entry {
	for i, x := range entries {
		if Line(x) != Line(e) {
			continue
		}
		switch {
		case x.Label == "":
			entries[i].Label = e.Label
		case e.Label != "" && fold(e.Label) != fold(x.Label) && english:
			entries[i].Label = x.Label + halfSep + e.Label
		}
		return entries
	}
	return append(entries, e)
}

// Line returns the line an entry reaches: its dial, and the extension its
// printed number carries. Two entries are one number when their lines
// are: Georgia's "+995322744477(701)" and "+995322744477(303)" share a
// switchboard and reach two units.
func Line(e Entry) string {
	if m := extRe.FindStringSubmatch(e.Number); m != nil {
		return e.Dial + ";ext=" + m[1] + m[2]
	}
	return e.Dial
}

// A found is a number a line prints, with the words around it.
type found struct {
	number
	before string // the words since the number before it, or the line's start
	paren  string // the parenthesized words just after it, "(TWR)"
	after  string // the words after it, its parentheses past, up to the next number
	fax    bool
	run    int // the index of the first number of its list ("x ou y")
}

func readHalf(text, unit string, p *Plan, field bool, refused map[string]bool) []Entry {
	var out []Entry
	section := unit
	party := false
	lines := strings.FieldsFunc(text, func(r rune) bool { return r == '#' || r == '\n' || r == '\r' })
	prev := ""
	for i := 0; i < len(lines); i++ {
		segs := []string{lines[i]}
		for i+1 < len(lines) && announceRe.MatchString(segs[len(segs)-1]) && wrapRe.MatchString(lines[i+1]) {
			i++
			segs = append(segs, lines[i])
		}
		line := strings.Join(segs, " ")
		// A line opening in lower case goes on with the sentence before
		// it, whose last clause may name the unit ("PPR au plus tard le
		// dernier jour#ouvrable avant 1500 : … TEL : 02 35 79 41 03").
		lead := ""
		if opensLower(line) {
			lead = lastClause(prev)
		}
		prev = line
		h := heading(line)
		if field {
			// A field's lines are entries of their own: Mont-de-Marsan's
			// "APP : …" line names its own numbers, and its next line,
			// "OPC/DV : 05.33.94.05.57", none.
			section = unit
		}
		if h != "" {
			section = h
		}
		def := section
		if party && h == "" && section != AFIS {
			// An AFIS is often the operator's own, whose number follows its
			// PPR line ("AFIS : … PPR auprès de l'exploitant d'AD.#TEL : …").
			def = AD
		}
		nums := lineNumbers(line, p, field)
		for i, n := range nums {
			if n.fax {
				refused[n.dial] = true
				continue
			}
			out = append(out, entryOf(nums, i, def, lead))
		}
		party = namesParty(line) && len(nums) == 0
	}
	return out
}

// lineNumbers returns the numbers a line prints, with their words.
func lineNumbers(line string, p *Plan, field bool) []found {
	var nums []found
	prev := 0
	phone := len(line)
	if loc := phoneRe.FindStringIndex(line); loc != nil {
		phone = loc[0]
	}
	glued := -1 // where a number glued to the one before by "/" or "-" opens
	for i := 0; i < len(line); i++ {
		if i != glued && !canStart(line, i) {
			continue
		}
		n, ok := scan(line, i, p)
		if !ok {
			continue
		}
		before := line[prev:n.start]
		if !n.marked && !field && len(nums) == 0 && phone >= n.start && !unitBefore(before) {
			i = n.end - 1
			continue
		}
		ts, end := tails(line, n)
		if len(ts) == 0 {
			if e := extension(line, n.end); e > n.end {
				n.end = e
				n.printed = line[n.start:e]
				end = e
			}
		}
		f := found{number: n, before: before, fax: isFax(before), run: len(nums)}
		if len(nums) > 0 && listRe.MatchString(fold(before)) {
			f.run = nums[len(nums)-1].run
			// A list goes on with the fax it follows: "FAX : y / z".
			f.fax = f.fax || nums[len(nums)-1].fax
		}
		nums = append(nums, f)
		for _, t := range ts {
			nums = append(nums, found{number: t, fax: f.fax, run: f.run})
		}
		end, nums[len(nums)-1].paren = parenAfter(line, end, p)
		prev = end
		i = end - 1
		glued = gluedAt(line, end)
	}
	for i := range nums {
		stop := len(line)
		if i+1 < len(nums) {
			stop = nums[i+1].start
		}
		from := nums[i].end
		if nums[i].paren != "" {
			from = strings.Index(line[from:], ")") + from + 1
		}
		if from < stop {
			nums[i].after = line[from:stop]
		}
	}
	return nums
}

// gluedAt returns where a number glued to the one ending at s[end] by a
// slash or a hyphen opens, Saint-Pierre's "05 08 41 18 22/05 08 55 18
// 05", -1 where none does. A tail the number replaces its last figures by
// is read before (tails).
func gluedAt(s string, end int) int {
	k := skipSpaces(s, end)
	if k >= len(s) || s[k] != '/' && s[k] != '-' {
		return -1
	}
	if k = skipSpaces(s, k+1); k < len(s) && (isDigit(s[k]) || s[k] == '+') {
		return k
	}
	return -1
}

// unitBefore reports whether the words just before a number name an ATS
// unit, a weather service or an ATIS, which prints it as a telephone
// word would: "Chef CA 05 58 82 86 28".
func unitBefore(before string) bool {
	w := strings.Fields(before)
	if len(w) > 3 {
		w = w[len(w)-3:]
	}
	u := unitOf(strings.Join(w, " "))
	return u != "" && u != AD
}

// canStart reports whether a number may open at s[i]: a digit, a plus or a
// parenthesis at a word's start, never inside another figure ("118.250",
// "0700-1130", "01/04").
func canStart(s string, i int) bool {
	c := s[i]
	if !isDigit(c) && c != '+' && c != '(' {
		return false
	}
	if i == 0 {
		return true
	}
	b := s[i-1]
	return !isDigit(b) && !('A' <= b && b <= 'Z' || 'a' <= b && b <= 'z') && b != '.' && b != '-' && b != '/' && b != '+'
}

// maxParen is the longest parenthesis read as a number's label, in bytes,
// and maxShare the most numbers of a list one shares its label over.
const (
	maxParen = 200
	maxShare = 8
)

// parenAfter returns the words of a parenthesis printed just after a number
// and where it ends, i and "" where none is. A parenthesis printing a
// number is another number's, Guadeloupe's "0590 48 20 03 (06 96 95 63
// 08 hors horaires de bureau / outside office hours)".
func parenAfter(s string, i int, p *Plan) (int, string) {
	k := skipSpaces(s, i)
	if k >= len(s) || s[k] != '(' {
		return i, ""
	}
	// The parenthesis closing the one opened, past those inside it:
	// "(NATS ATC, Mon-Fri 0900-1700 (0800-1600))".
	e, depth := -1, 0
	for j := k; j < min(len(s), k+maxParen) && e < 0; j++ {
		switch s[j] {
		case '(':
			depth++
		case ')':
			if depth--; depth == 0 {
				e = j - k
			}
		}
	}
	if e < 0 {
		return i, ""
	}
	inner := strings.TrimSpace(s[k+1 : k+e])
	if inner == "" || strings.Trim(inner, "0123456789") == "" || printsNumber(inner, p) || asideRe.MatchString(inner) {
		return i, ""
	}
	return k + e + 1, inner
}

// asideRe is a parenthesis giving another way to reach the party, no
// label: "(or e-mail: lzib@lps.sk)".
var asideRe = regexp.MustCompile(`(?i)^(?:or|ou)\b|@|\bhttps?://|\bwww\.`)

// printsNumber reports whether s prints a number of plan p.
func printsNumber(s string, p *Plan) bool {
	for j := 0; j < len(s); j++ {
		if canStart(s, j) {
			if _, ok := scan(s, j, p); ok {
				return true
			}
		}
	}
	return false
}

// entryOf returns the entry for nums[i]: its unit and label from its own
// words, else from the list it is printed in, else from the fax beside it
// ("TEL : x - FAX : y (TWR)"), and its unit from its section at the last.
// lead is the last clause of the sentence the line goes on with, "" for
// none.
func entryOf(nums []found, i int, section, lead string) Entry {
	n := nums[i]
	label := cleanLabel(n.paren, maxParenWords)
	own := cleanLabel(labelClause(n.before), maxLabelWords)
	switch {
	case own != "" && label != "":
		label = own + " (" + label + ")"
	case own != "":
		label = own
	}
	words := lastClause(n.before) + " " + n.paren
	if label == "" {
		label, words = shared(nums, i, words)
	}
	head := nums[n.run]
	unit := unitOf(words)
	if unit == "" && n.run != i {
		unit = unitOf(lastClause(head.before) + " " + head.paren)
		if label == "" {
			label = cleanLabel(labelClause(head.before), maxLabelWords)
		}
	}
	if unit == "" {
		// A sentence names the unit it asks the reader to call ("PPR ...
		// auprès de l'exploitant au", "appeler la TWR au"), for its list
		// too ("PPR LFMIZPZX - TEL x - y").
		s := head.before
		if n.run == 0 {
			s = lead + " " + s
		}
		unit = unitOf(s)
	}
	switch {
	case unit == "":
		unit = section
	case section == AFIS && (unit == TWR || unit == ATS) && unitOf(label) == unit && len(strings.Fields(label)) == 1:
		// An AFIS printed "(TWR)" is in the tower's building: Cherbourg's
		// "AFIS.#…#TEL : 02 33 22 91 30 (AD) 02 33 22 51 37 (TWR)". A tower
		// it names is that tower ("TWR ST PIERRE" at Miquelon).
		unit = AFIS
	}
	return Entry{Unit: unit, Number: n.printed, Dial: n.dial, Label: labelFor(label, unit)}
}

// labelFor returns a label less the unit it repeats: "TEL MET (IFR)" is
// MET's "(IFR)", "(TWR)" the tower's and no more.
func labelFor(label, unit string) string {
	f := fold(label)
	switch {
	case f == unit:
		return ""
	case strings.HasPrefix(f, unit+" "):
		// The unit's word is ASCII, so its bytes are the label's.
		return strings.TrimLeft(label[len(unit)+1:], " :.-–")
	}
	return label
}

// shared returns the label and the words a number with none of its own
// takes from what follows it: the next number of its list, a fax's
// parenthesis, or a parenthesis closing the line past figures it does not
// read ("02.76.57.40.15 - 862.105.4015 (Flight director)").
func shared(nums []found, i int, words string) (string, string) {
	for j := i + 1; j < len(nums) && j <= i+maxShare; j++ {
		gap := nums[j-1].after
		if j-1 == i {
			gap = nums[i].after
		}
		if !nums[j].fax && !orRe.MatchString(fold(gap)) && !figuresOnly(gap) {
			break
		}
		if nums[j].paren != "" {
			return cleanLabel(nums[j].paren, maxParenWords), words + " " + nums[j].paren
		}
	}
	if len(nums) == i+1 || nums[i].after != "" {
		rest := nums[i].after
		if j := strings.IndexByte(rest, '('); j >= 0 && figuresOnly(rest[:j]) {
			if e := strings.IndexByte(rest[j:], ')'); e > 0 {
				inner := rest[j+1 : j+e]
				return cleanLabel(inner, maxParenWords), words + " " + inner
			}
		}
		if t := cleanLabel(firstClause(rest), 3); t != "" && i == len(nums)-1 && unitOf(t) != "" {
			// "Tel: +354 424 4020 BIEG AFIS", "TEL +358 600 9 3808
			// Meteorologi / Forecaster - …": the unit printed after.
			return t, words + " " + t
		}
		if t := cleanLabel(firstClause(rest), maxParenWords); t != "" && hoursRe.MatchString(fold(t)) {
			// "TEL : 04 93 48 73 10 HOR bureau / working SKED": the hours
			// the line is kept.
			return t, words
		}
	}
	return "", words
}

// figuresOnly reports whether s holds figures no plan reads and nothing
// else but separators ("- 862.105.4015 "), or a fax's words and number, or
// a military network's.
func figuresOnly(s string) bool {
	if strings.IndexAny(s, "0123456789") < 0 {
		return false
	}
	f := milTelRe.ReplaceAllString(fold(s), " ")
	return strings.Trim(s, " -–.,/0123456789") == "" || strings.Trim(f, " -–.,/:0123456789FAX") == ""
}

// Parse returns the entry for a number given alone, as a contact field
// holds it, with the label printed beside it: "01252-526017" and
// "ATC - Visual". A label naming no unit leaves the number to unit.
func Parse(printed, label, unit string, p *Plan, c *Counts) (Entry, bool) {
	s := strings.TrimSpace(printed)
	n, ok := scan(s, 0, p)
	if ok {
		if e := extension(s, n.end); e > n.end {
			n.end = e
		}
	}
	if !ok || strings.TrimSpace(s[n.end:]) != "" {
		c.refuse("unplaced")
		return Entry{}, false
	}
	u := unitOf(label)
	if u == "" {
		u = unit
	}
	return Entry{Unit: u, Number: s[:n.end], Dial: n.dial, Label: labelFor(cleanLabel(label, maxParenWords), u)}, true
}

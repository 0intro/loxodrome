// items.go finds the telephone numbers on a VAC plate's text, as poppler's
// -layout prints it (internal/tel reads each number and its words).
//
// Three places on a plate print numbers for the ATS:
//
//   - The header of the approach chart, page 1: the ATIS line gives its
//     dial-in number after the frequency ("ATIS TOUSSUS 127.480 01 39 56
//     54 70"), the station named where it is another aerodrome's ("ATIS :
//     125.355 (PROVENCE) 04 42 31 15 15" at Le Mazet), and the right column
//     the automatic weather station's ("STAP: absence ATS 118.130 05 65 77
//     17 67"), which -layout sets on the TWR or APP line beside it. The
//     line is cut at "STAP".
//   - Item "2 - ATS" of the text page's numbered list, the AD 2.3 ATS row's
//     twin, which prints more numbers than the AIP's row does.
//   - The radio-failure block of "Consignes particulières de
//     radiocommunication": "Panne de radiocommunication : … appeler la Tour
//     au : (+33)4 95 23 59 60". Its French and English columns share each
//     line, so the block's heading labels its numbers.

package main

import (
	"regexp"
	"strings"
	"unicode/utf8"

	"github.com/0intro/loxodrome/internal/tel"
)

// headerLines is how many lines of page 1 the header takes: the ATIS line
// is among the first thirteen on every plate of 2026-10-29, and Colmar's
// STAP on the fourteenth, a wrapped STAP number on the line after.
const headerLines = 16

var (
	// atisRe is the header's ATIS, which opens its line or follows the FIS
	// ("FIS : 122.230 ATIS : 136.405 04 73 62 74 38" at Clermont), and
	// stapRe the right column's automatic weather station.
	atisRe = regexp.MustCompile(`\bATIS\b`)
	stapRe = regexp.MustCompile(`\bSTAP\b`)

	// freqRe is a frequency, and vfrAtisRe the VFR ATIS of reduced range,
	// "ATIS/V" as the AIP labels it, printed "ATIS/ V" too.
	freqRe    = regexp.MustCompile(`\b\d{3}\.\d{1,3}\b`)
	vfrAtisRe = regexp.MustCompile(`\bATIS\s*/\s*V\b`)

	// atsHeadRe is item 2's head, which Auxerre's plate prints twice
	// ("2 - ATS : ATS : AFIS :").
	atsHeadRe = regexp.MustCompile(`^\s*2\s*-\s*ATS\b\s*:?\s*(?:ATS\s*:\s*)?(.*)$`)

	// itemRe is an item of the text page's numbered list, and nextItemRe
	// one numbered after the ATS's own.
	itemRe     = regexp.MustCompile(`^\s*\d{1,2}\s*-\s*[A-Za-zÀ-ÿ(]`)
	nextItemRe = regexp.MustCompile(`^\s*([3-9]|1\d)\s*-\s*[A-Za-zÀ-ÿ(]`)

	// furnitureRe is the page break: the SIA's footer, then the next
	// page's header (cmd/fuel's).
	furnitureRe = regexp.MustCompile(`^\s*AMDT\b|©|^\s*AIP\s+FRANCE\b|\bAD\s+[23]\s+[A-Z0-9]{3,6}\s+(?:TXT|APP|ATT|GMC|APDC|ARC|ENV|VAT)\b`)

	// failureRe opens the radio-failure block, and pageTitleRe the title
	// of the text page, where a block printed last on its page runs on
	// with no blank line between (Brest).
	failureRe   = regexp.MustCompile(`(?i)Panne de radiocommunication|Radiocommunication failure`)
	pageTitleRe = regexp.MustCompile(`Informations diverses|Miscellaneous`)

	// parenRe is the parenthesis a header number takes, "(FR)".
	parenRe = regexp.MustCompile(`^\s{0,2}\(([^()0-9]{1,12})\)`)
)

// plateGlyphs blanks the arrow the SIA prints in the margin of an amended
// line, and spells TEL the telephone pictogram of the military plates, a
// symbol font's glyph poppler maps to U+F028 ("chef CLA ☎ 03 29 87 83 52").
var plateGlyphs = strings.NewReplacer("←", " ", "\uf028", " TEL ")

// plateText returns a plate's text as the readers take it.
func plateText(layout []byte) string {
	return plateGlyphs.Replace(string(layout))
}

// stationWords are the words of an ATIS line other than its station's
// name: the ATIS itself and the languages it speaks ("FR seulement /only").
var stationWords = map[string]bool{"ATIS": true, "FR": true, "EN": true, "SEULEMENT": true, "ONLY": true}

// failureLabel labels a number of the radio-failure block, in the
// French\\English form the app's remark formatter splits.
const failureLabel = `Panne de radiocommunication\\Radiocommunication failure`

// headerPhones returns the numbers of a plate's header: its ATIS's, and
// its automatic weather station's.
func headerPhones(text string, c *tel.Counts) []tel.Entry {
	var out []tel.Entry
	lines := strings.Split(text, "\n")
	for i, ln := range lines[:min(len(lines), headerLines)] {
		left, stap := ln, ""
		loc := stapRe.FindStringIndex(ln)
		if loc != nil {
			left, stap = ln[:loc[0]], ln[loc[0]:]
		}
		if at := atisRe.FindStringIndex(left); at != nil {
			out = append(out, atisPhones(left[at[0]:], c)...)
		}
		if stap == "" {
			continue
		}
		es := tel.ReadField(stap, tel.MET, tel.France, c)
		if len(es) == 0 && i+1 < len(lines) {
			// The number a long STAP line wraps under its column, on the
			// next line: "STAP : Absence ATS 118.455 (FR seulement/only).#
			// … 02 54 20 17 17 (voir/see TXT)" at Romorantin.
			if col := utf8.RuneCountInString(ln[:loc[0]]); utf8.RuneCountInString(lines[i+1]) > col {
				es = tel.ReadField(string([]rune(lines[i+1])[col:]), tel.MET, tel.France, c)
			}
		}
		for _, e := range es {
			e.Unit, e.Label = tel.MET, "STAP"
			out = append(out, e)
		}
	}
	return out
}

// atisPhones returns the numbers of a header's ATIS, from the word ATIS
// on, each labelled by the parenthesis printed after it ("01 87 36 68 28
// (FR)"), else by the station's name printed before it, past the
// frequency ("ATIS : PROVENCE 125.355 04 42 31 15 15").
func atisPhones(s string, c *tel.Counts) []tel.Entry {
	es := tel.ReadField(s, tel.ATIS, tel.France, c)
	from := 0
	for i := range es {
		at := strings.Index(s[from:], es[i].Number)
		if at < 0 {
			es[i].Unit, es[i].Label = tel.ATIS, ""
			continue
		}
		at += from
		end := at + len(es[i].Number)
		es[i].Unit = tel.ATIS
		if m := parenRe.FindStringSubmatchIndex(s[end:]); m != nil {
			es[i].Label = strings.TrimSpace(s[end+m[2] : end+m[3]])
			end += m[1]
		} else {
			es[i].Label = stationLabel(s[from:at])
		}
		from = end
	}
	return es
}

// stationLabel returns the label the words printed before an ATIS number
// give it: "ATIS/V" for the VFR ATIS, then the station's name ("PROVENCE",
// "LE BOURGET"), less the frequencies and the languages.
func stationLabel(s string) string {
	var out []string
	if vfrAtisRe.MatchString(s) {
		out = append(out, "ATIS/V")
		s = vfrAtisRe.ReplaceAllString(s, " ")
	}
	s = freqRe.ReplaceAllString(s, " ")
	for _, w := range strings.FieldsFunc(s, func(r rune) bool { return strings.ContainsRune(" :-()/", r) }) {
		if !stationWords[strings.ToUpper(w)] {
			out = append(out, w)
		}
	}
	return strings.Join(out, " ")
}

// atsItem returns the text of item "2 - ATS", its lines joined by '#',
// the AIP's own line separator. ok reports whether the plate prints one.
func atsItem(text string) (body string, ok bool) {
	lines := strings.Split(strings.ReplaceAll(text, "\f", "\n"), "\n")
	start := -1
	var parts []string
	for i, ln := range lines {
		if start < 0 {
			if m := atsHeadRe.FindStringSubmatch(ln); m != nil {
				start = i
				if s := strings.TrimSpace(m[1]); s != "" {
					parts = append(parts, s)
				}
			}
			continue
		}
		if nextItemRe.MatchString(ln) || furnitureRe.MatchString(ln) {
			break
		}
		if s := strings.TrimSpace(ln); s != "" {
			parts = append(parts, s)
		}
	}
	return strings.Join(parts, "#"), start >= 0
}

// failureBlock returns the radio-failure block's lines, from its heading to
// the first blank line, page break or list item, joined by '#'.
func failureBlock(text string) (body string, ok bool) {
	lines := strings.Split(strings.ReplaceAll(text, "\f", "\n"), "\n")
	start := -1
	var parts []string
	for i, ln := range lines {
		if start < 0 {
			if failureRe.MatchString(ln) {
				start = i
			}
			continue
		}
		if strings.TrimSpace(ln) == "" || furnitureRe.MatchString(ln) || pageTitleRe.MatchString(ln) || itemRe.MatchString(ln) {
			break
		}
		parts = append(parts, strings.Join(strings.Fields(ln), " "))
	}
	return strings.Join(parts, "#"), start >= 0
}

// atsUnits are the units a radio-failure number may reach. Words naming
// another leave it to the field's ATS unit.
var atsUnits = map[string]bool{tel.TWR: true, tel.AFIS: true, tel.ATS: true, tel.AA: true, tel.APP: true, tel.ACS: true, tel.FIS: true}

// platePhones returns the numbers of a plate's text (plateText), each
// once: the header's, item 2's, then the radio-failure block's. unit is the
// field's ATS unit.
func platePhones(text, unit string, c *tel.Counts) []tel.Entry {
	var out []tel.Entry
	add := func(es []tel.Entry) {
		for _, e := range es {
			if !hasLine(out, e) {
				out = append(out, e)
			}
		}
	}
	add(headerPhones(text, c))
	if body, ok := atsItem(text); ok {
		add(tel.Read(body, unit, tel.France, c))
	}
	if body, ok := failureBlock(text); ok {
		es := tel.ReadField(body, unit, tel.France, c)
		for i := range es {
			if !atsUnits[es[i].Unit] {
				es[i].Unit = unit
			}
			es[i].Label = failureLabel
		}
		// A radio-failure number printed elsewhere too takes the block's
		// label there: it is why a pilot would call it.
		for _, e := range es {
			for i := range out {
				if tel.Line(out[i]) == tel.Line(e) {
					out[i].Label = failureLabel
				}
			}
		}
		add(es)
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

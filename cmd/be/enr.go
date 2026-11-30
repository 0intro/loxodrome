// enr.go: the ENR airspace sections → aixm5.Airspace features.
//
//   - ENR 2.1: captioned <table class="FirUirTma"> with labelled rows
//     (Lateral limits / Vertical limits / Airspace class). FIR and UIR are
//     SKIPPED on purpose: pruatlas-firs.json already ships the EBBU row
//     with true border geometry, while the eAIP text would only yield
//     border approximations (see boundary.go).
//   - ENR 2.2 / 5.1 / 5.2 / 5.3 / 5.5: captioned zone tables, either
//     columnar (thead Lateral limits | Vertical limits | Type of
//     restriction | Time of activity, one zone per data row) or labelled
//     like ENR 2.1. A multi-row table emits one feature per row sharing
//     the designator (the SPA keys same-id rows separately, the MOA
//     sub-ring precedent).
//
// CTRs are parsed from the per-aerodrome AD 2.17 tables (airports_parse.go),
// not from ENR.

package main

import (
	"github.com/0intro/loxodrome/internal/eaip"
	"regexp"
	"strings"

	"github.com/0intro/loxodrome/internal/aixm5"
)

// newEnrStats returns the counters an airspace build fills: the shared
// zone reader's, which the ENR zone tables are read through.
func newEnrStats() *eaip.ZoneStats {
	return eaip.NewZoneStats()
}

// zoneSections are the captioned zone-table pages and the section key that
// drives type derivation.
var zoneSections = []struct{ page, section string }{
	{"eAIP/EB-ENR-2.2-en-GB.html", "2.2"},
	{"eAIP/EB-ENR-5.1-en-GB.html", "5.1"},
	{"eAIP/EB-ENR-5.2-en-GB.html", "5.2"},
	{"eAIP/EB-ENR-5.3-en-GB.html", "5.3"},
	{"eAIP/EB-ENR-5.5-en-GB.html", "5.5"},
}

// parseEnrAirspaces walks every ENR airspace section of the tree: ENR 2.1
// by its own FirUirTma tables, the zone tables through the shared reader,
// internal/eaip's ParseZoneTables, which was generalised from this file.
func parseEnrAirspaces(t *tree, border *eaip.BorderRing, st *eaip.ZoneStats) []aixm5.Airspace {
	var out []aixm5.Airspace
	if doc := t.doc("eAIP/EB-ENR-2.1-en-GB.html"); doc != nil {
		tables := eaip.FindAll(doc, func(n *eaip.Node) bool {
			return n.Data == "table" && eaip.HasClass(n, "FirUirTma")
		})
		for _, table := range tables {
			cap := eaip.TableCaption(table)
			typ := enr21Type(cap)
			if typ == "" {
				st.SkippedTypes[skipKey(cap)]++
				continue
			}
			upper, lower := eaip.ParseVerticalPair(eaip.LabelledAfter(table, "VERTICAL LIMITS"))
			out = append(out, aixm5.Airspace{
				ID:         "BE-" + slug(cap),
				Designator: "BE-" + slug(cap),
				Name:       cap,
				Type:       typ,
				ClassCode:  eaip.ClassLetter(eaip.LabelledAfter(table, "AIRSPACE CLASS")),
				UpperLimit: upper,
				LowerLimit: lower,
				Ring:       eaip.ZoneRing(eaip.LabelledAfter(table, "LATERAL LIMITS"), zoneSpec(border), st),
				Rmk:        eaip.LabelledSpan(table, []string{"REMARKS"}),
			})
		}
	}
	for _, sec := range zoneSections {
		if doc := t.doc(sec.page); doc != nil {
			out = append(out, eaip.ParseZoneTables(doc, sec.section, zoneSpec(border), st)...)
		}
	}
	return out
}

// zoneSpec is how skeyes words its zone tables: its designators and
// types, a zone published as a single point drawn as a 1 NM circle (the
// ENR 5.3 weather-balloon sites, kept visible and clickable), and a bare
// "The FIR boundary." borrowing the EBBU ring.
func zoneSpec(border *eaip.BorderRing) eaip.ZoneSpec {
	return eaip.ZoneSpec{
		Type:         zoneType,
		SplitCaption: splitZoneCaption,
		IDPrefix:     "BE",
		Border:       border,
		PointRadiusM: 1852,
	}
}

// enr21Type classifies an ENR 2.1 caption. "" = skip the table.
func enr21Type(cap string) string {
	up := " " + strings.ToUpper(cap) + " "
	switch {
	case strings.Contains(up, " FIR ") || strings.Contains(up, " UIR "):
		return "" // pruatlas ships the EBBU FIR ring; UIR rides the same ident
	case strings.Contains(up, "AIRWAYS"):
		return ""
	case strings.Contains(up, "AREA CONTROL"):
		return "" // the ACC / FIC frequency table, not an airspace
	case strings.Contains(up, " UTA "):
		return "UTA"
	case strings.Contains(up, "LOWER CONTROL AREA"):
		return "CTA"
	case strings.Contains(up, " TMA "):
		return "TMA"
	case strings.Contains(up, " CTR "):
		return "CTR"
	case strings.Contains(up, " CTA "):
		return "CTA"
	}
	return ""
}

// sua51Re matches a compact SUA designator caption ("EBR04", "EBD07A").
// LF is included: ENR 2.2 republishes French zones delegated over Belgium
// (LFR616L); keeping their true designator lets the SPA's cross-dataset id
// dedup drop the copy when fr-airspaces already ships the zone.
var (
	sua51Re = regexp.MustCompile(`^(EB|EL|LF)([PRD])[0-9]+[A-Z]*(?:\.[0-9]+)?$`)
	// tra52Re matches the designator leading an ENR 5.2 caption written
	// without its separator, and the space that ends it: "TRA NA",
	// "TRA/TSA N1", "TRA/TSA13A", "TRA17", "TSA28CZ", "ELTSA6".
	tra52Re = regexp.MustCompile(`^(?:TRA/TSA ?[A-Z]?[0-9]+[A-Z]*|TRA [A-Z]{1,3}|TRA[0-9]+[A-Z]*|(?:EL)?TSA[0-9]+[A-Z]*) `)
	// cbaRe matches a Cross Border Area designator token, bare or with a
	// national prefix: "CBA1L", "CBA1MZ" (the FBZ twin, which the shared
	// builder types FBZ by its name), "LFCBA16B".
	// Anchored to the full token so prose can never match.
	cbaRe = regexp.MustCompile(`^[A-Z]{0,2}CBA[0-9]+[A-Z]*$`)
)

// isCrossBorderArea reports whether a zone caption titles a Cross Border
// Area (the ENR 5.2 CBA1 volumes + their FBZ twins, the ENR 2.2
// republished French LFCBA16B): its designator token has the CBA form, or
// its name half spells out "CROSS BORDER AREA". Anchored on the caption
// only, so a zone merely citing a CBA in a restriction or remark cell
// keeps its section type.
func isCrossBorderArea(cap string) bool {
	left, name := cap, cap
	if i := strings.Index(cap, " - "); i > 0 {
		left, name = strings.TrimSpace(cap[:i]), strings.TrimSpace(cap[i+3:])
	}
	if cbaRe.MatchString(strings.Join(strings.Fields(strings.ToUpper(left)), "")) {
		return true
	}
	return strings.Contains(strings.ToUpper(name), "CROSS BORDER AREA")
}

// splitZoneCaption splits "EBR04 - ELSENBORN 01" into designator + name.
// A caption whose separator skeyes struck through, "EBR04 ELSENBORN 01",
// splits after the designator leading it. Sections without compact
// designators keep the whole caption as the name.
func splitZoneCaption(section, cap string) (desig, name string) {
	i := strings.Index(cap, " - ")
	if i <= 0 {
		return unseparated(section, cap)
	}
	left, right := strings.TrimSpace(cap[:i]), strings.TrimSpace(cap[i+3:])
	switch section {
	case "5.1", "2.2":
		// ENR 2.2 also republishes designatored zones delegated across the
		// border ("EBR18A - FLORENNES").
		if sua51Re.MatchString(left) {
			if right == "" {
				right = left
			}
			return left, right
		}
	case "5.2":
		lu := strings.ToUpper(left)
		if strings.Contains(lu, "TRA") || strings.Contains(lu, "TSA") {
			if right == "" {
				right = left
			}
			return strings.Join(strings.Fields(left), " "), right
		}
	}
	return "", cap
}

// unseparated splits a caption written without its separator after the
// designator leading it, "EBR04 ELSENBORN 01" into "EBR04" and "ELSENBORN
// 01", a designator alone naming its zone too. A caption no designator
// leads keeps its whole text as the name.
func unseparated(section, cap string) (desig, name string) {
	switch section {
	case "5.1", "2.2":
		if f := strings.Fields(cap); len(f) > 0 && sua51Re.MatchString(f[0]) {
			desig, name = f[0], strings.Join(f[1:], " ")
		}
	case "5.2":
		if m := tra52Re.FindString(cap + " "); m != "" {
			desig = strings.TrimSpace(m)
			name = strings.TrimSpace(cap[min(len(m), len(cap)):])
		}
	}
	if desig == "" {
		return "", cap
	}
	if name == "" {
		name = desig
	}
	return desig, name
}

// zoneType derives the SPA airspace type for a zone table.
func zoneType(section, desig, cap string) string {
	if isCrossBorderArea(cap) {
		// AIXM codeAirspaceType CBA, overriding the section defaults:
		// ENR 5.2 files the CBA1 volumes among the TRAs, and ENR 2.2's
		// LFCBA16B would fall through to the W default.
		return "CBA"
	}
	up := " " + strings.ToUpper(cap) + " "
	switch section {
	case "5.1":
		if m := sua51Re.FindStringSubmatch(desig); m != nil {
			return m[2] // P / R / D
		}
		return ""
	case "5.2":
		if strings.Contains(strings.ToUpper(desig), "TSA") {
			return "TSA"
		}
		return "TRA"
	case "5.3":
		return "W" // other dangerous activities: the warning family
	case "5.5":
		// The SPA's activity family (green pictogram zones), not the
		// R-hatch "A" alias: these are glider / sporting areas.
		return "ACTIVITY"
	case "2.2":
		switch {
		case sua51Re.MatchString(desig):
			return sua51Re.FindStringSubmatch(desig)[2]
		case strings.Contains(up, " CTR "):
			return "CTR"
		case strings.Contains(up, " TMA "):
			return "TMA"
		case strings.Contains(up, " RMZ ") && strings.Contains(up, " TMZ "):
			return "TMZ-RMZ"
		case strings.Contains(up, " RMZ "):
			return "RMZ"
		case strings.Contains(up, " TMZ "):
			return "TMZ"
		default:
			return "W" // EIJSDEN / ZEELAND / SASKI style special areas
		}
	}
	return ""
}

// slug uppercases and dash-folds a caption into a stable id fragment:
// "Brussels TMA One" -> "BRUSSELS-TMA-ONE".
func slug(s string) string {
	var b strings.Builder
	dash := true // suppress a leading dash
	for _, r := range strings.ToUpper(s) {
		switch {
		case r >= 'A' && r <= 'Z' || r >= '0' && r <= '9':
			b.WriteRune(r)
			dash = false
		default:
			if !dash {
				b.WriteByte('-')
				dash = true
			}
		}
	}
	return strings.TrimRight(b.String(), "-")
}

func skipKey(cap string) string {
	k := slug(cap)
	if len(k) > 40 {
		k = k[:40]
	}
	return k
}

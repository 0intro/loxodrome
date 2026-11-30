// phones.go reads the telephone numbers NASR files for each aerodrome
// (internal/tel, docs/ats-phones.md), keyed by the FAA identifier the
// hub's rows carry: its ATIS's (ATC_ATIS.csv), its weather station's
// (AWOS.csv), and the clearance delivery its remarks name (APT_RMK.csv,
// "FOR CD CTC CAIRNS APCH AT 334-255-8402"). APT_BASE.csv joins a site
// number to its identifier.

package main

import (
	"archive/zip"
	"bytes"
	"encoding/csv"
	"fmt"
	"io"
	"regexp"
	"strings"

	"github.com/0intro/loxodrome/internal/tel"
)

// maxNASRPhoneFile caps each file read: APT_RMK.csv is 14 MB, APT_BASE.csv
// 10 MB.
const maxNASRPhoneFile = 64 << 20

// nasrPhoneFiles are the files the numbers are read from.
var nasrPhoneFiles = []string{"APT_BASE.csv", "ATC_ATIS.csv", "AWOS.csv", "APT_RMK.csv"}

// nasrPhones returns the numbers of every aerodrome an extract files, by
// FAA identifier, each once: its ATIS's, its weather station's, then its
// clearance delivery's.
func nasrPhones(extract []byte, c *tel.Counts) (map[string][]tel.Entry, error) {
	files, err := readNASRFiles(extract, nasrPhoneFiles)
	if err != nil {
		return nil, err
	}
	// A site is its number and its type: "23747.31" is both 9XS4, an
	// airport, and 16XA, a heliport.
	ident := map[string]string{}
	if err := eachCSVRow(files["APT_BASE.csv"], []string{"SITE_NO", "SITE_TYPE_CODE", "ARPT_ID"}, func(f []string) {
		ident[f[0]+" "+f[1]] = f[2]
	}); err != nil {
		return nil, fmt.Errorf("APT_BASE.csv: %w", err)
	}
	out := map[string][]tel.Entry{}
	add := func(site string, es []tel.Entry) {
		id, ok := ident[site]
		if !ok {
			return
		}
		for _, e := range es {
			if !hasLine(out[id], e) {
				out[id] = append(out[id], e)
			}
		}
	}
	if err := eachCSVRow(files["ATC_ATIS.csv"], []string{"SITE_NO", "SITE_TYPE_CODE", "ATIS_PHONE_NO", "DESCRIPTION"}, func(f []string) {
		es := tel.ReadField(commercial(f[2]), tel.ATIS, tel.NANP, c)
		for i := range es {
			es[i].Unit, es[i].Label = tel.ATIS, strings.TrimSpace(f[3])
		}
		add(f[0]+" "+f[1], es)
	}); err != nil {
		return nil, fmt.Errorf("ATC_ATIS.csv: %w", err)
	}
	if err := eachCSVRow(files["AWOS.csv"], []string{"SITE_NO", "SITE_TYPE_CODE", "PHONE_NO", "SECOND_PHONE_NO", "ASOS_AWOS_TYPE"}, func(f []string) {
		for _, ph := range f[2:4] {
			es := tel.ReadField(commercial(ph), tel.MET, tel.NANP, c)
			for i := range es {
				es[i].Unit, es[i].Label = tel.MET, strings.TrimSpace(f[4])
			}
			add(f[0]+" "+f[1], es)
		}
	}); err != nil {
		return nil, fmt.Errorf("AWOS.csv: %w", err)
	}
	if err := eachCSVRow(files["APT_RMK.csv"], []string{"SITE_NO", "SITE_TYPE_CODE", "REMARK"}, func(f []string) {
		if cdRe.MatchString(f[2]) {
			add(f[0]+" "+f[1], clearancePhones(f[2], c))
		}
	}); err != nil {
		return nil, fmt.Errorf("APT_RMK.csv: %w", err)
	}
	return out, nil
}

// commercialRe is the "C" NASR prints before a commercial number, as
// against a military network's: Hua's "C256-842-0188/0165".
var commercialRe = regexp.MustCompile(`^C(\d)`)

// commercial returns a NASR telephone field less its commercial mark.
func commercial(s string) string {
	return commercialRe.ReplaceAllString(strings.TrimSpace(s), "$1")
}

// readNASRFiles returns the named files of an extract.
func readNASRFiles(extract []byte, names []string) (map[string][]byte, error) {
	zr, err := zip.NewReader(bytes.NewReader(extract), int64(len(extract)))
	if err != nil {
		return nil, fmt.Errorf("NASR extract: %w", err)
	}
	out := map[string][]byte{}
	for _, f := range zr.File {
		for _, n := range names {
			if !strings.EqualFold(f.Name, n) {
				continue
			}
			if f.UncompressedSize64 > maxNASRPhoneFile {
				return nil, fmt.Errorf("NASR extract: %s declares %d bytes, over %d", n, f.UncompressedSize64, maxNASRPhoneFile)
			}
			rc, err := f.Open()
			if err != nil {
				return nil, err
			}
			data, err := io.ReadAll(io.LimitReader(rc, maxNASRPhoneFile+1))
			rc.Close()
			if err != nil {
				return nil, err
			}
			if len(data) > maxNASRPhoneFile {
				return nil, fmt.Errorf("NASR extract: %s over %d bytes", n, maxNASRPhoneFile)
			}
			out[n] = data
		}
	}
	for _, n := range names {
		if _, ok := out[n]; !ok {
			return nil, fmt.Errorf("NASR extract holds no %s", n)
		}
	}
	return out, nil
}

// eachCSVRow calls fn with the named columns of every row of a NASR CSV
// file, a byte order mark read past.
func eachCSVRow(data []byte, cols []string, fn func([]string)) error {
	r := csv.NewReader(bytes.NewReader(bytes.TrimPrefix(data, []byte("\xef\xbb\xbf"))))
	r.FieldsPerRecord = -1
	head, err := r.Read()
	if err != nil {
		return err
	}
	at := make([]int, len(cols))
	for i, c := range cols {
		at[i] = -1
		for j, h := range head {
			if strings.TrimSpace(h) == c {
				at[i] = j
			}
		}
		if at[i] < 0 {
			return fmt.Errorf("no %s column", c)
		}
	}
	f := make([]string, len(cols))
	for {
		rec, err := r.Read()
		if err == io.EOF {
			return nil
		}
		if err != nil {
			return err
		}
		for i, j := range at {
			f[i] = ""
			if j < len(rec) {
				f[i] = strings.TrimSpace(rec[j])
			}
		}
		fn(f)
	}
}

var (
	// cdRe is a remark about clearance delivery.
	cdRe = regexp.MustCompile(`\bFOR (?:CD|CLNC)\b|\bCLNC DEL\b|\bCD\b`)

	// facilityRe is the type of the facility a clause names: an ARTCC, an
	// FSS or a Canadian FIC, a tower, an approach control, Honolulu's
	// control facility, a Canadian terminal control unit.
	facilityRe = regexp.MustCompile(`\b(ARTCC|CENTER|CNTR|FSS|FIC|ATCT|TWR|TOWER|APCH|APPROACH|APPCH|APP|TRACON|RAPCON|CERAP|DEP|CONTROL FACILITY|TRML)\b`)

	// conditionRe is a clause's condition, whose facility is the one that
	// is closed or not reached, not the one to call: "WHEN ATCT IS CLSD",
	// "IF TWR UNA".
	conditionRe = regexp.MustCompile(`\bWHEN\b.*?\b(?:CLSD|CLOSED|OTS)\b|\bIF\b.*?\bUNA\b`)

	// callRe is the verb before the facility a clause asks the reader to
	// call: "WHEN ATCT IS CLSD CTC HONOLULU CONTROL FACILITY AT".
	callRe = regexp.MustCompile(`\b(?:CTC|CALL|CONTACT)\b`)

	// deskRe is a clearance desk a remark names without its facility:
	// "CTC MILWAUKEE CD AT", "CD PHONE:".
	deskRe = regexp.MustCompile(`(?:^|[^A-Z])(?:[A-Z]+ )?CD\b`)

	// nanpRe is where a clause's first number starts: "334-255-8402",
	// "(614) 338-8537".
	nanpRe = regexp.MustCompile(`\(?\b\d{3}\)?[ -]?\d{3}-\d{4}\b`)

	// orFacilityRe is an "OR" giving another facility its own number:
	// "CTC POTOMAC APCH AT 866-709-7272 OR WASHINGTON ARTCC AT ...".
	orFacilityRe = regexp.MustCompile(`\sOR\s+[A-Z][A-Z .'/-]*?\b(?:ARTCC|CENTER|CNTR|FSS|FIC|ATCT|TWR|TOWER|APCH|APPROACH|APPCH|APP|TRACON|RAPCON|CERAP|DEP|CONTROL FACILITY|TRML)\b`)

	// clauseSepRe ends a remark's clause: a comma, a semicolon, a period.
	clauseSepRe = regexp.MustCompile(`[,;]\s|\.\s|\.$`)

	// clauseVerbs are the words a label leaves out, saying only that a
	// number follows.
	clauseVerbs = map[string]bool{"CTC": true, "CALL": true, "CONTACT": true, "AT": true, "OR": true}
)

// facilityUnits are the units the facility types name.
var facilityUnits = map[string]string{
	"ARTCC": tel.ACS, "CENTER": tel.ACS, "CNTR": tel.ACS,
	"FSS": tel.FIS, "FIC": tel.FIS,
	"ATCT": tel.TWR, "TWR": tel.TWR, "TOWER": tel.TWR,
	"APCH": tel.APP, "APPROACH": tel.APP, "APPCH": tel.APP, "APP": tel.APP,
	"TRACON": tel.APP, "RAPCON": tel.APP, "CERAP": tel.APP, "DEP": tel.APP,
	"CONTROL FACILITY": tel.APP, "TRML": tel.APP,
}

// clearancePhones reads a clearance-delivery remark: each clause's numbers
// in the unit of the facility it asks the reader to call, labelled by its
// words less the verbs ("FOR CD CAIRNS APCH", "WHEN APCH CLSD JACKSONVILLE
// ARTCC"). A clause naming no facility, "TO CNL IFR CALL 281-443-5888",
// "IF UNA CALL 516-683-2849" after "CTC NEW YORK APCH ON 126.4", is the
// facility's of the clause before it, and a remark naming none is read
// for no number.
func clearancePhones(remark string, c *tel.Counts) []tel.Entry {
	var out []tel.Entry
	unit := ""
	for _, clause := range clearanceClauses(remark) {
		at := nanpRe.FindStringIndex(clause)
		words := clause
		if at != nil {
			words = clause[:at[0]]
		}
		if u := facilityUnit(words); u != "" {
			unit = u
		}
		if at == nil || unit == "" {
			continue
		}
		label := clauseLabel(words)
		for _, e := range tel.ReadField(clause[at[0]:], unit, tel.NANP, c) {
			e.Unit, e.Label = unit, label
			out = append(out, e)
		}
	}
	return out
}

// facilityUnit returns the unit of the facility words ask the reader to
// call: the one named after the last verb, else the last one named, the
// facilities of a condition left out ("WHEN ATCT IS CLSD"), a clearance
// desk naming no facility an ATS unit's.
func facilityUnit(words string) string {
	w := conditionRe.ReplaceAllString(words, " ")
	if loc := callRe.FindAllStringIndex(w, -1); loc != nil {
		called := w[loc[len(loc)-1][1]:]
		if ms := facilityRe.FindAllString(called, -1); ms != nil {
			return facilityUnits[ms[len(ms)-1]]
		}
		if deskRe.MatchString(called) {
			return tel.ATS
		}
	}
	if ms := facilityRe.FindAllString(w, -1); ms != nil {
		return facilityUnits[ms[len(ms)-1]]
	}
	for _, m := range deskRe.FindAllString(w, -1) {
		if !strings.Contains(m, "FOR CD") {
			return tel.ATS
		}
	}
	return ""
}

// clearanceClauses splits a remark into its clauses, at a comma, a period,
// a semicolon, and an "OR" giving another facility its own number.
func clearanceClauses(remark string) []string {
	var out []string
	for _, s := range clauseSepRe.Split(remark, -1) {
		for {
			loc := orFacilityRe.FindStringIndex(s)
			if loc == nil {
				break
			}
			out = append(out, s[:loc[0]])
			s = s[loc[0]+len(" OR "):]
		}
		if s = strings.TrimSpace(s); s != "" {
			out = append(out, s)
		}
	}
	return out
}

// clauseLabel returns a clause's words less its verbs and punctuation, and
// the figures of a trunk prefix or a hyphen left before the number ("SALT
// LAKE ARTCC 1-801-320-2568").
func clauseLabel(words string) string {
	var out []string
	for _, w := range strings.Fields(words) {
		w = strings.Trim(w, ":.,;()")
		if w != "" && !clauseVerbs[w] && strings.Trim(w, "0123456789-") != "" {
			out = append(out, w)
		}
	}
	return strings.Join(out, " ")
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

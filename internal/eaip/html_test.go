package eaip

import (
	"slices"
	"testing"
)

// A span is bounded by the table: a rowspan past the last row covers
// nothing, and HTML takes a colspan over 1000 as 1000. Expanded position
// by position, a publisher's colspan="1000000" widened every row of the
// table to a million cells, and rowspan="9999999" filled ten million
// positions below it.
func TestExpandCellsBoundsSpans(t *testing.T) {
	doc, err := ParseHTML([]byte(`<table><tr><td colspan="1000000">x</td></tr>` +
		`<tr><td rowspan="9999999">y</td><td>z</td></tr></table>`))
	if err != nil {
		t.Fatal(err)
	}
	grid := ExpandCells(Elems(doc, "table")[0])
	if len(grid) != 2 {
		t.Fatalf("ExpandCells: %d rows, want 2", len(grid))
	}
	for i, row := range grid {
		if len(row) > 1000 {
			t.Errorf("ExpandCells: row %d has %d cells, want at most 1000", i, len(row))
		}
	}
	if got := NodeText(grid[1][1]); got != "z" {
		t.Errorf("ExpandCells: row 1 cell 1 = %q, want %q", got, "z")
	}
}

// Fintraffic strikes an amendment's old figures through in a class of
// their own: Varkaus's number is the new one.
func TestDeletedAmendment(t *testing.T) {
	doc := adDoc(t, `<p>TEL: CHF +358 <span class="deletedAIRAC">400</span> 451 <span class="deletedAIRAC">458</span> 703 <span class="AmdtDeletedNon-AIRAC">183</span> 020</p>`)
	if got, want := NodeText(doc), "TEL: CHF +358 451 703 020"; got != want {
		t.Errorf("NodeText = %q, want %q", got, want)
	}
}

// A chart an amendment withdraws, its row struck through cell by cell, is
// no chart: Gjögur's NDB A approach (Avians, 26 November 2026).
func TestPDFLinksDeleted(t *testing.T) {
	doc := adDoc(t, `<table><tr><td>BIGJ Instrument Approach Chart - ICAO RNP A</td><td><a href="BIGJ_6_RNP_A.pdf">PDF</a></td></tr>
<tr><td class="deletedAIRAC">BIGJ Instrument Approach Chart - ICAO NDB A</td><td class="deletedAIRAC"><a href="BIGJ_6_NDB_A.pdf">PDF</a></td></tr></table>`)
	var got []string
	for _, r := range TableRows(Elems(doc, "table")[0]) {
		for _, l := range pdfLinks(Elems(r, "td")) {
			got = append(got, Attr(l.node, "href"))
		}
	}
	if want := []string{"BIGJ_6_RNP_A.pdf"}; !slices.Equal(got, want) {
		t.Errorf("pdfLinks = %q, want %q", got, want)
	}
}

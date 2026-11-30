package main

import (
	"archive/zip"
	"bytes"
	"reflect"
	"testing"

	"github.com/0intro/loxodrome/internal/tel"
)

// The clearance-delivery remarks of the 2026-11-26 NASR.
func TestClearancePhones(t *testing.T) {
	cases := []struct {
		ident, remark string
		want          []tel.Entry
	}{
		{
			ident:  "0J0",
			remark: "FOR CD CTC CAIRNS APCH AT 334-255-8402 OR 334-255-8460, WHEN APCH CLSD CTC JACKSONVILLE ARTCC AT 904-845-1592.",
			want: []tel.Entry{
				{Unit: tel.APP, Number: "334-255-8402", Dial: "+13342558402", Label: "FOR CD CAIRNS APCH"},
				{Unit: tel.APP, Number: "334-255-8460", Dial: "+13342558460", Label: "FOR CD CAIRNS APCH"},
				{Unit: tel.ACS, Number: "904-845-1592", Dial: "+19048451592", Label: "WHEN APCH CLSD JACKSONVILLE ARTCC"},
			},
		},
		{
			ident:  "2A8",
			remark: "FOR CD CTC MEMPHIS ARTCC AT 901-368-8453/8449.",
			want: []tel.Entry{
				{Unit: tel.ACS, Number: "901-368-8453", Dial: "+19013688453", Label: "FOR CD MEMPHIS ARTCC"},
				{Unit: tel.ACS, Number: "901-368-8449", Dial: "+19013688449", Label: "FOR CD MEMPHIS ARTCC"},
			},
		},
		{
			ident:  "REG",
			remark: "FOR CD IF UNA VIA GCO CTC BATON ROUGE APCH AT 225-354-2142 OR HOUSTON ARTCC AT 281-230-5622.",
			want: []tel.Entry{
				{Unit: tel.APP, Number: "225-354-2142", Dial: "+12253542142", Label: "FOR CD IF UNA VIA GCO BATON ROUGE APCH"},
				{Unit: tel.ACS, Number: "281-230-5622", Dial: "+12812305622", Label: "HOUSTON ARTCC"},
			},
		},
		{
			ident:  "LDJ",
			remark: "FOR CD CTC NEWARK TWR ON 127.25 OR CTC NEWARK APCH AT 800-645-3206.",
			want:   []tel.Entry{{Unit: tel.APP, Number: "800-645-3206", Dial: "+18006453206", Label: "NEWARK APCH"}},
		},
		{
			ident:  "OSU",
			remark: "COLUMBUS APCH CD (614) 338-8537.",
			want:   []tel.Entry{{Unit: tel.APP, Number: "(614) 338-8537", Dial: "+16143388537", Label: "COLUMBUS APCH CD"}},
		},
		{
			ident:  "PHTO",
			remark: "FOR CD WHEN ATCT IS CLSD CTC HONOLULU CONTROL FACILITY AT 808-840-6262.",
			want:   []tel.Entry{{Unit: tel.APP, Number: "808-840-6262", Dial: "+18088406262", Label: "FOR CD WHEN ATCT IS CLSD HONOLULU CONTROL FACILITY"}},
		},
		{
			ident:  "FRG",
			remark: "FOR CD WHEN ATCT CLSD CTC NEW YORK APCH ON 128.25, IF UNA CALL 516-683-2962.",
			want:   []tel.Entry{{Unit: tel.APP, Number: "516-683-2962", Dial: "+15166832962", Label: "IF UNA"}},
		},
		{
			ident:  "CYQG",
			remark: "FOR CD CTC TORONTO ARTCC ON 132.65, IF UNA CALL LONDON FIC AT 866-541-4104.",
			want:   []tel.Entry{{Unit: tel.FIS, Number: "866-541-4104", Dial: "+18665414104", Label: "IF UNA LONDON FIC"}},
		},
		{
			ident:  "ORS",
			remark: "FOR CD CTC VANCOUVER TRML AT 604-586-4571.",
			want:   []tel.Entry{{Unit: tel.APP, Number: "604-586-4571", Dial: "+16045864571", Label: "FOR CD VANCOUVER TRML"}},
		},
		{
			ident:  "BUU",
			remark: "FOR CD CTC MILWAUKEE CD AT 414-489-2173.",
			want:   []tel.Entry{{Unit: tel.ATS, Number: "414-489-2173", Dial: "+14144892173", Label: "FOR CD MILWAUKEE CD"}},
		},
		{
			ident:  "SPS",
			remark: "CD PHONE: 940-676-8354 (MON-FRI 1200-0200Z++, SUN 1800-2300Z++: CLSD SAT AND HOL, OT CTC FSS OR FORT WORTH ARTCC 817-858-7584).",
			want: []tel.Entry{
				{Unit: tel.ATS, Number: "940-676-8354", Dial: "+19406768354", Label: "CD PHONE"},
				{Unit: tel.ACS, Number: "817-858-7584", Dial: "+18178587584", Label: "FORT WORTH ARTCC"},
			},
		},
		{
			ident:  "ID8",
			remark: "FOR CD CTC SALT LAKE ARTCC 1-801-320-2568.",
			want:   []tel.Entry{{Unit: tel.ACS, Number: "801-320-2568", Dial: "+18013202568", Label: "FOR CD SALT LAKE ARTCC"}},
		},
		{
			ident:  "ISM",
			remark: "FOR CD OR TO CNL IFR IF UNA ON FSS FREQ, CTC ORLANDO APPROACH AT 407-852-7500.",
			want:   []tel.Entry{{Unit: tel.APP, Number: "407-852-7500", Dial: "+14078527500", Label: "ORLANDO APPROACH"}},
		},
	}
	for _, tc := range cases {
		t.Run(tc.ident, func(t *testing.T) {
			var c tel.Counts
			if got := clearancePhones(tc.remark, &c); !reflect.DeepEqual(got, tc.want) {
				t.Errorf("clearancePhones(%q) =\n\t%+v\nwant\n\t%+v", tc.remark, got, tc.want)
			}
		})
	}
}

// An extract's numbers reach their aerodrome by site number: the ATIS's,
// the weather station's, the clearance's, each once.
func TestNASRPhones(t *testing.T) {
	var buf bytes.Buffer
	zw := zip.NewWriter(&buf)
	for name, body := range map[string]string{
		"APT_BASE.csv": "\"SITE_NO\",\"SITE_TYPE_CODE\",\"ARPT_ID\"\n\"02180.*A\",\"A\",\"PAO\"\n\"02180.*A\",\"H\",\"9CA9\"\n",
		"ATC_ATIS.csv": "\"SITE_NO\",\"SITE_TYPE_CODE\",\"ATIS_PHONE_NO\",\"DESCRIPTION\"\n\"02180.*A\",\"A\",\"C650-858-0606\",\"\"\n",
		"AWOS.csv":     "\"SITE_NO\",\"SITE_TYPE_CODE\",\"PHONE_NO\",\"SECOND_PHONE_NO\",\"ASOS_AWOS_TYPE\"\n\"02180.*A\",\"A\",\"650-858-0606\",\"\",\"AWOS-3\"\n\"99999.\",\"A\",\"406-665-4241\",\"\",\"AWOS-3\"\n",
		"APT_RMK.csv":  "\"SITE_NO\",\"SITE_TYPE_CODE\",\"REMARK\"\n\"02180.*A\",\"A\",\"FOR CD WHEN ATCT IS CLSD CTC NORCAL APCH AT 916-361-3748.\"\n\"02180.*A\",\"A\",\"FOR FUEL CALL 650-555-0100.\"\n",
	} {
		w, err := zw.Create(name)
		if err != nil {
			t.Fatal(err)
		}
		if _, err := w.Write([]byte(body)); err != nil {
			t.Fatal(err)
		}
	}
	if err := zw.Close(); err != nil {
		t.Fatal(err)
	}
	var c tel.Counts
	got, err := nasrPhones(buf.Bytes(), &c)
	if err != nil {
		t.Fatal(err)
	}
	want := map[string][]tel.Entry{"PAO": {
		{Unit: tel.ATIS, Number: "650-858-0606", Dial: "+16508580606"},
		{Unit: tel.APP, Number: "916-361-3748", Dial: "+19163613748", Label: "FOR CD WHEN ATCT IS CLSD NORCAL APCH"},
	}}
	if !reflect.DeepEqual(got, want) {
		t.Errorf("nasrPhones = %+v, want %+v", got, want)
	}
}

// An extract whose join reads no aerodrome, a site number in a new form,
// fails as an unreadable one does.
func TestPhoneFloors(t *testing.T) {
	m := map[string][]tel.Entry{"PAO": {{Unit: tel.ATIS, Number: "650-858-0606", Dial: "+16508580606"}}}
	if err := phoneFloors(m); err == nil {
		t.Errorf("phoneFloors(1 aerodrome) = nil, want an error")
	}
}

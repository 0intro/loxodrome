package main

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/0intro/loxodrome/internal/pmtiles"
)

func TestDecide(t *testing.T) {
	rep := &report{Digest: "new", PerZoom: map[string]int{"10": 100, "12": 1000}}
	same := &published{Version: "2026-11-01", Digest: "new", Tiles: map[string]int{"10": 100, "12": 1000}}
	older := &published{Version: "2026-11-01", Digest: "old", Tiles: map[string]int{"10": 100, "12": 990}}
	lost := &published{Version: "2026-11-01", Digest: "old", Tiles: map[string]int{"10": 100, "12": 1100}}
	for _, c := range []struct {
		name  string
		prev  *published
		force bool
		want  string
	}{
		{"nothing published", nil, false, "upload"},
		{"the same tiles", same, false, "skip"},
		{"the same tiles, forced", same, true, "upload"},
		{"new tiles", older, false, "upload"},
		{"a level that lost tiles, forced", lost, true, "upload"},
	} {
		got, _, err := decide(c.prev, rep, c.force)
		if err != nil || got != c.want {
			t.Errorf("%s: decide = %q, %v, want %q", c.name, got, err, c.want)
		}
	}
	if _, _, err := decide(lost, rep, false); err == nil || !strings.Contains(err.Error(), "level 12 holds 1000 tiles where the published edition holds 1100") {
		t.Errorf("a level that lost tiles: decide = %v, want a refusal naming it", err)
	}
}

// archiveRoute mimics the chart worker's archive route over a file: the
// Origin gate for the app's two origins, a preflight allowing Range, HEAD
// with size and ETag, single bytes=N- or N-M ranges, exposed headers, 404
// with no file.
func archiveRoute(t *testing.T, path string) *httptest.Server {
	t.Helper()
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		origin := r.Header.Get("Origin")
		if origin != appOrigin && origin != shellOrigin {
			http.Error(w, "forbidden", http.StatusForbidden)
			return
		}
		h := w.Header()
		h.Set("Access-Control-Allow-Origin", origin)
		if r.Method == http.MethodOptions {
			h.Set("Access-Control-Allow-Headers", "Range")
			w.WriteHeader(http.StatusNoContent)
			return
		}
		if r.URL.Path != "/terrain-mini/archive" {
			http.NotFound(w, r)
			return
		}
		b, err := os.ReadFile(path)
		if err != nil {
			http.Error(w, "archive not found in R2", http.StatusNotFound)
			return
		}
		h.Set("Access-Control-Expose-Headers", "ETag, Content-Range, Accept-Ranges, Content-Length")
		h.Set("ETag", `"abc-3"`)
		size := int64(len(b))
		rng := r.Header.Get("Range")
		if rng == "" {
			h.Set("Content-Length", strconv.FormatInt(size, 10))
			if r.Method == http.MethodGet {
				_, _ = w.Write(b)
			}
			return
		}
		from, to, _ := strings.Cut(strings.TrimPrefix(rng, "bytes="), "-")
		start, _ := strconv.ParseInt(from, 10, 64)
		end := size - 1
		if to != "" {
			end, _ = strconv.ParseInt(to, 10, 64)
		}
		end = min(end, size-1)
		h.Set("Content-Range", fmt.Sprintf("bytes %d-%d/%d", start, end, size))
		h.Set("Content-Length", strconv.FormatInt(end-start+1, 10))
		w.WriteHeader(http.StatusPartialContent)
		_, _ = w.Write(b[start : end+1])
	}))
	t.Cleanup(srv.Close)
	return srv
}

func TestPublishedEditionOverHTTP(t *testing.T) {
	dir := t.TempDir()
	rep, err := buildMini(t, mosaic{empty: fixtureEmpty}, dir)
	if err != nil {
		t.Fatal(err)
	}
	srv := archiveRoute(t, filepath.Join(dir, archiveName("mini")))
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()
	url := archiveURL(srv.URL+"/", "mini")
	prev, err := readPublished(ctx, url)
	if err != nil {
		t.Fatal(err)
	}
	if prev.Digest != rep.Digest || prev.Version != "2026-11-29" || prev.Tiles["12"] != rep.PerZoom["12"] || prev.Bytes != rep.Bytes {
		t.Errorf("readPublished = %+v, want the built %+v", prev, rep)
	}
	rep.Decision = "upload"
	if err := checkPublished(ctx, url, rep); err != nil {
		t.Error(err)
	}
	other := *rep
	other.Digest = "something else"
	if err := checkPublished(ctx, url, &other); err == nil || !strings.Contains(err.Error(), "served digest") {
		t.Errorf("a served edition other than the one built: %v", err)
	}
	// A rebuild the decision skipped: the same tiles, served at the size
	// of the edition already published.
	skipped := *rep
	skipped.Decision, skipped.Bytes = "skip", rep.Bytes+9
	if err := checkPublished(ctx, url, &skipped); err != nil {
		t.Errorf("a skipped edition: %v", err)
	}
	undecided := *rep
	undecided.Decision = ""
	if err := checkPublished(ctx, url, &undecided); err == nil || !strings.Contains(err.Error(), "-previous") {
		t.Errorf("a build with no decision: %v", err)
	}
	gone := archiveRoute(t, filepath.Join(dir, "missing.pmtiles"))
	goneURL := archiveURL(gone.URL, "mini")
	if _, err := readPublished(ctx, goneURL); !errors.Is(err, pmtiles.ErrNotPublished) {
		t.Errorf("readPublished of a 404 = %v, want ErrNotPublished", err)
	}
	// A pack not uploaded says where, and what the route answered.
	if err := checkPublished(ctx, goneURL, rep); err == nil || !strings.Contains(err.Error(), goneURL) || !strings.Contains(err.Error(), "HEAD: HTTP 404") {
		t.Errorf("checkPublished of a 404 = %v, want its URL and the HEAD's status", err)
	}
}

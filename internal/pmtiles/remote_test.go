package pmtiles

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strconv"
	"strings"
	"testing"
	"time"
)

// The origins the app downloads from: the site's and the Android WebView's.
const (
	testOrigin = "https://loxodrome.fr"
	testShell  = "https://localhost"
)

// remoteOpts suits seq(1, 20), which spans zooms 1 and 2.
var remoteOpts = Options{TileType: TileTypeWebP, Bounds: testOpts.Bounds, Center: testOpts.Center, CenterZoom: 1}

// route mimics the chart worker's archive route over an archive held in
// memory: Origin gate for the app's two origins, a preflight allowing
// Range, HEAD with size and ETag, single bytes=N- or N-M ranges, exposed
// headers. A nil archive answers 404. broken leaves out the ETag and the
// preflight's Range, answers a foreign Origin and drops the exposed
// headers.
func route(t *testing.T, archive []byte, broken bool) *httptest.Server {
	t.Helper()
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		origin := r.Header.Get("Origin")
		if origin != testOrigin && origin != testShell && !broken {
			http.Error(w, "forbidden", http.StatusForbidden)
			return
		}
		h := w.Header()
		h.Set("Access-Control-Allow-Origin", origin)
		if r.Method == http.MethodOptions {
			if !broken {
				h.Set("Access-Control-Allow-Headers", "Range")
			}
			w.WriteHeader(http.StatusNoContent)
			return
		}
		if archive == nil {
			http.Error(w, "archive not found in R2", http.StatusNotFound)
			return
		}
		h.Set("Accept-Ranges", "bytes")
		if !broken {
			h.Set("Access-Control-Expose-Headers", "ETag, Content-Range, Accept-Ranges, Content-Length")
			h.Set("ETag", `"abc-3"`)
		}
		size := int64(len(archive))
		rng := r.Header.Get("Range")
		if rng == "" {
			h.Set("Content-Length", strconv.FormatInt(size, 10))
			if r.Method == http.MethodGet {
				_, _ = w.Write(archive)
			}
			return
		}
		spec := strings.TrimPrefix(rng, "bytes=")
		from, to, _ := strings.Cut(spec, "-")
		start, _ := strconv.ParseInt(from, 10, 64)
		end := size - 1
		if to != "" {
			end, _ = strconv.ParseInt(to, 10, 64)
		}
		end = min(end, size-1)
		h.Set("Content-Range", fmt.Sprintf("bytes %d-%d/%d", start, end, size))
		h.Set("Content-Length", strconv.FormatInt(end-start+1, 10))
		w.WriteHeader(http.StatusPartialContent)
		_, _ = w.Write(archive[start : end+1])
	}))
	t.Cleanup(srv.Close)
	return srv
}

func TestRemoteOpenReadsByRanges(t *testing.T) {
	_, b, h := archive(t, remoteOpts, seq(1, 20), func(id uint64) []byte { return []byte{byte(id), 1, 2} })
	srv := route(t, b, false)
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()
	rd, size, err := Remote{URL: srv.URL, Origin: testOrigin}.Open(ctx)
	if err != nil {
		t.Fatal(err)
	}
	if size != int64(len(b)) {
		t.Errorf("Open size = %d, want %d", size, len(b))
	}
	if got := rd.Header(); got.TileEntries != h.TileEntries || got.AddressedTiles != h.AddressedTiles {
		t.Errorf("Open header = %+v, want the written %+v", got, h)
	}
	var meta struct {
		Version string `json:"version"`
	}
	if err := rd.Metadata(&meta); err != nil || meta.Version != "2026-10-01" {
		t.Errorf("Metadata = %+v, %v", meta, err)
	}
	z, x, y := IDToZxy(7)
	if got, err := rd.Get(z, x, y); err != nil || string(got) != "\x07\x01\x02" {
		t.Errorf("Get(%d, %d, %d) = %q, %v", z, x, y, got, err)
	}
}

func TestRemoteOpenNotPublished(t *testing.T) {
	srv := route(t, nil, false)
	_, _, err := Remote{URL: srv.URL, Origin: testOrigin}.Open(context.Background())
	if !errors.Is(err, ErrNotPublished) {
		t.Errorf("Open of a 404 = %v, want ErrNotPublished", err)
	}
}

func TestRemoteCheckRoute(t *testing.T) {
	_, b, _ := archive(t, remoteOpts, seq(1, 20), func(id uint64) []byte { return []byte{byte(id)} })
	ctx := context.Background()
	good := Remote{URL: route(t, b, false).URL, Origin: testOrigin}
	problems, err := good.CheckRoute(ctx, int64(len(b)), testOrigin, testShell)
	if err != nil || len(problems) != 0 {
		t.Errorf("CheckRoute(served) = %q, %v, want no problem", problems, err)
	}
	// Any size, as for an edition the build left as it was.
	problems, err = good.CheckRoute(ctx, 0, testOrigin, testShell)
	if err != nil || len(problems) != 0 {
		t.Errorf("CheckRoute(any size) = %q, %v, want no problem", problems, err)
	}
	// A size other than the one served is a problem of its own.
	problems, _ = good.CheckRoute(ctx, int64(len(b))+1)
	if len(problems) == 0 {
		t.Error("CheckRoute(wrong size) found no problem")
	}
	// An origin the route refuses, as one dropped from its allow-list.
	problems, _ = good.CheckRoute(ctx, int64(len(b)), testOrigin, "https://other.example")
	if len(problems) != 1 || problems[0] != "https://other.example: HEAD: HTTP 403" {
		t.Errorf("CheckRoute(a refused origin) = %q", problems)
	}
	bad := Remote{URL: route(t, b, true).URL, Origin: testOrigin}
	problems, err = bad.CheckRoute(ctx, int64(len(b)))
	if err != nil {
		t.Fatal(err)
	}
	want := []string{
		testOrigin + ": no ETag",
		testOrigin + ": ETag not exposed",
		testOrigin + ": Content-Range not exposed",
		testOrigin + ": preflight: HTTP 204, Access-Control-Allow-Headers \"\"",
		"a foreign Origin got HTTP 200, want 403",
	}
	for _, w := range want {
		found := false
		for _, p := range problems {
			found = found || p == w
		}
		if !found {
			t.Errorf("CheckRoute(broken) = %q, missing %q", problems, w)
		}
	}
}

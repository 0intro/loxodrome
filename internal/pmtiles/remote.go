package pmtiles

import (
	"context"
	"errors"
	"fmt"
	"io"
	"net/http"
	"strconv"
	"strings"
)

// ErrNotPublished reports that the server holds no archive at the URL: it
// answered 404.
var ErrNotPublished = errors.New("pmtiles: not published")

// A Remote is an archive published behind a server that answers HEAD and
// single byte ranges, as the chart worker's archive routes do. Origin and
// UserAgent go with every request: the worker serves archives to the app's
// origin alone. A nil Client is http.DefaultClient.
type Remote struct {
	URL       string
	Origin    string
	UserAgent string
	Client    *http.Client
}

// do sends method to the archive with the request headers hdr, and the
// User-Agent.
func (r Remote) do(ctx context.Context, method string, hdr http.Header) (*http.Response, error) {
	req, err := http.NewRequestWithContext(ctx, method, r.URL, nil)
	if err != nil {
		return nil, err
	}
	for k, v := range hdr {
		req.Header[k] = v
	}
	if r.UserAgent != "" {
		req.Header.Set("User-Agent", r.UserAgent)
	}
	c := r.Client
	if c == nil {
		c = http.DefaultClient
	}
	return c.Do(req)
}

// Open reads the archive's size with a HEAD and returns a Reader whose reads
// are range requests, and the size. It returns ErrNotPublished when the
// server answers 404.
func (r Remote) Open(ctx context.Context) (*Reader, int64, error) {
	res, err := r.do(ctx, http.MethodHead, http.Header{"Origin": {r.Origin}})
	if err != nil {
		return nil, 0, err
	}
	res.Body.Close()
	if res.StatusCode == http.StatusNotFound {
		return nil, 0, ErrNotPublished
	}
	if res.StatusCode != http.StatusOK {
		return nil, 0, fmt.Errorf("pmtiles: HEAD %s: HTTP %d", r.URL, res.StatusCode)
	}
	size, err := strconv.ParseInt(res.Header.Get("Content-Length"), 10, 64)
	if err != nil || size <= 0 {
		return nil, 0, fmt.Errorf("pmtiles: HEAD %s: no Content-Length", r.URL)
	}
	rd, err := Open(&rangeReader{ctx: ctx, r: r}, size)
	if err != nil {
		return nil, 0, err
	}
	return rd, size, nil
}

// rangeReader reads a Remote with one range request per ReadAt.
type rangeReader struct {
	ctx context.Context
	r   Remote
}

func (h *rangeReader) ReadAt(p []byte, off int64) (int, error) {
	res, err := h.r.do(h.ctx, http.MethodGet, http.Header{
		"Origin": {h.r.Origin},
		"Range":  {fmt.Sprintf("bytes=%d-%d", off, off+int64(len(p))-1)},
	})
	if err != nil {
		return 0, err
	}
	defer res.Body.Close()
	if res.StatusCode != http.StatusPartialContent {
		return 0, fmt.Errorf("pmtiles: range %d+%d: HTTP %d", off, len(p), res.StatusCode)
	}
	return io.ReadFull(res.Body, p)
}

// CheckRoute checks what the app's downloader needs of the route serving an
// archive, for each origin it downloads from (r.Origin when none is given):
// a HEAD of size bytes (of any size when size is 0) with an ETag, CORS for
// that origin with ETag and Content-Range exposed, a preflight allowing a
// Range, and a range answered 206 with its Content-Range and the HEAD's
// ETag. And a foreign origin is refused with 403. It returns the problems
// found, each naming its origin, empty for a route that serves the archive
// as it should.
func (r Remote) CheckRoute(ctx context.Context, size int64, origins ...string) ([]string, error) {
	if len(origins) == 0 {
		origins = []string{r.Origin}
	}
	probe := func(method string, hdr http.Header) (*http.Response, error) {
		res, err := r.do(ctx, method, hdr)
		if err != nil {
			return nil, err
		}
		res.Body.Close()
		return res, nil
	}
	var problems []string
	for _, o := range origins {
		bad := func(format string, args ...any) {
			problems = append(problems, o+": "+fmt.Sprintf(format, args...))
		}
		head, err := probe(http.MethodHead, http.Header{"Origin": {o}})
		if err != nil {
			return nil, err
		}
		if head.StatusCode != http.StatusOK {
			bad("HEAD: HTTP %d", head.StatusCode)
			continue
		}
		n := size
		if n <= 0 {
			n, _ = strconv.ParseInt(head.Header.Get("Content-Length"), 10, 64)
		}
		if got := head.Header.Get("Content-Length"); got != strconv.FormatInt(n, 10) || n < 16 {
			bad("Content-Length %q, want %d", got, n)
			continue
		}
		etag := head.Header.Get("ETag")
		if etag == "" {
			bad("no ETag")
		}
		if got := head.Header.Get("Access-Control-Allow-Origin"); got != o {
			bad("Access-Control-Allow-Origin %q", got)
		}
		exposed := strings.ToLower(head.Header.Get("Access-Control-Expose-Headers"))
		for _, h := range []string{"ETag", "Content-Range"} {
			if !strings.Contains(exposed, strings.ToLower(h)) {
				bad("%s not exposed", h)
			}
		}
		pre, err := probe(http.MethodOptions, http.Header{
			"Origin":                         {o},
			"Access-Control-Request-Method":  {http.MethodGet},
			"Access-Control-Request-Headers": {"range"},
		})
		if err != nil {
			return nil, err
		}
		if pre.StatusCode/100 != 2 || pre.Header.Get("Access-Control-Allow-Origin") != o ||
			!strings.Contains(strings.ToLower(pre.Header.Get("Access-Control-Allow-Headers")), "range") {
			bad("preflight: HTTP %d, Access-Control-Allow-Headers %q", pre.StatusCode, pre.Header.Get("Access-Control-Allow-Headers"))
		}
		tail, err := probe(http.MethodGet, http.Header{"Origin": {o}, "Range": {fmt.Sprintf("bytes=%d-", n-16)}})
		if err != nil {
			return nil, err
		}
		if tail.StatusCode != http.StatusPartialContent ||
			tail.Header.Get("Content-Range") != fmt.Sprintf("bytes %d-%d/%d", n-16, n-1, n) {
			bad("range: HTTP %d, Content-Range %q", tail.StatusCode, tail.Header.Get("Content-Range"))
		}
		if got := tail.Header.Get("ETag"); got != etag {
			bad("range: ETag %q, the HEAD's %q", got, etag)
		}
		if got := tail.Header.Get("Access-Control-Allow-Origin"); got != o {
			bad("range: Access-Control-Allow-Origin %q", got)
		}
	}
	foreign, err := probe(http.MethodHead, http.Header{"Origin": {"https://example.org"}})
	if err != nil {
		return nil, err
	}
	if foreign.StatusCode != http.StatusForbidden {
		problems = append(problems, fmt.Sprintf("a foreign Origin got HTTP %d, want 403", foreign.StatusCode))
	}
	return problems, nil
}

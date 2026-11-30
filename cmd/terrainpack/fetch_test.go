package main

import (
	"bytes"
	"context"
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"
	"time"
)

// A reply is one answer of the worker: a status, and for a 200 its body.
type reply struct {
	code int
	body []byte
}

// replying serves every request with the next of replies, the last
// repeating, and counts the requests.
func replying(t *testing.T, replies ...reply) (*fetcher, *atomic.Int64) {
	t.Helper()
	var n atomic.Int64
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		i := int(n.Add(1)) - 1
		if r.Header.Get("Origin") != appOrigin || r.Header.Get("User-Agent") != userAgent {
			w.WriteHeader(http.StatusForbidden)
			return
		}
		rp := replies[min(i, len(replies)-1)]
		w.WriteHeader(rp.code)
		_, _ = w.Write(rp.body)
	}))
	t.Cleanup(srv.Close)
	f := newFetcher(srv.URL)
	f.pause = func(int) time.Duration { return 0 }
	return f, &n
}

var asked = tile{12, 1, 2}

func TestFetchAnswers(t *testing.T) {
	want := encodeTile(t, asked, 0, 0)
	f, _ := replying(t, reply{http.StatusOK, want})
	if b, err := f.get(context.Background(), asked); err != nil || !bytes.Equal(b, want) {
		t.Errorf("get on a 200 = %d bytes, %v, want the tile", len(b), err)
	}
	f, _ = replying(t, reply{code: http.StatusNoContent})
	if b, err := f.get(context.Background(), asked); err != nil || b != nil {
		t.Errorf("get on a 204 = %q, %v, want nil, nil", b, err)
	}
}

func TestFetchRetries(t *testing.T) {
	want := encodeTile(t, asked, 0, 0)
	f, n := replying(t,
		reply{code: http.StatusServiceUnavailable},
		reply{code: http.StatusTooManyRequests},
		// A body cut short, and one that is no tile: an edge answering
		// badly once, asked again.
		reply{http.StatusOK, want[:len(want)/2]},
		reply{http.StatusOK, []byte("<html>a portal</html>")},
		reply{http.StatusOK, want},
	)
	if b, err := f.get(context.Background(), asked); err != nil || !bytes.Equal(b, want) {
		t.Errorf("get after four bad answers = %d bytes, %v, want the tile", len(b), err)
	}
	if n.Load() != 5 {
		t.Errorf("asked %d times, want 5", n.Load())
	}
}

func TestFetchGivesUp(t *testing.T) {
	for _, c := range []struct {
		name string
		rp   reply
		want string
	}{
		{"a 500 that never ends", reply{code: http.StatusInternalServerError}, "tile 12/1/2: 6 tries: HTTP 500"},
		{"bytes naming another tile", reply{http.StatusOK, encodeTile(t, tile{12, 1, 3}, 0, 0)}, "tile 12/1/2: 6 tries: the bytes name 12/1/3"},
	} {
		f, n := replying(t, c.rp)
		_, err := f.get(context.Background(), asked)
		if err == nil || err.Error() != c.want {
			t.Errorf("%s: get = %v, want %q", c.name, err, c.want)
		}
		if n.Load() != tries {
			t.Errorf("%s: asked %d times, want %d", c.name, n.Load(), tries)
		}
	}
}

func TestFetchStopsAtAFinalAnswer(t *testing.T) {
	for _, code := range []int{http.StatusForbidden, http.StatusNotFound} {
		f, n := replying(t, reply{code: code})
		_, err := f.get(context.Background(), asked)
		var final *errStatus
		if !errors.As(err, &final) || final.code != code {
			t.Errorf("get on a %d = %v, want a final answer", code, err)
		}
		if err != nil && strings.Count(err.Error(), "12/1/2") != 1 {
			t.Errorf("get on a %d = %q, want the address once", code, err)
		}
		if n.Load() != 1 {
			t.Errorf("asked %d times on a %d, want 1", n.Load(), code)
		}
	}
}

// A context cancelled before or as the fetch starts, as a Ctrl-C during the
// previous region's read-back leaves it, ends the fetch: the feeder may
// stop before its first token, and nothing may wait on one.
func TestFetchInOrderEndsWhenCancelled(t *testing.T) {
	f, _ := replying(t, reply{code: http.StatusNoContent})
	addrs := make([]tile, 40)
	for i := range addrs {
		addrs[i] = tile{12, uint32(i), 2}
	}
	for range 200 {
		ctx, cancel := context.WithCancel(context.Background())
		cancel()
		done := make(chan error, 1)
		go func() { done <- fetchInOrder(ctx, f, addrs, 4, func(int, []byte) error { return nil }) }()
		select {
		case err := <-done:
			if !errors.Is(err, context.Canceled) {
				t.Fatalf("fetchInOrder(cancelled) = %v, want context.Canceled", err)
			}
		case <-time.After(5 * time.Second):
			t.Fatal("fetchInOrder(cancelled) never returned")
		}
	}
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	if _, err := build(ctx, f, region{ID: "mini"}, &manifest{}, t.TempDir(), "2026-11-29", 4); !errors.Is(err, context.Canceled) {
		t.Errorf("build(cancelled) = %v, want context.Canceled", err)
	}
}

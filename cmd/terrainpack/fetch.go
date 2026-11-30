// fetch.go reads one tile of the published mosaic, as the app reads it.

package main

import (
	"context"
	"errors"
	"fmt"
	"io"
	"net/http"
	"strconv"
	"time"

	"github.com/0intro/loxodrome/internal/terrain"
)

const (
	// appOrigin is the Origin the chart worker serves the app, and
	// shellOrigin the Android application's WebView, which downloads the
	// packs.
	appOrigin   = "https://loxodrome.fr"
	shellOrigin = "https://localhost"
	userAgent   = "Loxodrome-terrainpack/1 (+https://loxodrome.fr; https://github.com/0intro/loxodrome)"
	// tries is how many times one tile is asked before the build gives up.
	tries = 6
)

// A fetcher asks the worker for tiles. pause is the wait before try n
// (from 1), a variable so the tests run without waiting.
type fetcher struct {
	base   string
	client *http.Client
	pause  func(n int) time.Duration
}

func newFetcher(base string) *fetcher {
	return &fetcher{
		base:   base,
		client: &http.Client{Timeout: time.Minute},
		pause:  func(n int) time.Duration { return time.Duration(1<<n) * time.Second },
	}
}

// errStatus is a final answer, a status a retry would only repeat (a
// refused Origin, an unknown route).
type errStatus struct {
	code int
}

func (e *errStatus) Error() string {
	return fmt.Sprintf("HTTP %d", e.code)
}

// get returns the tile's bytes as served, or nil when the worker answers
// 204: an address the mosaic leaves empty. A failed request, a 5xx or 429
// answer, and a body that does not decode or names another tile are asked
// again, tries times in all. Any other status is an error at once.
func (f *fetcher) get(ctx context.Context, t tile) ([]byte, error) {
	var last error
	for n := 0; n < tries; n++ {
		if n > 0 {
			select {
			case <-time.After(f.pause(n)):
			case <-ctx.Done():
				return nil, ctx.Err()
			}
		}
		body, err := f.once(ctx, t)
		if err == nil {
			return body, nil
		}
		if ctx.Err() != nil {
			return nil, ctx.Err()
		}
		var fatal *errStatus
		if errors.As(err, &fatal) {
			return nil, fmt.Errorf("tile %d/%d/%d: %w", t.z, t.x, t.y, err)
		}
		last = err
	}
	return nil, fmt.Errorf("tile %d/%d/%d: %d tries: %w", t.z, t.x, t.y, tries, last)
}

func (f *fetcher) once(ctx context.Context, t tile) ([]byte, error) {
	u := f.base + "/" + strconv.Itoa(int(t.z)) + "/" + strconv.FormatUint(uint64(t.x), 10) + "/" + strconv.FormatUint(uint64(t.y), 10)
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, u, nil)
	if err != nil {
		return nil, err
	}
	req.Header.Set("Origin", appOrigin)
	req.Header.Set("User-Agent", userAgent)
	res, err := f.client.Do(req)
	if err != nil {
		return nil, err
	}
	defer res.Body.Close()
	switch {
	case res.StatusCode == http.StatusOK:
		body, err := io.ReadAll(io.LimitReader(res.Body, terrain.MaxCompressedBytes+1))
		if err != nil {
			return nil, err
		}
		if len(body) == 0 || len(body) > terrain.MaxCompressedBytes {
			return nil, fmt.Errorf("%d bytes", len(body))
		}
		// Decoded here, in the workers: a tile is written only when it
		// decodes and names its own address.
		dec, err := terrain.Decode(body)
		if err != nil {
			return nil, err
		}
		if dec.Z != int(t.z) || dec.X != int(t.x) || dec.Y != int(t.y) {
			return nil, fmt.Errorf("the bytes name %d/%d/%d", dec.Z, dec.X, dec.Y)
		}
		return body, nil
	case res.StatusCode == http.StatusNoContent:
		return nil, nil
	case res.StatusCode == http.StatusTooManyRequests || res.StatusCode >= 500:
		return nil, fmt.Errorf("HTTP %d", res.StatusCode)
	}
	return nil, &errStatus{res.StatusCode}
}

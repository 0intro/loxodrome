// previous.go compares a new edition with the one already published, and
// checks the published route once an upload is done.
//
// The decision is made against what pilots are actually being served,
// read with range requests through the chart worker, never against a note
// kept by the build: the Actions cache that would hold one is evicted after
// a week unread, and a quarterly job would always find it gone.

package main

import (
	"context"
	"fmt"
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/0intro/loxodrome/internal/pmtiles"
)

// appOrigin is the Origin the chart worker serves archives to, and
// shellOrigin the Android application's WebView, which downloads them.
const (
	appOrigin   = "https://loxodrome.fr"
	shellOrigin = "https://localhost"
)

// regressionFloor is how much of an edition's tiles a zoom may lose before
// the new one is refused. A partial IGN outage answering 404 for tiles that
// exist would otherwise ship a map with holes as an update.
const regressionFloor = 0.99

// remote is the published archive at url, asked for as the app asks.
func remote(url string) pmtiles.Remote {
	return pmtiles.Remote{URL: url, Origin: appOrigin, UserAgent: userAgent, Client: &http.Client{Timeout: 2 * time.Minute}}
}

// published is what the decision needs to know of the served edition.
type published struct {
	Version string
	Digest  string
	Tiles   map[string]int
	Bytes   int64
}

// readPublished reads the served edition's metadata, or
// pmtiles.ErrNotPublished.
func readPublished(ctx context.Context, url string) (*published, error) {
	rd, size, err := remote(url).Open(ctx)
	if err != nil {
		return nil, err
	}
	var meta struct {
		Version string         `json:"version"`
		Digest  string         `json:"loxodrome:digest"`
		Tiles   map[string]int `json:"loxodrome:tiles"`
	}
	if err := rd.Metadata(&meta); err != nil {
		return nil, err
	}
	return &published{Version: meta.Version, Digest: meta.Digest, Tiles: meta.Tiles, Bytes: size}, nil
}

// decide says whether rep should replace prev (nil when nothing is
// published). It returns "upload" or "skip", or an error refusing an edition
// that lost tiles, unless force.
func decide(prev *published, rep *report, force bool) (string, string, error) {
	if prev == nil {
		return "upload", "first edition", nil
	}
	if prev.Digest == rep.Digest && !force {
		return "skip", "the published edition of " + prev.Version + " shows the same tiles", nil
	}
	for z, before := range prev.Tiles {
		n, err := strconv.Atoi(z)
		if err != nil || n < 8 || before == 0 {
			continue
		}
		after := rep.PerZoom[z]
		if float64(after) < float64(before)*regressionFloor && !force {
			return "", "", fmt.Errorf("zoom %s holds %d tiles where the published edition holds %d: refusing (an IGN outage answering 404?); -force overrides", z, after, before)
		}
	}
	if prev.Digest == rep.Digest {
		return "upload", "forced", nil
	}
	return "upload", "the tiles changed since the edition of " + prev.Version, nil
}

// checkPublished checks the served route after an upload: what the app's
// downloader needs (pmtiles.Remote.CheckRoute), and that the served edition
// is the one just built.
func checkPublished(ctx context.Context, url string, want *report) error {
	problems, err := remote(url).CheckRoute(ctx, want.Bytes, appOrigin, shellOrigin)
	if err != nil {
		return err
	}
	prev, err := readPublished(ctx, url)
	if err != nil {
		problems = append(problems, err.Error())
	} else if prev.Digest != want.Digest {
		problems = append(problems, fmt.Sprintf("served digest %s, built %s", prev.Digest, want.Digest))
	}
	if len(problems) > 0 {
		return fmt.Errorf("%s: %s", url, strings.Join(problems, "; "))
	}
	return nil
}

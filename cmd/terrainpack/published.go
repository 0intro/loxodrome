// published.go decides each new pack against the edition already served,
// and checks the served route once an upload is done.
//
// The decision reads what pilots are actually served, the archive's own
// metadata by range requests through the chart worker (internal/pmtiles
// Remote), as cmd/planign decides its base map.

package main

import (
	"context"
	"fmt"
	"maps"
	"net/http"
	"slices"
	"strings"
	"time"

	"github.com/0intro/loxodrome/internal/pmtiles"
)

// regressionFloor is how much of a level's tiles a new edition may lose
// before it is refused: a worker answering 204 for tiles the bucket holds
// would otherwise ship a pack with holes as an update.
const regressionFloor = 0.99

// archiveURL is where the chart worker serves a region's pack.
func archiveURL(base, id string) string {
	return strings.TrimRight(base, "/") + "/terrain-" + id + "/archive"
}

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
// published). It returns "upload" or "skip" and why, or an error refusing
// an edition that lost tiles at some level, unless force.
func decide(prev *published, rep *report, force bool) (string, string, error) {
	if prev == nil {
		return "upload", "first edition", nil
	}
	if prev.Digest == rep.Digest && !force {
		return "skip", "the published edition of " + prev.Version + " holds the same tiles", nil
	}
	for _, z := range slices.Sorted(maps.Keys(prev.Tiles)) {
		before, after := prev.Tiles[z], rep.PerZoom[z]
		if before > 0 && float64(after) < float64(before)*regressionFloor && !force {
			return "", "", fmt.Errorf("level %s holds %d tiles where the published edition holds %d: refusing (a worker answering 204 for tiles it holds?), -force overrides", z, after, before)
		}
	}
	if prev.Digest == rep.Digest {
		return "upload", "forced", nil
	}
	return "upload", "the tiles changed since the edition of " + prev.Version, nil
}

// checkPublished checks a region's served pack after an upload: what the
// app's downloader needs, for each origin it downloads from
// (pmtiles.Remote.CheckRoute), and that the served edition holds the tiles
// built. A pack the build skipped is the edition already served, of its
// own size, its digest the build's all the same.
func checkPublished(ctx context.Context, url string, want *report) error {
	size := want.Bytes
	switch want.Decision {
	case "upload":
	case "skip":
		size = 0
	default:
		return fmt.Errorf("%s: the build decided nothing to check against (build with -previous)", url)
	}
	problems, err := remote(url).CheckRoute(ctx, size, appOrigin, shellOrigin)
	if err != nil {
		return fmt.Errorf("%s: %w", url, err)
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

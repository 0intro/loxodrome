// pack.go builds one region's archive from the published tiles and
// reports what it holds.
//
// Tiles are asked several at a time and written in TileID order, as the
// writer requires: a window bounds how far the asking runs ahead of the
// writing, so a 1.5 GB pack passes through memory a few megabytes at a
// time. Every tile is decoded before it is written and must name its own
// address (internal/terrain Decode): bytes served under another key would
// put ground in the wrong place on every phone holding the pack. The
// archive is written beside its name, verified (internal/pmtiles Verify),
// read back tile by tile, and renamed only then.

package main

import (
	"context"
	"crypto/sha256"
	"encoding/binary"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"hash"
	"io"
	"log"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/0intro/loxodrome/internal/pmtiles"
	"github.com/0intro/loxodrome/internal/terrain"
)

const (
	// digestTag opens every digest: changing the digest's own layout
	// changes it.
	digestTag = "loxodrome-terrainpack-digest/1\n"
	// metaRevision is bumped when the archive's descriptive metadata
	// changes (its name, description or attribution), the only metadata
	// the tiles and the cells do not already determine.
	metaRevision = 1
	formatName   = "loxterr1"
)

// archiveName and reportName are a region's files in the output directory.
func archiveName(id string) string { return "terrain-" + id + ".pmtiles" }
func reportName(id string) string  { return "terrain-" + id + ".json" }

// manifest is what a build reads of public/data/terrain.json: the levels
// the mosaic publishes, its edition, and its tiers' credits.
type manifest struct {
	Deepest  uint8  `json:"deepest"`
	Coarsest uint8  `json:"coarsest"`
	Edition  string `json:"edition"`
	Regions  []struct {
		ID          string     `json:"id"`
		Attribution string     `json:"attribution"`
		Bounds      [4]float64 `json:"bounds"`
	} `json:"regions"`
}

func readManifest(path string) (*manifest, error) {
	b, err := os.ReadFile(path)
	if err != nil {
		return nil, err
	}
	var m manifest
	if err := json.Unmarshal(b, &m); err != nil {
		return nil, fmt.Errorf("%s: %w", path, err)
	}
	if m.Coarsest == 0 || m.Deepest < m.Coarsest || m.Coarsest > cellZoom || m.Deepest < cellZoom {
		return nil, fmt.Errorf("%s: levels %d to %d do not hold the complete level %d", path, m.Coarsest, m.Deepest, cellZoom)
	}
	return &m, nil
}

// report is terrain-<id>.json: what was built, and what the decision was.
type report struct {
	Region       string           `json:"region"`
	Version      string           `json:"version"`
	Digest       string           `json:"digest"`
	Bytes        int64            `json:"bytes"`
	SHA256       string           `json:"sha256"`
	Cells        int              `json:"cells"`
	Addresses    int              `json:"addresses"`
	Present      int              `json:"present"`
	Absent       int              `json:"absent"`
	PerZoom      map[string]int   `json:"perZoom"`
	PerZoomBytes map[string]int64 `json:"perZoomBytes"`
	Decision     string           `json:"decision,omitempty"`
	Reason       string           `json:"reason,omitempty"`
}

// contentParams are the parameters that change what a pilot downloads,
// folded into the digest ahead of the tiles.
type contentParams struct {
	Region       string      `json:"region"`
	CellZoom     int         `json:"cellZoom"`
	Cells        [][3]uint32 `json:"cells"`
	MinZoom      int         `json:"minZoom"`
	MaxZoom      int         `json:"maxZoom"`
	Format       string      `json:"format"`
	MetaRevision int         `json:"metaRevision"`
}

// digester names an edition by what it shows: the parameters, then each
// present tile's address and the hash of its PAYLOAD
// (internal/terrain PayloadOf), never its gzip bytes, which Go releases
// have changed for the same ground.
type digester struct {
	h hash.Hash
}

func newDigester(p contentParams) (*digester, error) {
	b, err := json.Marshal(p)
	if err != nil {
		return nil, err
	}
	h := sha256.New()
	h.Write([]byte(digestTag))
	h.Write(b)
	h.Write([]byte{'\n'})
	return &digester{h: h}, nil
}

func (d *digester) add(t tile, payload [sha256.Size]byte) {
	var buf [binary.MaxVarintLen64]byte
	n := binary.PutUvarint(buf[:], t.id())
	d.h.Write(buf[:n])
	d.h.Write(payload[:])
}

func (d *digester) sum() string { return hex.EncodeToString(d.h.Sum(nil)) }

// attribution is the credits of the mosaic's tiers whose bounds meet the
// region, in the manifest's order.
func attribution(r region, m *manifest) string {
	var credits []string
	for _, t := range m.Regions {
		if t.Attribution != "" && r.meets(t.Bounds) {
			credits = append(credits, t.Attribution)
		}
	}
	return strings.Join(credits, "\n")
}

func metadata(r region, m *manifest, version, digest string, rs [][3]uint32, lo, hi uint8, perZoom map[string]int, bounds [4]float64) map[string]any {
	return map[string]any{
		"name":               r.Name + " terrain",
		"description":        "The Loxodrome elevation mosaic over " + r.Name + ", every level the app reads, for flying offline.",
		"attribution":        attribution(r, m),
		"version":            version,
		"type":               "overlay",
		"format":             formatName,
		"minzoom":            int(lo),
		"maxzoom":            int(hi),
		"bounds":             bounds,
		"loxodrome:region":   r.ID,
		"loxodrome:cellZoom": cellZoom,
		"loxodrome:cells":    rs,
		"loxodrome:levels":   []int{int(lo), int(hi)},
		"loxodrome:tiles":    perZoom,
		"loxodrome:digest":   digest,
		"loxodrome:mosaic":   m.Edition,
	}
}

// fetchInOrder asks for addrs with n requests in flight and hands each
// answer to use in order, nil for an address the mosaic leaves empty.
// At most 8n answers wait for use.
func fetchInOrder(ctx context.Context, f *fetcher, addrs []tile, n int, use func(i int, body []byte) error) error {
	ctx, cancel := context.WithCancel(ctx)
	defer cancel()
	type answer struct {
		body []byte
		err  error
	}
	slots := make([]chan answer, len(addrs))
	for i := range slots {
		slots[i] = make(chan answer, 1)
	}
	jobs := make(chan int)
	ahead := make(chan struct{}, 8*n)
	var wg sync.WaitGroup
	for range n {
		wg.Go(func() {
			for i := range jobs {
				body, err := f.get(ctx, addrs[i])
				slots[i] <- answer{body, err}
			}
		})
	}
	go func() {
		defer close(jobs)
		for i := range addrs {
			select {
			case ahead <- struct{}{}:
			case <-ctx.Done():
				return
			}
			select {
			case jobs <- i:
			case <-ctx.Done():
				return
			}
		}
	}()
	var err error
	for i := range addrs {
		var a answer
		select {
		case a = <-slots[i]:
			// The answer's token: the feeder put one in before its job, and a
			// cancelled feeder may never have.
			<-ahead
		case <-ctx.Done():
			a.err = ctx.Err()
		}
		if a.err == nil {
			a.err = use(i, a.body)
		}
		if a.err != nil {
			err = a.err
			break
		}
	}
	cancel()
	wg.Wait()
	return err
}

// build writes outDir/terrain-<id>.pmtiles from the published tiles and
// returns its report, written beside it as terrain-<id>.json.
func build(ctx context.Context, f *fetcher, r region, m *manifest, outDir, version string, concurrency int) (*report, error) {
	if err := ctx.Err(); err != nil {
		return nil, err
	}
	cells := cellsOf(r.Boxes)
	lo, hi := m.Coarsest, m.Deepest
	addrs := addresses(cells, lo, hi)
	rs := runs(cells)
	bounds := cellBounds(cells)

	if err := os.MkdirAll(outDir, 0o755); err != nil {
		return nil, err
	}
	spool, err := os.CreateTemp(outDir, "spool-*")
	if err != nil {
		return nil, err
	}
	defer func() {
		spool.Close()
		os.Remove(spool.Name())
	}()
	dg, err := newDigester(contentParams{
		Region:       r.ID,
		CellZoom:     cellZoom,
		Cells:        rs,
		MinZoom:      int(lo),
		MaxZoom:      int(hi),
		Format:       formatName,
		MetaRevision: metaRevision,
	})
	if err != nil {
		return nil, err
	}
	b0 := r.Boxes[0]
	w := pmtiles.NewWriter(spool, pmtiles.Options{
		TileType:   pmtiles.TileTypeUnknown,
		Bounds:     bounds,
		Center:     [2]float64{(b0[0] + b0[2]) / 2, (b0[1] + b0[3]) / 2},
		CenterZoom: lo,
	})

	rep := &report{
		Region:       r.ID,
		Version:      version,
		Cells:        len(cells),
		Addresses:    len(addrs),
		PerZoom:      map[string]int{},
		PerZoomBytes: map[string]int64{},
	}
	// The hash of each address's bytes as served, zero for an empty one,
	// for the read-back.
	sums := make([][sha256.Size]byte, len(addrs))
	start := time.Now()
	last := start
	var got int64
	err = fetchInOrder(ctx, f, addrs, concurrency, func(i int, body []byte) error {
		t := addrs[i]
		if time.Since(last) > 10*time.Second {
			last = time.Now()
			log.Printf("%s: %d of %d tiles asked, %.0f MB, %s", r.ID, i, len(addrs), float64(got)/1e6, time.Since(start).Round(time.Second))
		}
		if body == nil {
			rep.Absent++
			return nil
		}
		// The fetcher decoded it and checked its address.
		payload, err := terrain.PayloadOf(body)
		if err != nil {
			return fmt.Errorf("tile %d/%d/%d: %w", t.z, t.x, t.y, err)
		}
		dg.add(t, sha256.Sum256(payload))
		sums[i] = sha256.Sum256(body)
		z := strconv.Itoa(int(t.z))
		rep.Present++
		rep.PerZoom[z]++
		rep.PerZoomBytes[z] += int64(len(body))
		got += int64(len(body))
		return w.Add(t.id(), body)
	})
	if err != nil {
		return nil, fmt.Errorf("%s: %w", r.ID, err)
	}
	// A level holding 0 tiles means the worker served an empty mosaic: every
	// level the app reads holds tiles over any region worth a pack.
	for z := lo; z <= hi; z++ {
		if rep.PerZoom[strconv.Itoa(int(z))] == 0 {
			return nil, fmt.Errorf("%s: level %d holds no tile: refusing", r.ID, z)
		}
	}
	rep.Digest = dg.sum()

	part := filepath.Join(outDir, archiveName(r.ID)+".part")
	if err := writePart(part, w, metadata(r, m, version, rep.Digest, rs, lo, hi, rep.PerZoom, bounds), addrs, sums, rep); err != nil {
		// A part that failed is no pack, and it can weigh 1.5 GB.
		os.Remove(part)
		return nil, fmt.Errorf("%s: %w", part, err)
	}
	if err := os.Rename(part, filepath.Join(outDir, archiveName(r.ID))); err != nil {
		return nil, err
	}
	return rep, writeReport(outDir, rep)
}

// writePart writes the archive to part, verifies it, reads every address
// back against what was served, and records its size and SHA-256 in rep.
func writePart(part string, w *pmtiles.Writer, meta map[string]any, addrs []tile, sums [][sha256.Size]byte, rep *report) error {
	out, err := os.Create(part)
	if err != nil {
		return err
	}
	hasher := sha256.New()
	_, err = w.Finish(io.MultiWriter(out, hasher), meta)
	if cerr := out.Close(); err == nil {
		err = cerr
	}
	if err != nil {
		return err
	}
	rep.SHA256 = hex.EncodeToString(hasher.Sum(nil))
	if err := readBack(part, addrs, sums); err != nil {
		return err
	}
	info, err := os.Stat(part)
	if err != nil {
		return err
	}
	rep.Bytes = info.Size()
	return nil
}

// readBack verifies the written archive and compares every address with
// what was served: the same bytes, or empty where the mosaic is.
func readBack(path string, addrs []tile, sums [][sha256.Size]byte) error {
	f, err := os.Open(path)
	if err != nil {
		return err
	}
	defer f.Close()
	info, err := f.Stat()
	if err != nil {
		return err
	}
	rd, err := pmtiles.Open(f, info.Size())
	if err != nil {
		return err
	}
	if err := pmtiles.Verify(rd); err != nil {
		return err
	}
	var zero [sha256.Size]byte
	for i, t := range addrs {
		b, err := rd.Get(t.z, t.x, t.y)
		if err != nil {
			return err
		}
		switch {
		case sums[i] == zero && b != nil:
			return fmt.Errorf("tile %d/%d/%d: held, served empty", t.z, t.x, t.y)
		case sums[i] != zero && (b == nil || sha256.Sum256(b) != sums[i]):
			return fmt.Errorf("tile %d/%d/%d: held bytes differ from those served", t.z, t.x, t.y)
		}
	}
	return nil
}

func writeReport(outDir string, rep *report) error {
	b, err := json.MarshalIndent(rep, "", "  ")
	if err != nil {
		return err
	}
	b = append(b, '\n')
	path := filepath.Join(outDir, reportName(rep.Region))
	tmp := path + ".tmp"
	if err := os.WriteFile(tmp, b, 0o644); err != nil {
		return err
	}
	return os.Rename(tmp, path)
}

func readReport(outDir, id string) (*report, error) {
	b, err := os.ReadFile(filepath.Join(outDir, reportName(id)))
	if err != nil {
		return nil, err
	}
	var rep report
	if err := json.Unmarshal(b, &rep); err != nil {
		return nil, err
	}
	return &rep, nil
}

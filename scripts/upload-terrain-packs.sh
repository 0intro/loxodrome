#!/bin/sh
# Upload the regional terrain packs cmd/terrainpack built and decided to
# send, each as one object at the terrain bucket's root, where the chart
# worker serves it as /terrain-<id>/archive.
#
#   scripts/upload-terrain-packs.sh [--out dir] [--bucket name] [--dry-run]
#
# Reads terrain-<id>.json in dir (local/terrainpack), the report each
# build writes beside its archive, and sends each archive whose decision
# is "upload" once: the SHA-256 of what was sent is kept in
# dir/uploaded/terrain-<id>.sha256, and an archive already sent is
# skipped. A pack sent twice would roll its ETag and announce an update of
# the same tiles to every pilot holding it. For the same reason a pack the
# build skipped stays as served, and a report with no decision (a build
# run without -previous) is refused. Every report is checked, and each
# archive against the SHA-256 its report states, before the first is sent.
#
# At the root of the bucket, never under a prefix: the worker names the
# download after the object's key, and a slash in it would reach the file
# name. The mosaic's tiles live under their levels, 6/ to 12/, so the two
# never meet.
#
# Needs AWS_ACCESS_KEY_ID / AWS_SECRET_ACCESS_KEY for the R2 token scoped to
# the terrain bucket (the mosaic's, scripts/upload-terrain.sh), plus
# CF_ACCOUNT_ID. Node must be on PATH (see .nvmrc), and sha256sum.
set -eu

OUT=local/terrainpack
BUCKET=${TERRAIN_R2_BUCKET:-loxodrome-terrain}
DRY=""

while [ $# -gt 0 ]; do
	case "$1" in
	--out) OUT=$2; shift 2 ;;
	--bucket) BUCKET=$2; shift 2 ;;
	--dry-run) DRY=1; shift ;;
	*) echo "upload-terrain-packs: unknown option $1" >&2; exit 2 ;;
	esac
done

[ -d "$OUT" ] || { echo "upload-terrain-packs: no such directory: $OUT" >&2; exit 1; }
if [ -z "$DRY" ]; then
	: "${CF_ACCOUNT_ID:?set CF_ACCOUNT_ID}"
	: "${AWS_ACCESS_KEY_ID:?set AWS_ACCESS_KEY_ID}"
	: "${AWS_SECRET_ACCESS_KEY:?set AWS_SECRET_ACCESS_KEY}"
fi

# The packs to send, one "name sum" line each, every report checked first.
plan=$(mktemp)
trap 'rm -f "$plan"' EXIT
trap 'exit 1' HUP INT TERM
for report in "$OUT"/terrain-*.json; do
	[ -e "$report" ] || continue
	name=$(basename "$report" .json)
	archive="$OUT/$name.pmtiles"
	fields=$(node -e '
const r = JSON.parse(require("node:fs").readFileSync(process.argv[1], "utf8"));
console.log((r.decision ?? "") + " " + (r.sha256 ?? ""));
' "$report")
	decision=${fields%% *}
	sum=${fields#* }
	case "$decision" in
	upload) ;;
	skip) echo "$name: skipped, the published edition holds the same tiles"; continue ;;
	"") echo "upload-terrain-packs: $report: no decision (build with -previous)" >&2; exit 1 ;;
	*) echo "upload-terrain-packs: $report: decision \"$decision\"" >&2; exit 1 ;;
	esac
	[ -f "$archive" ] || { echo "upload-terrain-packs: no archive at $archive" >&2; exit 1; }
	got=$(sha256sum "$archive" | cut -d' ' -f1)
	if [ "$got" != "$sum" ]; then
		echo "upload-terrain-packs: $archive: SHA-256 $got, its report says $sum" >&2
		exit 1
	fi
	if [ "$(cat "$OUT/uploaded/$name.sha256" 2>/dev/null || true)" = "$sum" ]; then
		echo "$name: already sent"
		continue
	fi
	echo "$name $sum" >> "$plan"
done

sent=0
while read -r name sum; do
	archive="$OUT/$name.pmtiles"
	if [ -n "$DRY" ]; then
		echo "$name: would send $archive ($(wc -c < "$archive") bytes) to s3://$BUCKET/$name.pmtiles"
		continue
	fi
	# --checksum-algorithm CRC32: R2 rejects the CRC64NVME the AWS CLI
	# defaults to.
	aws s3 cp "$archive" "s3://$BUCKET/$name.pmtiles" \
		--endpoint-url "https://$CF_ACCOUNT_ID.r2.cloudflarestorage.com" \
		--content-type application/octet-stream \
		--checksum-algorithm CRC32 \
		--only-show-errors < /dev/null
	mkdir -p "$OUT/uploaded"
	echo "$sum" > "$OUT/uploaded/$name.sha256"
	echo "$name: sent"
	sent=$((sent + 1))
done < "$plan"
[ -n "$DRY" ] || echo "$sent sent; check them: go run ./cmd/terrainpack -check-published https://charts.loxodrome.fr"

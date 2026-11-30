import {
	AEROBATIC_CORRIDOR_WIDTH_M,
	aerobaticCorridorRing,
	parseAerobaticAxis,
} from './aerobatics';
import { classifyObstacle } from './classify';
import { classifyServiceStatus } from './serviceStatus';
import { parseDMSCoordinate } from './coordinates';
import {
	expandArcs,
	isSelfIntersecting,
	makeSimplePolygon,
	normalizePolygonLongitudes,
	tagArcCenter,
} from './geometry';
import {
	computeAirportAnchoredPosition,
	extractAirportAnchor,
	extractRadiusFromText,
} from './radius';
import { fromNotamLimit } from '$lib/vertical/limits';
import type {
	LatLon,
	Notam,
	NotamCoordinate,
	NotamDates,
	NotamSections,
	ParseOptions,
	QualifierLine,
	SectionLetter,
} from './types';

// Area-keyword detection. Translations cover the languages seen in real data.
const lateralLimitsTranslations = [
	'LATERAL\\s+LIMITS?', // English
	'LIMITES?\\s+LATERALES?', // French
	'GRANICE\\s+POZIOME', // Polish
];
const areaTranslations = [
	'AREA', // English
	'SAHA', // Turkish
];
const areaKeywordsPattern = new RegExp(
	'\\b(' +
		lateralLimitsTranslations.join('|') +
		'|' +
		areaTranslations.join('|') +
		'|WI\\s+COORDS?|FLW\\s+COORDS)\\b',
	'i',
);
const areaExclusionPattern = /\bRESTRICTED\s+IN\s+AREA\b/i;
// Two full DMS coords joined by a dash. Each digit group accepts a decimal
// fraction ("025001.90N 1014850.72E"), mirroring the scanner's coordPattern.
const dashConnectedCoordsPattern =
	/\d{4,7}(?:[.,]\d+)?[NS](?:\s+|\s*,\s*)\d{5,8}(?:[.,]\d+)?[EW]\s*[-]\s*\d{4,7}(?:[.,]\d+)?[NS](?:\s+|\s*,\s*)\d{5,8}(?:[.,]\d+)?[EW]/i;

/** Parse NOTAM content into ICAO sections (Q, A, B, C, D, E, F, G). */
export function parseSections(content: string): NotamSections {
	const sections: NotamSections = {};
	// Match ICAO section markers preceded by start-of-string or whitespace, so
	// "2A)" or "(E)" are not false positives. Every source writes Q) to D)
	// before E), so those letters count once and only until E) opens: an
	// enumeration inside E) ("A) FLIGHTS ...", "(CAT D)") is text. F) and G)
	// close the NOTAM and hold a height limit (SFC, GND, UNL, a flight level
	// or a figure), so they count at their last occurrence that opens with
	// one, which an "(AREA F)." or "F) TAXIING ..." inside E) cannot shadow.
	const re = /(?:^|\s)([QABCDEFG])\)/g;
	const limit = /\s*(?:SFC|GND|UNL|FL\s?\d|\d)/y;
	type Marker = { letter: SectionLetter; matchStart: number; contentStart: number };
	const markers: Marker[] = [];
	const closing = new Map<string, Marker>();
	const seen = new Set<string>();
	let m: RegExpExecArray | null;
	while ((m = re.exec(content)) !== null) {
		const marker = {
			letter: m[1] as SectionLetter,
			matchStart: m.index,
			contentStart: m.index + m[0].length,
		};
		if (m[1] === 'F' || m[1] === 'G') {
			limit.lastIndex = marker.contentStart;
			if (limit.test(content)) {
				closing.set(m[1], marker);
			}
			continue;
		}
		if (seen.has(m[1]) || seen.has('E')) {
			continue;
		}
		seen.add(m[1]);
		markers.push(marker);
	}
	markers.push(...closing.values());
	markers.sort((a, b) => a.matchStart - b.matchStart);
	for (let i = 0; i < markers.length; i++) {
		const start = markers[i].contentStart;
		const end =
			i + 1 < markers.length ? markers[i + 1].matchStart : content.length;
		sections[markers[i].letter] = content.substring(start, end).trim();
	}
	return sections;
}

/**
 * Parse a Q) section into a structured qualifier line.
 * Format: FIR / CODE / TRAFFIC / PURPOSE / SCOPE / LOWER/UPPER / COORDINATES
 */
export function parseQualifierLine(qContent: string): QualifierLine | null {
	const fields = qContent.split(/\s*\/\s*/);
	if (fields.length < 8) {
		return null;
	}

	const fir = fields[0];
	const code = fields[1];
	const traffic = fields[2];
	const purpose = fields[3];
	const scope = fields[4];
	// Per ICAO Doc 8126, fields 5 and 6 are 3-digit FL bands. A malformed
	// band degrades to NaN (every reader guards with Number.isFinite)
	// instead of nulling the whole qualifier: FIR, scope, coordinates and
	// radius survive, and the Q-line centre stays available as the
	// last-resort coordinate source, so the NOTAM itself is not dropped.
	const lower = /^\d{3}$/.test(fields[5]) ? parseInt(fields[5], 10) : NaN;
	const upper = /^\d{3}$/.test(fields[6]) ? parseInt(fields[6], 10) : NaN;

	// Coordinate: DDMMN/S DDDMME/W + optional 3-digit radius in NM.
	const coordStr = fields[7];
	const coordMatch = coordStr.match(/^(\d{4})([NS])(\d{5})([EW])(\d{3})?$/i);
	if (!coordMatch) {
		return null;
	}

	const latDeg = parseInt(coordMatch[1].substring(0, 2), 10);
	const latMin = parseInt(coordMatch[1].substring(2, 4), 10);
	const lonDeg = parseInt(coordMatch[3].substring(0, 3), 10);
	const lonMin = parseInt(coordMatch[3].substring(3, 5), 10);

	let lat = latDeg + latMin / 60;
	let lon = lonDeg + lonMin / 60;
	if (coordMatch[2].toUpperCase() === 'S') {
		lat = -lat;
	}
	if (coordMatch[4].toUpperCase() === 'W') {
		lon = -lon;
	}

	const radius = coordMatch[5] ? parseInt(coordMatch[5], 10) : null;

	return { fir, code, traffic, purpose, scope, lower, upper, lat, lon, radius };
}

/** Parse NOTAM validity dates from B)/C) sections or a SOFIA-Briefing DU/AU line. */
export function parseNotamDates(
	sections: NotamSections,
	content: string,
): NotamDates {
	let start: Date | null = null;
	let end: Date | null = null;
	let permanent = false;
	let estimated = false;

	const parseBCDate = (str: string): Date | null => {
		let m = str.match(/(\d{4})-(\d{2})-(\d{2})\s+(\d{2}):(\d{2})/);
		if (m) {
			return new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]));
		}
		m = str.match(/\b(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})\b/);
		if (m) {
			// A two-digit year from 70 on is the last century: VTSN C0493/98,
			// a permanent obstacle, began on 12 February 1998.
			const yy = +m[1];
			return new Date(Date.UTC(yy >= 70 ? 1900 + yy : 2000 + yy, +m[2] - 1, +m[3], +m[4], +m[5]));
		}
		return null;
	};

	if (sections.B) {
		start = parseBCDate(sections.B);
	}
	if (sections.C) {
		if (/\bPERM\b/i.test(sections.C)) {
			permanent = true;
		} else {
			// Item C)'s EST follows the date-time group, written against it
			// ("2609142200EST") as often as after a space.
			const cStr = sections.C.replace(/\s*EST\b/i, '');
			if (cStr !== sections.C) {
				estimated = true;
			}
			end = parseBCDate(cStr);
			// Some publishers (autorouter, a few national AIPs) use a
			// Y2038-style sentinel (2038-01-19 03:14 UTC, INT_MAX
			// seconds since epoch) in place of the literal "PERM"
			// keyword from ICAO Annex 15 Appendix 6. Any C) date in
			// 2038 or later is a sentinel in practice -- the AIRAC
			// cycle horizon is months, not decades -- so collapse it
			// to permanent.
			if (end && end.getUTCFullYear() >= 2038) {
				permanent = true;
				end = null;
				estimated = false;
			}
		}
	}

	// Fall back to a SOFIA-Briefing DU/AU line (format: DD MM YYYY HH:MM).
	if (!start && !end && !permanent) {
		const duMatch = content.match(
			/DU:\s*(\d{2})\s+(\d{2})\s+(\d{4})\s+(\d{2}):(\d{2})/,
		);
		if (duMatch) {
			start = new Date(
				Date.UTC(+duMatch[3], +duMatch[2] - 1, +duMatch[1], +duMatch[4], +duMatch[5]),
			);
		}

		const auMatch = content.match(/AU:\s*(.*?)(?:\n|$)/);
		if (auMatch) {
			const auStr = auMatch[1].trim();
			if (/\bPERM\b/i.test(auStr)) {
				permanent = true;
			} else {
				if (/\bEST\b/i.test(auStr)) {
					estimated = true;
				}
				const m = auStr.match(/(\d{2})\s+(\d{2})\s+(\d{4})\s+(\d{2}):(\d{2})/);
				if (m) {
					end = new Date(
						Date.UTC(+m[3], +m[2] - 1, +m[1], +m[4], +m[5]),
					);
				}
				// Same Y2038-sentinel normalisation as the ICAO C)
				// branch above; SOFIA-Briefing's AU line can also
				// carry the 2038 stand-in for PERM.
				if (end && end.getUTCFullYear() >= 2038) {
					permanent = true;
					end = null;
					estimated = false;
				}
			}
		}
	}

	return { start, end, permanent, estimated };
}

/** Normalise NOTAM whitespace while preserving line structure. */
export function cleanNotamContent(content: string): string {
	return content
		.split('\n')
		.map((line) => line.trim())
		.filter((line) => line.length > 0)
		.join('\n');
}

/**
 * Join lines that split a DMS coordinate across a wrap (French SUP AIP trigger
 * NOTAMs wrap polygons mid-coordinate). Rejoins only when the digits before
 * the break are preceded by a polygon-separator dash and the digits after form
 * a complete lat/lon pair.
 */
export function rejoinSplitCoordLines(text: string): string {
	return text.replace(
		/(-\d{0,6})\n(\d{1,7}[NS])(\s*[,\s]\s*\d{4,8}[EW])/g,
		(m: string, a: string, b: string, c: string) =>
			/^\d{4,7}[NS]$/.test(a.slice(1) + b) ? a + b + c : m,
	);
}

/**
 * The NOTAMR header consumes "<self-id> NOTAMR" but leaves the predecessor id
 * on its own line at the start of the body. Pull it into `replaces` and strip
 * it from the content so fullContent stays clean.
 */
function extractReplaces(
	typeIndicator: string,
	content: string,
): { replaces: string | null; content: string } {
	if (typeIndicator !== 'NOTAMR') {
		return { replaces: null, content };
	}
	const leadMatch = content.match(
		/^\s*((?:[A-Z]{4}[\s-])?[A-Z]\d+\/\d+)\s*(?:\n|$)/,
	);
	if (!leadMatch) {
		return { replaces: null, content };
	}
	return {
		replaces: leadMatch[1].trim(),
		content: content.slice(leadMatch[0].length),
	};
}

/** Area keywords count only when not negated by "RESTRICTED IN AREA". */
function hasAreaKeyword(eContent: string): boolean {
	return areaKeywordsPattern.test(eContent) && !areaExclusionPattern.test(eContent);
}

/**
 * True when the E) section carries one of the cues that licenses coordinate
 * extraction: an explicit PSN / CENTRE marker, obstacle wording or an
 * obstacle Q-code, area keywords, or a dash-connected coordinate pair.
 */
/** A coordinate and, within the same sentence, the radius drawn round it,
 *  on EITHER side: the corpus writes "500336N 0041313E ... RADIUS 400M" and
 *  "RADIUS 3NM AROUND 500739N0094213E" alike, which is why radius.ts reads
 *  both directions too. Bounded to 70 characters and stopped by a full stop
 *  so it reads one statement; newlines are allowed because the
 *  reconstruction wraps a line wherever the briefing did. */
const COORD_SRC = String.raw`\d{4,7}(?:[.,]\d+)?\s*[NS][\s,\-/]*\d{5,8}(?:[.,]\d+)?\s*[EW]`;
const radiusBesideCoordPattern = new RegExp(
	`${COORD_SRC}[^.]{0,70}?\\b(?:RADIUS|RAYON)\\b|\\b(?:RADIUS|RAYON)\\b[^.]{0,70}?${COORD_SRC}`,
	'i',
);

function hasCoordinateExtractionCue(
	eContent: string,
	qSection: string | undefined,
): boolean {
	const hasPsnKeyword = /\bPSN\b/i.test(eContent);
	// CENTRE/CENTRED/CENTREE (British) + CENTER/CENTERED (American).
	const hasCentreKeyword = /\bCENT(?:RE|ER)E?D?\b/i.test(eContent);
	// OBST alone misses the French spelling ("FEUX D'OBSTACLE",
	// "OBSTACLES PERCANT"), and obstacle-LIGHT NOTAMs carry subject OL,
	// not OB: the English world briefing extracted a wind farm's ten
	// turbine positions while the French translation of the same NOTAM
	// (P2092/26) fell back to its Q-line point.
	const hasObstKeyword = /\bOBST(?:ACLES?)?\b/i.test(eContent);
	const hasObstQCode = qSection != null && /\/\s*QO[BL]/.test(qSection);
	// A coordinate with a RADIUS stated beside it is a position: the text has
	// drawn a circle round it, which is the same evidence radius.ts reads to
	// size that circle. Belgium and Germany write their warnings as one line
	// with no marker at all ("MACON 500336N 0041313E MODEL ACFT EVENT RADIUS
	// 400M", "MEEUWEN GRUITRODE PJE 510212N 0053121E RADIUS 04NM"), and
	// without this cue the position AND its radius were both dropped for the
	// Q-line's own centre and its coarse 5 NM disc.
	const hasRadiusBesideCoord = radiusBesideCoordPattern.test(eContent);
	// A labelled POSITION is the PSN the English spells out ("THR 33R
	// POSITION GEO CORRECTION : 433936.72N", D1536/26). The label comes
	// right before the coordinate, as a bare "LOCATED AT POSITION" would
	// read a launch site 490 NM off its Q-line area (LPPP-A0108/26).
	const hasPositionLabel = /\bPOSITION\b[^.\n]{0,30}?[:-]\s*\d{4,8}(?:[.,]\d+)?\s*[NS]/i.test(eContent);
	return (
		hasPsnKeyword ||
		hasPositionLabel ||
		hasCentreKeyword ||
		hasObstKeyword ||
		hasObstQCode ||
		hasRadiusBesideCoord ||
		hasAreaKeyword(eContent) ||
		dashConnectedCoordsPattern.test(eContent)
	);
}

/**
 * When area keywords are present, the extraction zone starts at the first
 * keyword directly followed by coordinates; non-PSN coords before it are
 * skipped.
 */
function areaExtractionStart(eContent: string): number {
	const areaSearchPattern = new RegExp(areaKeywordsPattern.source, 'gi');
	let areaMatch: RegExpExecArray | null;
	while ((areaMatch = areaSearchPattern.exec(eContent)) !== null) {
		const after = eContent.substring(
			areaMatch.index + areaMatch[0].length,
		);
		// A keyword whose coordinate is a PSN names a point, which the scan
		// takes wherever it sits, rather than the zone's first vertex: "AN
		// AREA WI 400M RADIUS CENTERED ON PSN 323309N0351447E" would start
		// the zone after the nine vertices of the area before it
		// (LLLL-C2201/26).
		const m =
			/^(.{0,40}?)(?:\d{4,7}(?:\.\d+)?[NS]\s+\d{5,8}(?:\.\d+)?[EW]|\d{6}[NS]\d{7}[EW])/is.exec(after);
		if (m && !/\b(?:PSN|POSITION)\b[^\n]*$/i.test(m[1])) {
			return areaMatch.index;
		}
	}
	return 0;
}

/** Build a PSN coordinate, attaching the nearby radius when one was found. */
function psnCoordinate(
	coordStr: string,
	pos: LatLon,
	radiusInfo: ReturnType<typeof extractRadiusFromText>,
): NotamCoordinate {
	const coord: NotamCoordinate = {
		original: coordStr.trim(),
		lat: pos.lat,
		lon: pos.lon,
		type: 'psn',
	};
	if (radiusInfo) {
		coord.radius = radiusInfo.radius;
		coord.radiusUnit = radiusInfo.radiusUnit;
	}
	return coord;
}

/** Whether the coordinate of m stands alone after PSN or POSITION: the
 *  keyword on its line, where a dash on to a next coordinate would make it a
 *  vertex of a polygon series instead. The English spells out the POSITION
 *  that the French writes PSN ("THR 33R POSITION GEO CORRECTION :",
 *  D1536/26), and a list of them is a list of points ("PRKG POSITION 1B",
 *  J4661/26). */
function standalonePsn(eContent: string, m: RegExpMatchArray): boolean {
	const index = m.index ?? 0;
	const before = eContent.substring(Math.max(0, index - 30), index);
	const sameLine = before.includes('\n') ? before.substring(before.lastIndexOf('\n') + 1) : before;
	const after = eContent.substring(index + m[0].length);
	return /\b(?:PSN|POSITION)\b/i.test(sameLine) && !/^\s*-\s*\d{4,7}/i.test(after);
}

/**
 * Scan the E) section for coordinates. Standalone PSNs and polygons closed by
 * a repeated coordinate become finished groups; the trailing unclosed
 * coordinates are returned as `open` for the caller to fold in.
 */
function scanCoordinates(
	eContent: string,
	extractionStartIndex: number,
): { groups: NotamCoordinate[][]; open: NotamCoordinate[] } {
	const groups: NotamCoordinate[][] = [];
	const open: NotamCoordinate[] = [];
	const seenPositions = new Set<string>();

	// Coordinate-like patterns in the E) section. The pair separator accepts
	// a SLASH beside the space, comma and dash: the SIA writes an obstacle's
	// position "PSN : 442958.700N / 0044224.902E" (P1801/26 LFLQ, P0464/26
	// LFLP), and without it the whole E) reading is lost and the entry falls
	// back to the Q-line centre, half a mile off the crane it is about.
	// A coordinate may carry hundredths of a second with no decimal point,
	// eight figures of latitude and nine of longitude ("PSN : 43302737N
	// 004593549E", P3052/26, whose English half writes 433027N 0045935E),
	// and thousandths, nine of latitude ("210233068N", B1192/26).
	const coordPattern =
		/(\d{4,9}(?:[.,]\d+)?)\s*([NS])(?:\s+|\s*[,\-/]\s*)?(\d{5,9}(?:[.,]\d+)?)\s*([EW])/gi;
	// A phrase that names the position ("1NM RADIUS CIRCLE CENTRED ON PSN")
	// binds to it when the text gives one PSN alone, or one coordinate alone.
	const positions = [...eContent.matchAll(coordPattern)].filter((m) =>
		parseDMSCoordinate(m[1] + m[2] + ' ' + m[3] + m[4]),
	);
	const solePsn = positions.filter((m) => standalonePsn(eContent, m)).length === 1;
	const soleCoordinate = positions.length === 1;
	let match: RegExpExecArray | null;
	let groupClosed = false;

	while ((match = coordPattern.exec(eContent)) !== null) {
		const coordStr = match[1] + match[2] + ' ' + match[3] + match[4];
		const coords = parseDMSCoordinate(coordStr);
		if (!coords) {
			continue;
		}

		if (standalonePsn(eContent, match)) {
			const radiusInfo = extractRadiusFromText(
				eContent,
				match.index,
				match.index + match[0].length,
				solePsn,
			);
			groups.push([psnCoordinate(coordStr, coords, radiusInfo)]);
			continue;
		}

		// Skip non-PSN coordinates before the area extraction zone.
		if (match.index < extractionStartIndex) {
			continue;
		}

		// Position key for deduplication (~1 m precision).
		const posKey = `${coords.lat.toFixed(6)}_${coords.lon.toFixed(6)}`;

		if (seenPositions.has(posKey)) {
			// A duplicate coordinate signals polygon closure.
			if (!groupClosed && open.length > 0) {
				groups.push([...open]);
				open.length = 0;
				seenPositions.clear();
				groupClosed = true;
			}
		} else {
			groupClosed = false;
			seenPositions.add(posKey);
			const radiusInfo = extractRadiusFromText(
				eContent,
				match.index,
				match.index + match[0].length,
				soleCoordinate,
			);
			const coord = psnCoordinate(coordStr, coords, radiusInfo);
			tagArcCenter(coord, eContent, match.index);
			open.push(coord);
		}
	}

	return { groups, open };
}

/**
 * Fold the trailing unclosed coordinates into the group list. When every one
 * carries a radius (circle centres), emit each as its own group.
 */
function foldOpenGroup(
	groups: NotamCoordinate[][],
	open: NotamCoordinate[],
): void {
	if (open.length === 0) {
		return;
	}
	if (open.length >= 2 && open.every((c) => c.radius != null)) {
		for (const c of open) {
			groups.push([c]);
		}
	} else {
		groups.push(open);
	}
}

/**
 * Drop polygon-shaped groups whose coord sequence is coarsely identical to an
 * earlier group. Only groups of length >= 3 are candidates.
 */
function dropRepeatedPolygons(
	groups: NotamCoordinate[][],
): NotamCoordinate[][] {
	if (groups.length <= 1) {
		return groups;
	}
	const keyOf = (c: LatLon): string =>
		`${c.lat.toFixed(3)}_${c.lon.toFixed(3)}`;
	const seqOf = (g: LatLon[]): string => g.map(keyOf).join('|');
	const seenSeqs = new Set<string>();
	const filtered: NotamCoordinate[][] = [];
	for (const group of groups) {
		if (group.length < 3) {
			filtered.push(group);
			continue;
		}
		const seq = seqOf(group);
		if (seenSeqs.has(seq)) {
			continue;
		}
		seenSeqs.add(seq);
		filtered.push(group);
	}
	return filtered;
}

/** Extract the coordinate groups (PSNs, polygons, circles) from an E) section. */
function collectCoordinateGroups(
	eContent: string | null,
	qSection: string | undefined,
): NotamCoordinate[][] {
	if (!eContent || !hasCoordinateExtractionCue(eContent, qSection)) {
		return [];
	}
	const extractionStartIndex = hasAreaKeyword(eContent)
		? areaExtractionStart(eContent)
		: 0;
	const { groups, open } = scanCoordinates(eContent, extractionStartIndex);
	foldOpenGroup(groups, open);
	return dropRepeatedPolygons(groups);
}

/**
 * Aerobatic ("VOLTIGE") display lines give an axis bearing, a length along it
 * and a centre PSN, but no width. Draw the box as a thin fixed-width corridor
 * rectangle centred on the PSN (the source has no width). Only fires for a
 * voltige NOTAM whose axis + length parse and that extracted exactly one
 * centre coordinate; otherwise the NOTAM is left as a point (e.g. circular
 * voltige with a RAYON, or a SUPPRIMEE notice with only a PSN). Returns true
 * when the centre group was replaced by the corridor ring.
 */
function applyAerobaticCorridor(
	groups: NotamCoordinate[][],
	eContent: string | null,
	obstacleType: ReturnType<typeof classifyObstacle>,
): boolean {
	if (
		!eContent ||
		obstacleType !== 'voltige' ||
		groups.length !== 1 ||
		groups[0].length !== 1
	) {
		return false;
	}
	const axis = parseAerobaticAxis(eContent);
	if (!axis) {
		return false;
	}
	groups[0] = aerobaticCorridorRing(
		groups[0][0],
		axis,
		axis.widthM ?? AEROBATIC_CORRIDOR_WIDTH_M,
	);
	return true;
}

/**
 * Position computed from an "RDL <bearing>/<distance> ARP <ICAO>" spec and
 * the airport lookup, as a one-coordinate group; null when no anchor parses
 * or the airport is unknown, the latter reported through `onUnresolved`.
 */
function airportAnchoredGroup(
	eContent: string | null,
	lookupAirport: ParseOptions['lookupAirport'],
	onUnresolved: ParseOptions['onUnresolvedAnchor'],
): NotamCoordinate[] | null {
	if (!eContent || !lookupAirport) {
		return null;
	}
	const anchor = extractAirportAnchor(eContent);
	if (!anchor) {
		return null;
	}
	const ap = lookupAirport(anchor.ident);
	if (!ap) {
		onUnresolved?.(anchor.ident);
		return null;
	}
	const pos = computeAirportAnchoredPosition(anchor, ap);
	return [
		{
			original: `RDL ${anchor.bearing}/${anchor.distance}${anchor.distanceUnit} ARP ${anchor.ident}`,
			lat: pos.lat,
			lon: pos.lon,
			type: 'psn',
		},
	];
}

/** The Q-line centre point as the last-resort coordinate group. */
function qualifierLineGroup(
	qSection: string,
	qualifier: QualifierLine,
): NotamCoordinate[] {
	return [
		{
			original: qSection.split(/\s*\/\s*/).pop() ?? '',
			lat: qualifier.lat,
			lon: qualifier.lon,
			// Q-line radius is always in NM per ICAO Doc 8126.
			radius: qualifier.radius ?? undefined,
			radiusUnit: qualifier.radius != null ? 'NM' : undefined,
			type: 'qualifierLine',
		},
	];
}

/** ICAO location indicators from the A) section (one or several), each
 *  once: a repeated code is one location, which every consumer (ownership,
 *  the per-ident index) would otherwise count twice and a list keyed on the
 *  code refuse. Compared without case, the first spelling kept. Exported for
 *  the briefing splice (splice.ts), which has to know a NOTAM's location
 *  before deciding whether to parse it at all. */
export function icaoCodesFromA(aSection: string | undefined): string[] {
	if (!aSection) {
		return [];
	}
	const icaoMatch = aSection.match(/([A-Z]{4}(?:\s+[A-Z]{4})*)/i);
	if (!icaoMatch) {
		return [];
	}
	const seen = new Set<string>();
	return icaoMatch[1].split(/\s+/).filter((code) => {
		const k = code.toUpperCase();
		if (seen.has(k)) {
			return false;
		}
		seen.add(k);
		return true;
	});
}

/**
 * A group is drawn as a polygon when the aerobatic-corridor builder made it
 * one, or when the E) text shows area phrasing, a parenthesised closing
 * coordinate, dash-connected coordinate pairs (with enough points), or the
 * ring closes on itself.
 */
function inferIsPolygon(
	groupCoords: NotamCoordinate[],
	eContent: string | null,
	aerobaticCorridor: boolean,
): boolean {
	if (aerobaticCorridor && groupCoords.length >= 3) {
		return true;
	}
	if (groupCoords.length < 3 || !eContent) {
		return false;
	}

	// A parenthesised closing coordinate.
	const hasClosingCoord = /\(\s*\d{4,7}\s*[NS]\s+\d{5,8}\s*[EW]\s*\)/i.test(
		eContent,
	);
	const hasDashConnectedCoords = dashConnectedCoordsPattern.test(eContent);

	// First and last coords match (closed without parentheses). A ring
	// repeats its first vertex after three others at least: three points
	// within 100 m of each other are three obstacles, as the cranes of
	// ORBI-A0870/25 are, rather than a triangle.
	const firstCoord = groupCoords[0];
	const lastCoord = groupCoords[groupCoords.length - 1];
	const isClosed =
		groupCoords.length >= 4 &&
		Math.abs(firstCoord.lat - lastCoord.lat) < 0.001 &&
		Math.abs(firstCoord.lon - lastCoord.lon) < 0.001;

	// A tagged clockwise-arc centre is boundary language by itself: an arc
	// only ever describes a zone's lateral limits, so the group is an area
	// even when the text lacks an area keyword ("ZONE INTERDITE TEMPORAIRE
	// ..." bodies that never say LIMITES LATERALES; without this the arc
	// would also never expand, expandArcs running on polygons only).
	const hasArcCenter = groupCoords.some((c) => c.arcRadius != null);

	return (
		hasAreaKeyword(eContent) ||
		hasClosingCoord ||
		(hasDashConnectedCoords && groupCoords.length >= 4) ||
		isClosed ||
		hasArcCenter
	);
}

/** One NOTAM's stretch of a briefing text, as parseNotams reads it. */
export interface NotamBlock {
	/** The header's id as written: `A1234/26`, `LFFA-A1234/26`, `LFFF A1234/26`. */
	id: string;
	/** The NOTAM / NOTAMN / NOTAMR / NOTAMC indicator, upper case, '' when absent. */
	type: string;
	/** The body after the header, false headers glued back in. */
	content: string;
	/** Where the block sits in the text: from its header's match, the line
	 *  break before it included, to where the next REAL header's match starts
	 *  (or the end). Cutting `text.slice(start, end)` out therefore leaves every
	 *  other block exactly as it was. */
	start: number;
	end: number;
}

/**
 * Split a briefing into its NOTAMs by the NOTAM id pattern: the ONE splitter,
 * shared by parseNotams and by the briefing splice (splice.ts), so what a
 * splice cuts is exactly what a parse reads as one NOTAM. Supports
 * SOFIA-Briefing (LFFF-A1234/25) and autorouter (LFFF A1234/25, A1234/25). The
 * optional NOTAM/NOTAMR/NOTAMN/NOTAMC type indicator is captured so we can
 * distinguish replacement headers ("<self> NOTAMR <other>") and pull the
 * predecessor id off the front of the content cleanly. Text before the first
 * header belongs to no block.
 *
 * False headers are reassembled: bodies routinely carry id-shaped tokens at a
 * line start (checklist entries, REF lists). A candidate is a real header only
 * when a NOTAM type indicator follows or its chunk opens like a NOTAM body (a
 * Q)/A) section, or the SIA DU: validity line); anything else is glued back
 * onto the preceding NOTAM's content, so seenIds can't suppress the genuine
 * NOTAM of that id later in the text.
 */
export function notamBlocks(text: string): NotamBlock[] {
	// Local: matchAll walks the regex's own lastIndex.
	const notamPattern = /(?:^|\n)\s*((?:[A-Z]{4}[\s-])?[A-Z]\d+\/\d+)\s*(NOTAM[NRC]?)?/gi;
	const matches = [...text.matchAll(notamPattern)];
	const blocks: NotamBlock[] = [];
	for (let k = 0; k < matches.length; k++) {
		const m = matches[k];
		const start = m.index ?? 0;
		const chunkEnd = matches[k + 1]?.index ?? text.length;
		const id = m[1].trim();
		const type = (m[2] || '').toUpperCase();
		const chunk = text.slice(start + m[0].length, chunkEnd);
		const isHeader = type !== '' || /^\s*(?:[QA]\)|DU\s*:)/.test(chunk);
		const prev = blocks[blocks.length - 1];
		if (!isHeader && prev) {
			prev.content += '\n' + id + (chunk ? ' ' + chunk : '');
			prev.end = chunkEnd;
		} else {
			blocks.push({ id, type, content: chunk, start, end: chunkEnd });
		}
	}
	return blocks;
}

/**
 * Parse NOTAMs and extract those with coordinates. When opts.lookupAirport is
 * provided, NOTAMs with no DMS coord but an "RDL <bearing>/<distance> ARP
 * <ICAO>" spec gain a position computed from the airport coord, and
 * opts.onUnresolvedAnchor hears each ident the lookup could not place.
 * opts.onUnplaced hears the text of each NOTAM left with no position.
 */
export function parseNotams(text: string, opts: ParseOptions = {}): Notam[] {
	const lookupAirport = opts.lookupAirport;
	const notams: Notam[] = [];
	// id -> the body it was first seen with. The dedupe exists because one
	// source NOTAM recurs across a briefing's groupings and across per-route
	// responses, which is an IDENTICAL repeat. Series+number+year is unique
	// only WITHIN a state, though, and both fetch paths brief an AREA that
	// crosses borders, so a border briefing carries genuinely different
	// NOTAMs under one id (measured over France on 2026-09-18: ten ids, all
	// cross-FIR, two of them dropping a French NOTAM outright, one of which
	// was creating temporary restricted areas). Comparing the body tells the
	// two apart: a repeat collapses, a collision keeps both.
	const seenIds = new Map<string, string>();

	for (const piece of notamBlocks(text)) {
		// A briefing holds the NOTAMs in force, and a NOTAMC cancels one. It
		// carries no C), which would read as an end past every window.
		if (piece.type === 'NOTAMC') {
			continue;
		}
		let notamId = piece.id;
		const body = piece.content.replace(/\s+/g, ' ').trim();
		const prior = seenIds.get(notamId);
		if (prior != null) {
			if (prior === body) {
				continue;
			}
			// A different NOTAM under the same id: qualify it with its own
			// FILING LOCATION, the prefixed form the splitter and relations.ts
			// already read ("LFFA-W2578/25"). Item A) rather than the Q-line
			// FIR, because a number is unique to the office that issued it and
			// the US issues per AERODROME: KGXY and KENV both file A0002/26
			// inside KZDV. The first occurrence keeps the bare id, so an
			// unambiguous briefing is untouched.
			const at = /(?:^|\s)A\)\s*([A-Z]{4})/.exec(piece.content);
			const fir = /(?:^|\s)Q\)\s*([A-Z]{4})/.exec(piece.content);
			const where = at?.[1] ?? fir?.[1] ?? '';
			notamId = where ? `${where}-${piece.id}` : piece.id;
			if (seenIds.has(notamId)) {
				continue;
			}
		}
		seenIds.set(notamId, body);
		const extracted = extractReplaces(piece.type, piece.content);
		const replaces = extracted.replaces;
		let content = extracted.content;

		// NOTAM content ends at an empty line, EXCEPT when a later ICAO
		// section marker shows the text after it still belongs to this NOTAM
		// (real briefings wrap E) coordinate blocks with whitespace-only
		// lines, e.g. WMKK A5568/25's polygon and F)/G) items).
		const emptyLineRe = /\n[^\S\n]*\n/g;
		let cut: RegExpExecArray | null;
		while ((cut = emptyLineRe.exec(content)) !== null) {
			if (!/(?:^|\s)[A-G]\)/.test(content.substring(cut.index + cut[0].length))) {
				content = content.substring(0, cut.index);
				break;
			}
		}

		const sections = parseSections(content);
		const dates = parseNotamDates(sections, content);
		const eContent = sections.E ? rejoinSplitCoordLines(sections.E) : null;
		const qSection = sections.Q;

		// Operational vertical limits from the F)/G) items (OPADD: they take
		// precedence over the coarse Q-line band wherever both exist).
		const fgLower = fromNotamLimit(sections.F ?? null);
		const fgUpper = fromNotamLimit(sections.G ?? null);

		const coordinateGroups = collectCoordinateGroups(eContent, qSection);

		// Parse the Q-line once: the classifier's subject fallback, the qCode
		// on the emit, and the fallback coord source below all read it.
		const qualifier = qSection ? parseQualifierLine(qSection) : null;

		// Coarse activity classification, reused below for the emit and to gate
		// the aerobatic-corridor geometry.
		const obstacleType = classifyObstacle(eContent, qualifier?.code);
		const aerobaticCorridor = applyAerobaticCorridor(
			coordinateGroups,
			eContent,
			obstacleType,
		);

		// Try an airport-anchored position before falling back to the Q-line.
		if (coordinateGroups.length === 0) {
			const anchored = airportAnchoredGroup(eContent, lookupAirport, opts.onUnresolvedAnchor);
			if (anchored) {
				coordinateGroups.push(anchored);
			}
		}

		// Use qualifier-line coordinates only if no PSN coordinates were found.
		if (coordinateGroups.length === 0 && qualifier && qSection) {
			coordinateGroups.push(qualifierLineGroup(qSection, qualifier));
		}

		if (coordinateGroups.length === 0) {
			opts.onUnplaced?.(content);
			continue;
		}

		const icaoCodes = icaoCodesFromA(sections.A);

		// Emit a NOTAM entry for each coordinate group.
		for (const groupCoords of coordinateGroups) {
			const isPolygon = inferIsPolygon(groupCoords, eContent, aerobaticCorridor);

			let finalCoords =
				isPolygon && isSelfIntersecting(groupCoords)
					? makeSimplePolygon(groupCoords)
					: groupCoords;
			if (isPolygon) {
				finalCoords = expandArcs(finalCoords);
				normalizePolygonLongitudes(finalCoords);
			}
			notams.push({
				id: notamId,
				fullContent: cleanNotamContent(content),
				coordinates: finalCoords,
				icaoCodes: icaoCodes,
				isPolygon: isPolygon,
				startDate: dates.start,
				endDate: dates.end,
				permanent: dates.permanent,
				estimated: dates.estimated,
				qCode: qualifier ? qualifier.code : '',
				obstacleType: obstacleType,
				serviceStatus: classifyServiceStatus(eContent, qualifier ? qualifier.code : ''),
				qualifier: qualifier,
				fgLower: fgLower,
				fgUpper: fgUpper,
				replaces: replaces,
			});
		}
	}

	return notams;
}

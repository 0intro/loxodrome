/* A row's words, cut where a line may break: an ISO date (2026-11-02), a
 * chart's scale (1/500 000, 1/2 000 000), a size or a rate (27 MB,
 * 6.7 MB/s) and a distance (15 NM) each stay on one line, where a narrow
 * column split "1/100" from "000", a date at its hyphen and "27" from "MB".
 * The text is kept exactly as written, only marked. */

/** The tokens kept on one line. */
const WHOLE = /\d{4}-\d{2}-\d{2}|1\/\d{1,3}(?: \d{3})+|\d+(?:\.\d+)? (?:kB|MB|GB)(?:\/s)?|\d+ NM/g;

export interface TextPart {
	text: string;
	whole: boolean;
}

export function keepWhole(text: string): TextPart[] {
	const parts: TextPart[] = [];
	let at = 0;
	for (const m of text.matchAll(WHOLE)) {
		if (m.index > at) {
			parts.push({ text: text.slice(at, m.index), whole: false });
		}
		parts.push({ text: m[0], whole: true });
		at = m.index + m[0].length;
	}
	if (at < text.length) {
		parts.push({ text: text.slice(at), whole: false });
	}
	return parts;
}

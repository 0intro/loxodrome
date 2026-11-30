/* check-site-data.js: check that a site serves datasets this build of the
 * application reads. The Android application takes its datasets from the
 * site, so a release checks the site's /data/manifest.json first: it must
 * state this build's DATA_FORMAT and list every file the application
 * requires. On success it prints the instant the datasets stop being
 * current, an empty line when no sidecar dates them.
 *
 *	node scripts/check-site-data.js [site]
 *
 * The site defaults to https://loxodrome.fr. */

import { DATA_FORMAT, missingFiles } from '../src/lib/data/dataContract.ts';
import { manifestValidUntil, parseManifest } from '../src/lib/data/dataManifest.ts';

const site = (process.argv[2] ?? 'https://loxodrome.fr').replace(/\/+$/, '');

function fail(msg) {
	console.error(`check-site-data.js: ${msg}`);
	process.exit(1);
}

async function json(name) {
	const url = `${site}/data/${name}`;
	let res;
	try {
		res = await fetch(url, { cache: 'no-store' });
	} catch (e) {
		fail(`${url}: ${e instanceof Error ? e.message : String(e)}`);
	}
	if (!res.ok) {
		fail(`${url}: HTTP ${res.status}`);
	}
	try {
		return await res.json();
	} catch (e) {
		fail(`${url}: ${e instanceof Error ? e.message : String(e)}`);
	}
}

if (process.argv.length > 3) {
	console.error('usage: check-site-data.js [site]');
	process.exit(2);
}
const doc = await json('manifest.json');
const m = parseManifest(doc);
if (m === 'too-new') {
	fail(`${site}/data/manifest.json: format ${doc.format}, newer than this build's ${DATA_FORMAT}`);
}
if (m === null) {
	fail(`${site}/data/manifest.json: not a manifest`);
}
if (m.format !== DATA_FORMAT) {
	fail(`${site}/data/manifest.json: format ${m.format}, older than this build's ${DATA_FORMAT}`);
}
const index = 'aircraft.meta.json' in m.files ? await json('aircraft.meta.json') : null;
const missing = missingFiles(new Set(Object.keys(m.files)), index);
if (missing.length > 0) {
	fail(`${site}/data/manifest.json: lacks ${missing.join(', ')}`);
}
console.log(manifestValidUntil(m) ?? '');

// The zone NOTAMs of the French FIRs (GET /notam/fr-zones): each of LFBB,
// LFEE, LFFF, LFMM and LFRR paged alone to its stated total, the rows of
// series R and Z kept once, edge-cached for five minutes and handed to the
// client as a no-store copy. The answer says whether every FIR's paging
// read the whole set it stated (complete).

import test from 'node:test';
import assert from 'node:assert/strict';
import {
	ENV,
	NOTAM_URL,
	TOKEN_URL,
	callsWith,
	freshWorker,
	installRecordingCache,
	jsonResponse,
	makeCtx,
	req,
	stubFetch,
	tokenResponse,
} from './helpers.js';

const FIRS = ['LFBB', 'LFEE', 'LFFF', 'LFMM', 'LFRR'];

/** 260 NOTAMs of series R, Z and A under the five FIRs, 120 of them under
 *  LFFF alone, every sixth naming the FIR after its own as well, every
 *  thirtieth a third one: LFFF holds more than a page. */
function zoneSet() {
	return Array.from({ length: 260 }, (_, i) => {
		const k = i < 120 ? 2 : i % 5;
		const itema = [FIRS[k]];
		if (i % 6 === 0) {
			itema.push(FIRS[(k + 1) % 5]);
		}
		if (i % 30 === 0) {
			itema.push(FIRS[(k + 2) % 5]);
		}
		return { id: 1000 + i, series: 'RZA'[i % 3], number: i + 1, year: 26, itema, modified: 1 };
	});
}

/** autorouter as measured on 26 November 2026: a call answers the rows of
 *  `set` naming any code it asks, each once, in the set's order, `limit`
 *  of them from `offset`, its total counting a row once per asked code it
 *  names, and the page past the end `{ total: 0, rows: [] }`. `before` may
 *  change the set ahead of a call, told its codes and offset. */
function autorouter(set, before = () => {}) {
	return (url) => {
		if (url === TOKEN_URL) {
			return tokenResponse('tok-1');
		}
		if (!url.startsWith(NOTAM_URL)) {
			throw new Error('unexpected url ' + url);
		}
		const q = new URL(url).searchParams;
		const codes = JSON.parse(q.get('itemas'));
		const offset = Number(q.get('offset'));
		before({ codes, offset });
		const named = set.filter((r) => r.itema.some((a) => codes.includes(a)));
		const rows = named.slice(offset, offset + Number(q.get('limit')));
		if (rows.length === 0) {
			return jsonResponse(JSON.stringify({ total: 0, rows: [] }));
		}
		const total = named.reduce((n, r) => n + r.itema.filter((a) => codes.includes(a)).length, 0);
		return jsonResponse(JSON.stringify({ total, rows }));
	};
}

const zoneIds = (set) => set.filter((r) => r.series !== 'A').map((r) => r.id).sort((a, b) => a - b);
const idsOf = (body) => body.rows.map((r) => r.id).sort((a, b) => a - b);

/** The worker's log lines while `fn` runs, each parsed. */
async function loggedDuring(fn) {
	const lines = [];
	const realError = console.error;
	console.error = (line) => lines.push(JSON.parse(String(line)));
	try {
		await fn();
	} finally {
		console.error = realError;
	}
	return lines;
}

test('/notam/fr-zones pages each French FIR alone and keeps series R and Z once', async () => {
	const worker = await freshWorker();
	const set = zoneSet();
	const fc = stubFetch(autorouter(set));
	let body;
	const lines = await loggedDuring(async () => {
		const res = await worker.fetch(req('/notam/fr-zones'), ENV, makeCtx());
		assert.equal(res.status, 200);
		body = await res.json();
	});
	assert.equal(body.complete, true);
	assert.deepEqual(body.firs, FIRS);
	assert.deepEqual(idsOf(body), zoneIds(set));
	const calls = callsWith(fc, NOTAM_URL).map((c) => new URL(c.url).searchParams);
	assert.ok(calls.every((q) => JSON.parse(q.get('itemas')).length === 1), 'each call asks one FIR');
	assert.deepEqual([...new Set(calls.map((q) => JSON.parse(q.get('itemas'))[0]))], FIRS);
	// LFFF holds more than a page: its second opens on the first's last row.
	assert.deepEqual(
		calls.filter((q) => q.get('itemas') === '["LFFF"]').map((q) => q.get('offset')),
		['0', '99'],
	);
	assert.equal(callsWith(fc, NOTAM_URL)[0].init.headers.Authorization, 'Bearer tok-1');
	assert.deepEqual(lines, []);
});

test('/notam/fr-zones is kept at the edge for five minutes and handed out no-store', async () => {
	const worker = await freshWorker();
	const store = installRecordingCache();
	const set = zoneSet();
	const fc = stubFetch(autorouter(set));
	const ctx = makeCtx();
	const first = await worker.fetch(req('/notam/fr-zones'), ENV, ctx);
	await Promise.all(ctx.waits);
	assert.equal(first.headers.get('cache-control'), 'no-store');
	assert.equal(first.headers.get('access-control-allow-origin'), 'https://loxodrome.fr');
	assert.equal(store.size, 1);
	const [kept] = [...store.values()];
	assert.equal(kept.headers.get('cache-control'), 'public, max-age=300');
	assert.equal(kept.headers.get('access-control-allow-origin'), null);
	const asked = callsWith(fc, NOTAM_URL).length;
	const second = await worker.fetch(req('/notam/fr-zones'), ENV, makeCtx());
	assert.equal(second.status, 200);
	assert.equal((await second.json()).rows.length, zoneIds(set).length);
	assert.equal(callsWith(fc, NOTAM_URL).length, asked, 'the second reader is served from the edge');
});

test('/notam/fr-zones keeps no failure at the edge', async () => {
	const worker = await freshWorker();
	const store = installRecordingCache();
	stubFetch((url) => (url === TOKEN_URL ? tokenResponse('tok-1') : jsonResponse('{}', 500)));
	const ctx = makeCtx();
	const res = await worker.fetch(req('/notam/fr-zones'), ENV, ctx);
	await Promise.all(ctx.waits);
	assert.equal(res.status, 502);
	assert.equal(store.size, 0);
});

test('/notam/fr-zones says a FIR whose set lost a row between its pages came short, and logs it', async () => {
	// A NOTAM of LFFF's first page is withdrawn before its second: the
	// second opens one row later than the first closed.
	const worker = await freshWorker();
	const set = zoneSet();
	let withdrawn = false;
	stubFetch(
		autorouter(set, ({ codes, offset }) => {
			if (codes[0] === 'LFFF' && offset > 0 && !withdrawn) {
				set.splice(10, 1);
				withdrawn = true;
			}
		}),
	);
	let body;
	const lines = await loggedDuring(async () => {
		body = await (await worker.fetch(req('/notam/fr-zones'), ENV, makeCtx())).json();
	});
	assert.equal(body.complete, false);
	assert.equal(lines.length, 1);
	assert.equal(lines[0].event, 'upstream-incomplete');
	assert.equal(lines[0].route, 'zones');
	assert.deepEqual(
		lines[0].cut.map((c) => [c.fir, c.moved]),
		[['LFFF', true]],
	);
	assert.deepEqual(Object.keys(lines[0].cut[0]).sort(), ['fir', 'moved', 'pages', 'rows', 'total']);
});

test('/notam/fr-zones says a FIR whose set grew at its head came short, holding the repeated row once', async () => {
	// A NOTAM added at the head of LFFF's rows before its second page shifts
	// the first page's last row into the second.
	const worker = await freshWorker();
	const set = zoneSet();
	let added = false;
	stubFetch(
		autorouter(set, ({ codes, offset }) => {
			if (codes[0] === 'LFFF' && offset > 0 && !added) {
				set.unshift({ id: 5000, series: 'R', number: 9000, year: 26, itema: ['LFFF'], modified: 1 });
				added = true;
			}
		}),
	);
	let body;
	await loggedDuring(async () => {
		body = await (await worker.fetch(req('/notam/fr-zones'), ENV, makeCtx())).json();
	});
	assert.equal(body.complete, false);
	const ids = body.rows.map((r) => r.id);
	assert.equal(ids.length, new Set(ids).size, 'each NOTAM once');
});

/** Pages of `count(offset)` rows of series R from `offset` on, the same
 *  rows for every FIR, stating `total` or none. */
function paged(count, total) {
	return (url) => {
		if (url === TOKEN_URL) {
			return tokenResponse('tok-1');
		}
		const offset = Number(new URL(url).searchParams.get('offset'));
		const rows = Array.from({ length: count(offset) }, (_, i) => ({ id: offset + i, series: 'R', number: offset + i, year: 26 }));
		return jsonResponse(JSON.stringify(total === null ? { rows } : { total, rows }));
	};
}

test('/notam/fr-zones says a paging stopped at the cap of a reply stating no total is incomplete', async () => {
	const worker = await freshWorker();
	const fc = stubFetch(paged(() => 100, null));
	let body;
	await loggedDuring(async () => {
		body = await (await worker.fetch(req('/notam/fr-zones'), ENV, makeCtx())).json();
	});
	assert.equal(body.complete, false);
	// 100 rows, then 99 new ones a page, to 1090 of each FIR's.
	assert.equal(callsWith(fc, NOTAM_URL).length, 5 * 11);
});

test('/notam/fr-zones stops a paging at the cap whatever total it states, as incomplete', async () => {
	const worker = await freshWorker();
	const fc = stubFetch(paged(() => 100, 50_000));
	let body;
	await loggedDuring(async () => {
		body = await (await worker.fetch(req('/notam/fr-zones'), ENV, makeCtx())).json();
	});
	assert.equal(body.complete, false);
	assert.equal(callsWith(fc, NOTAM_URL).length, 5 * 11);
});

test('/notam/fr-zones says a FIR whose first page holds no row came short, and logs it', async () => {
	// autorouter states 0 on an empty page whatever its set holds, and
	// R46's programme comes under LFBB alone (Z0080/26).
	const worker = await freshWorker();
	const fine = autorouter(zoneSet());
	stubFetch((url) => {
		if (url.startsWith(NOTAM_URL) && new URL(url).searchParams.get('itemas') === '["LFBB"]') {
			return jsonResponse(JSON.stringify({ total: 0, rows: [] }));
		}
		return fine(url);
	});
	let body;
	const lines = await loggedDuring(async () => {
		body = await (await worker.fetch(req('/notam/fr-zones'), ENV, makeCtx())).json();
	});
	assert.equal(body.complete, false);
	assert.deepEqual(
		lines.map((l) => [l.event, l.cut.map((c) => [c.fir, c.rows, c.total])]),
		[['upstream-incomplete', [['LFBB', 0, 0]]]],
	);
});

test('/notam/fr-zones takes the end of a reply stating no total as the whole', async () => {
	const worker = await freshWorker();
	stubFetch(paged((offset) => Math.max(0, Math.min(100, 150 - offset)), null));
	const body = await (await worker.fetch(req('/notam/fr-zones'), ENV, makeCtx())).json();
	assert.deepEqual([body.rows.length, body.complete], [150, true]);
});

test('/notam/fr-zones says an empty page before the stated total leaves it incomplete', async () => {
	const worker = await freshWorker();
	stubFetch(paged((offset) => (offset === 0 ? 100 : 0), 300));
	let body;
	await loggedDuring(async () => {
		body = await (await worker.fetch(req('/notam/fr-zones'), ENV, makeCtx())).json();
	});
	assert.deepEqual([body.rows.length, body.complete], [100, false]);
});

test('/notam/fr-zones fails on a page that holds no row list', async () => {
	const worker = await freshWorker();
	const set = zoneSet();
	const fine = autorouter(set);
	stubFetch((url) => {
		const offset = url.startsWith(NOTAM_URL) ? Number(new URL(url).searchParams.get('offset')) : 0;
		return offset === 0 ? fine(url) : jsonResponse(JSON.stringify({ error: 'busy' }));
	});
	const res = await worker.fetch(req('/notam/fr-zones'), ENV, makeCtx());
	assert.equal(res.status, 502);
});

test('/notam/fr-zones stamps the answer with the paging start', async () => {
	// Each page takes a minute: the answer is as old as its first page.
	const worker = await freshWorker();
	const realNow = Date.now;
	let clock = Date.UTC(2026, 10, 26, 17, 29);
	const start = clock;
	Date.now = () => clock;
	try {
		const fake = autorouter(zoneSet());
		stubFetch((url) => {
			if (url.startsWith(NOTAM_URL)) {
				clock += 60_000;
			}
			return fake(url);
		});
		const body = await (await worker.fetch(req('/notam/fr-zones'), ENV, makeCtx())).json();
		assert.equal(body.at, start);
	} finally {
		Date.now = realNow;
	}
});

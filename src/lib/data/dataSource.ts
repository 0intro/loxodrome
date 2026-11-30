/* Where a /data/ read goes (docs/data-updates.md, "The read"): the network
 * on the web and in the NOTAM Viewer, and in the Android application the
 * generation its store holds, a source src/main.ts installs before the
 * App's modules evaluate. Every reader of /data/ asks here: fetchData.ts
 * read(), which the loaders share, and the terrain manifest. holdForOffline
 * stays the network's alone, a read the service worker keeps for the web.
 *
 * A leaf, so main.ts may import it statically ahead of the boot sweep. */

/** A source answers a /data/ read as fetch would: a response, a 404 for a
 *  file it does not hold, or a rejection a read takes for a failure worth
 *  asking again. */
export type DataSource = (url: string, init: RequestInit) => Promise<Response>;

let source: DataSource | null = null;

/** Install the source every /data/ read asks, null for the network. */
export function setDataSource(s: DataSource | null): void {
	source = s;
}

/** A /data/ read: the installed source's answer, else the network's. */
export function dataFetch(url: string, init: RequestInit = {}): Promise<Response> {
	return source ? source(url, init) : fetch(url, init);
}

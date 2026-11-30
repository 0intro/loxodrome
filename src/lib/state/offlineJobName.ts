/* What a download is called, the one naming Offline data's rows and the
 * download service's notices share. */

import { nextAiracString } from '$lib/data/airac';
import { baseLayerDef } from '$lib/map/baseLayers';
import { CHART_LAYERS } from '$lib/map/chartOverlays';
import type { JobRef } from '$lib/offline/downloadQueue';
import type { DocPackId } from '$lib/offline/docPacks';
import type { TerrainPackId } from '$lib/offline/terrainPacks';
import { t } from './i18n.svelte';
import type { BaseLayerId } from './layers.svelte';

export function docPackName(id: DocPackId): string {
	if (id === 'fr-vac') {
		return t.offline.docsVac;
	}
	if (id === 'fr-vac-next') {
		return t.offline.docsNextCycle(nextAiracString());
	}
	// A supplement pack names its OWN language, not the preference: a set
	// held in the other language is listed too, and has to say which.
	const lang = id === 'fr-sup-en' ? 'EN' : 'FR';
	return `${t.offline.docsSup} ${t.offline.docsSupLang(lang)}`;
}

export function jobName(ref: JobRef): string {
	switch (ref.kind) {
		case 'chart':
			return CHART_LAYERS.find((d) => d.id === ref.id)?.label ?? ref.id;
		case 'basemap':
			return baseLayerDef(ref.id as BaseLayerId).label;
		case 'doc':
			return docPackName(ref.id as DocPackId);
		case 'terrain':
			return t.offline.terrainSubject;
		case 'terrainpack':
			return t.offline.terrainPacks[ref.id as TerrainPackId].name;
		case 'data':
			return t.offline.dataName;
	}
}

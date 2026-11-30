/* The storage meter's families, in the bar's and the legend's order. Each
 * names its ink, `--store-<family>` in styles/theme.css. */

export const STORE_FAMILIES = ['charts', 'basemap', 'docs', 'terrain', 'data', 'tiles'] as const;

export type StoreFamily = (typeof STORE_FAMILIES)[number];

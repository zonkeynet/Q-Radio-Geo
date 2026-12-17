import { DATA_CHANNEL } from './data-channel.mjs';
import { loadJSON } from './catalog.mjs';
import { t } from './i18n.mjs';
let reader;

export function attachDataset(def, { preserveInactive = false } = {}) {
    if (preserveInactive && !DATA_CHANNEL.enabled) return def;
    const bundled = options => loadJSON(def.dataUrl, undefined, options);
    const load = async (options = {}) => {
        const { datasets } = reader ??= await import('./data-loader.mjs');
        const value = await datasets.load(def.id, { ...options, bundled });
        def.snapshotRefreshDue = datasets.status.get(def.id)?.refreshDue || false;
        return def.prepare(value);
    };
    def.loadItems = load;
    const header = def.headerOf;
    def.headerOf = n => {
        const status = reader?.datasetStatus(def.id), existing = header?.(n);
        return status ? { text: `${existing?.text || def.countOf(n)} · ${status.text}`, stale: status.stale || !!existing?.stale } : existing;
    };
    if (DATA_CHANNEL.enabled) def.live = {
        label: t('data.refresh'), note: t('data.refreshNote'), needsView: false, every: 15 * 60000, slow: true,
        async load(_area, _base, signal) { return { items: await load({ refresh: true, signal }), complete: true }; },
        statusText: () => reader?.datasetStatus(def.id)?.text || ''
    };
    return def;
}

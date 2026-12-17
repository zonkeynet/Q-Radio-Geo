import { DATA_POLICIES, verifyDatasetEnvelope, verifyDatasetBytes } from './data-trust.mjs';
import { IndexedDataCache, MemoryDataCache } from './data-cache.mjs';
import { getJSON } from './net.mjs';
import { DATA_CHANNEL } from './data-channel.mjs';
import { t, date } from './i18n.mjs';

const aborted = signal => { if (signal?.aborted) throw new DOMException('Cancelled', 'AbortError'); };
const highest = (a, b) => !a ? b : !b || a.version >= b.version ? a : b;
// The Android host keeps layer history only by explicit opt-in. A web update cannot override that policy.
export const defaultDataCache = (search = globalThis.location?.search || '') =>
    new URLSearchParams(search).get('app') === '1' ? new MemoryDataCache() : new IndexedDataCache();
export class DatasetLoader {
    constructor({ channel = DATA_CHANNEL, cache = defaultDataCache(), read = getJSON, now = Date.now, subtle = globalThis.crypto?.subtle } = {}) {
        Object.assign(this, { channel, cache, read, now, subtle }); this.memory = new MemoryDataCache(); this.status = new Map(); this.queues = new Map();
    }
    load(id, options) {
        // A refresh and first load of one layer cannot overtake each other in this tab.
        const pending = (this.queues.get(id) || Promise.resolve()).catch(() => {}).then(() => this.run(id, options));
        this.queues.set(id, pending); pending.finally(() => { if (this.queues.get(id) === pending) this.queues.delete(id); }).catch(() => {});
        return pending;
    }
    async run(id, { bundled, refresh = false, signal, onProgress, onRetry } = {}) {
        aborted(signal);
        const policy = DATA_POLICIES[id]; if (!policy) throw Error('data_dataset');
        let stored = {}, persistent = !(this.cache instanceof MemoryDataCache);
        try { stored = await this.cache.read(id); } catch { persistent = false; }
        const memory = await this.memory.read(id), minimum = highest(stored.minimum, memory.minimum);
        const options = { id, keys: this.channel.keys, now: this.now(), minimum, allowExpired: true };
        const receipt = async record => {
            if (!record) return null;
            try {
                const statement = await verifyDatasetEnvelope(record.envelope, options, this.subtle);
                const value = await verifyDatasetBytes(record.bytes, statement, this.subtle);
                return { value, statement };
            } catch { return null; }
        };
        let saved = await receipt(memory.record) || await receipt(stored.record);
        aborted(signal);
        const accept = (snapshot, source, error = null, refreshDue = false) => {
            this.status.set(id, { source, generated: snapshot.statement?.generated_at || snapshot.value.generated_at,
                expires: snapshot.statement?.expires, error, persistent, refreshDue });
            return snapshot.value;
        };
        const active = this.channel.enabled && this.channel.keys.length > 0 && this.subtle;
        if (saved && !refresh && active) return accept(saved, 'verified', null, true);
        let error = active ? null : 'data_channel_inactive';
        if (active) try {
            const base = new URL(this.channel.base);
            if (base.protocol !== 'https:' || base.username || base.password || base.search || base.hash || !base.pathname.endsWith('/')) throw Error('data_channel');
            const init = { credentials: 'omit', cache: 'no-store', referrerPolicy: 'no-referrer', redirect: 'error' };
            const envelope = await this.read(new URL(id + '.sig.json', base), { signal, init, maxBytes: 32768, retries: 1 });
            const statement = await verifyDatasetEnvelope(envelope, { ...options, now: this.now(), allowExpired: false }, this.subtle);
            const bytes = await this.read(new URL(statement.target.name, base), { signal, init, as: 'bytes', maxBytes: statement.target.length, onProgress, onRetry, retries: 1 });
            const value = await verifyDatasetBytes(bytes, statement, this.subtle);
            // A long download over Tor must not promote a receipt which expired in transit.
            await verifyDatasetEnvelope(envelope, { ...options, now: this.now(), allowExpired: false }, this.subtle);
            aborted(signal);
            const record = { envelope, bytes };
            try { await this.cache.write(id, record, statement); }
            catch (e) { if (e.code === 'data_rollback') throw e; persistent = false; }
            await this.memory.write(id, record, statement);
            aborted(signal);
            return accept({ value, statement }, 'verified');
        } catch (e) {
            if (e.name === 'AbortError') throw e;
            error = e.code || 'data_update_failed';
            // A concurrent tab may have committed a newer snapshot after our initial read.
            if (e.code === 'data_rollback') {
                try { stored = await this.cache.read(id); options.minimum = highest(stored.minimum, minimum); saved = await receipt(stored.record); } catch { saved = null; }
            }
        }
        aborted(signal);
        if (saved) return accept(saved, 'verified', error);
        const value = await bundled({ signal, onProgress, onRetry });
        aborted(signal); return accept({ value }, 'bundled', error);
    }
}
export const datasets = new DatasetLoader();
export function datasetStatus(id, loader = datasets) {
    const state = loader.status.get(id); if (!state) return null;
    const generated = Date.parse(state.generated), expiry = Date.parse(state.expires) || generated + DATA_POLICIES[id].hours * 3600000;
    const stale = !Number.isFinite(expiry) || expiry <= loader.now();
    const when = date(state.generated, { dateStyle: 'medium', timeStyle: 'short' }) || t('data.unknown');
    const text = t(state.source === 'bundled' ? 'data.bundled' : stale ? 'data.stale' : 'data.verified', { when })
        + (state.source === 'verified' && state.error ? ' · ' + t('data.retained') : '')
        + (state.source === 'verified' && !state.persistent ? ' · ' + t('data.sessionOnly') : '');
    return { text, stale };
}

// Real WebCrypto + IndexedDB transactions and reloads in a secure localhost browser context.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { randomBytes } from 'node:crypto';
import { resolve } from 'node:path';
import { startServer } from './lib/static_server.mjs';
import { signDataset } from './sign_data.mjs';
const require = createRequire(import.meta.url);
const { chromium } = require(require.resolve('playwright', { paths: [process.cwd(), process.env.CODEX_PRIMARY_RUNTIME_NODE_MODULES].filter(Boolean) }));
const now = Date.now(), key = { type: 'ed25519', private: randomBytes(32).toString('base64') };
function make(at) {
    const bytes = Buffer.from(JSON.stringify({ generated_at: new Date(at).toISOString(), sources: { test: 'fixture' }, items: [{ id: 'a', lat: 1, lng: 2, d: new Date(now - 86400000).toISOString().slice(0, 10) }] }));
    return { ...signDataset(bytes, 'migration', key, { now }), bytes: [...bytes] };
}
const fresh = make(now), old = make(now - 1000), server = await startServer({ root: resolve('.') });
const browser = await chromium.launch({ headless: true, ...(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE } : {}) });
try {
    const page = await browser.newPage();
    await page.route('**/*', route => new URL(route.request().url()).hostname === '127.0.0.1' ? route.continue() : route.abort());
    await page.goto(server.origin + '/app-config.json');
    const first = await page.evaluate(async ({ fresh, old, now }) => {
        const { IndexedDataCache } = await import('/js/data-cache.mjs'), { verifyDatasetEnvelope, verifyDatasetBytes } = await import('/js/data-trust.mjs');
        const cache = new IndexedDataCache(), statement = await verifyDatasetEnvelope(fresh.envelope, { id: 'migration', keys: [fresh.publicKey], now });
        const record = { envelope: fresh.envelope, bytes: Uint8Array.from(fresh.bytes) };
        await verifyDatasetBytes(record.bytes, statement);
        const otherTab = new IndexedDataCache();
        const results = await Promise.allSettled([cache.write('migration', record, statement), otherTab.write('migration', { envelope: old.envelope, bytes: Uint8Array.from(old.bytes) }, old.statement)]);
        const value = await cache.read('migration');
        let rollback; try { await otherTab.write('migration', record, old.statement); } catch (e) { rollback = e.code; }
        return { version: value.minimum.version, rollback, results: results.map(r => r.status) };
    }, { fresh, old, now });
    assert.equal(first.version, now); assert.equal(first.rollback, 'data_rollback');
    await page.reload();
    const reload = await page.evaluate(async ({ fresh, now }) => {
        const { DatasetLoader, datasetStatus } = await import('/js/data-loader.mjs');
        const loader = new DatasetLoader({ channel: { enabled: true, base: 'https://unreachable.invalid/v1/', keys: [fresh.publicKey] }, now: () => now + 337 * 3600000,
            read: async () => { throw Error('offline'); } });
        const data = await loader.load('migration', { refresh: true, bundled: () => { throw Error('must retain cached snapshot'); } });
        return { id: data.items[0].id, status: datasetStatus('migration', loader) };
    }, { fresh, now });
    assert.equal(reload.id, 'a'); assert.equal(reload.status.stale, true);
    console.log(JSON.stringify({ browser: browser.version(), webcrypto: true, indexedDB: true, atomicWatermark: first, reloadOffline: reload }));
} finally { await browser.close(); await server.close(); }

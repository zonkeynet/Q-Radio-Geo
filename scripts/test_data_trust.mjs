import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes, sign, webcrypto } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { loadKey } from './sign_news.mjs';
import { signDataset } from './sign_data.mjs';
import { DATA_TYPE, canonicalData, dataPae, verifyDatasetEnvelope, verifyDatasetBytes } from '../js/data-trust.mjs';
import { MemoryDataCache, CACHE_BUDGET } from '../js/data-cache.mjs';
import { DatasetLoader, datasetStatus, defaultDataCache } from '../js/data-loader.mjs';

const now = Date.parse('2026-12-16T12:00:00Z');
test('Android app mode does not persist viewed layers without a native opt-in contract',()=>{
    assert.ok(defaultDataCache('?app=1&hl=it') instanceof MemoryDataCache);
    assert.ok(!(defaultDataCache('?hl=en') instanceof MemoryDataCache));
});
export const record = { type: 'ed25519', private: randomBytes(32).toString('base64') };
const key = loadKey(record);
export function fixture(at = now, extra = {}) {
    const data = { generated_at: new Date(at).toISOString(), sources: { test: 'fixture' }, items: [{ id: 'a', lat: 1, lng: 2, d: '2026-12-15', dead: 1, miss: 0 }], ...extra };
    const bytes = Buffer.from(JSON.stringify(data));
    return { ...signDataset(bytes, 'migration', record, { now }), bytes, data };
}
const verify = (f, opts = {}) => verifyDatasetEnvelope(f.envelope, { id: 'migration', keys: [f.publicKey], now, ...opts }, webcrypto.subtle);
function resign(f, update, canonical = true) {
    const s = { ...f.statement, ...update }, bytes = Buffer.from(canonical ? canonicalData(s) : JSON.stringify(s, null, 2));
    return { ...f, envelope: { payloadType: DATA_TYPE, payload: bytes.toString('base64'), signatures: [{ keyid: key.keyid, sig: sign(null, dataPae(DATA_TYPE, bytes), key.privateKey).toString('base64') }] } };
}
test('Ed25519 producer and WebCrypto reader verify exact bytes and separate role', async () => {
    const f = fixture(), s = await verify(f);
    assert.deepEqual(await verifyDatasetBytes(f.bytes, s, webcrypto.subtle), f.data);
    await assert.rejects(verify({ ...f, envelope: { ...f.envelope, payloadType: 'application/vnd.qp1ng.globe-news+json' } }), /data_envelope/);
    await assert.rejects(verify(f, { id: 'conflict' }), /data_statement/);
    await assert.rejects(verify(f, { keys: [{ ...f.publicKey, public: '00'.repeat(32) }] }), /data_signature/);
    await assert.rejects(verify(f, { keys: [] }), /data_trust/);
});
test('tampered signatures, payload, length and digest are rejected', async () => {
    const f = fixture();
    await assert.rejects(verify({ ...f, envelope: { ...f.envelope, signatures: [{ keyid: key.keyid, sig: Buffer.alloc(64).toString('base64') }] } }), /data_signature/);
    const bytes = Buffer.from(f.bytes); bytes[2] ^= 1;
    await assert.rejects(verifyDatasetBytes(bytes, f.statement, webcrypto.subtle), /data_hash/);
    await assert.rejects(verifyDatasetBytes(bytes.subarray(1), f.statement, webcrypto.subtle), /data_length/);
    await assert.rejects(verify({ ...f, envelope: { ...f.envelope, payload: f.envelope.payload + '\n' } }), /data_encoding/);
});
test('trusted signatures cannot bypass target paths, bounds, time or canonical schema', async () => {
    const f = fixture();
    for (const target of [{ ...f.statement.target, name: '../migration.json' }, { ...f.statement.target, length: 33 * 1024 * 1024 }])
        await assert.rejects(verify(resign(f, { target })), /data_target/);
    await assert.rejects(verify(resign(f, { version: now + 600000, generated_at: new Date(now + 600000).toISOString() })), /data_time/);
    await assert.rejects(verify(resign(f, { expires: new Date(now + 337 * 3600000).toISOString() })), /data_time/);
    await assert.rejects(verify(resign(f, {}, false)), /data_canonical/);
    await assert.rejects(verify(f, { now: now + 337 * 3600000 }), /data_expired/);
    assert.ok(await verify(f, { now: now + 337 * 3600000, allowExpired: true }));
});
test('rollback and same-version equivocation rejected, identical version accepted', async () => {
    const f = fixture(), minimum = { version: f.statement.version, sha256: f.statement.target.sha256 };
    await verify(f, { minimum });
    await assert.rejects(verify(fixture(now - 1000), { minimum }), /data_rollback/);
    await assert.rejects(verify(fixture(now, { items: [{ id: 'b', lat: 1, lng: 2, d: '2026-12-15' }] }), { minimum }), /data_rollback/);
});
test('signer fails closed and never prints malformed secret contents', () => {
    const secret = 'PRIVATE-KEY-SENTINEL';
    const run = spawnSync(process.execPath, ['scripts/sign_data.mjs', '--id', 'migration', '--in', 'missing', '--out', 'unused'], { encoding: 'utf8', env: { ...process.env, DATA_SIGNING_KEY: secret } });
    assert.equal(run.status, 1); assert.ok(!run.stderr.includes(secret)); assert.match(run.stderr, /No unsigned publication/);
});
test('key setup writes outside Git, prints only public data and refuses overwrites', t => {
    const root = mkdtempSync(join(tmpdir(), 'qglobe-key-')), path = join(root, 'key.json');
    t.after(() => { assert.ok(resolve(root).startsWith(resolve(tmpdir()) + '\\qglobe-key-') || resolve(root).startsWith(resolve(tmpdir()) + '/qglobe-key-')); rmSync(root, { recursive: true, force: true }); });
    const invoke = output => spawnSync(process.execPath, ['scripts/keygen_data.mjs', '--out', output], { encoding: 'utf8' });
    const first = invoke(path); assert.equal(first.status, 0);
    const secret = readFileSync(path, 'utf8'), anchor = JSON.parse(first.stdout);
    assert.deepEqual(Object.keys(anchor).sort(), ['keyid', 'public']); assert.ok(!first.stdout.includes(JSON.parse(secret).private));
    assert.equal(invoke(path).status, 1); assert.equal(readFileSync(path, 'utf8'), secret);
    const forbidden = 'scripts/must-not-write-secret.json'; assert.equal(invoke(forbidden).status, 1); assert.equal(existsSync(forbidden), false);
});
function setup({ cache = new MemoryDataCache(), clock = () => now, request } = {}) {
    let remote = fixture(), calls = 0;
    const loader = new DatasetLoader({ channel: { enabled: true, base: 'https://example.test/v1/', keys: [remote.publicKey] }, cache, now: clock, subtle: webcrypto.subtle,
        read: async (url, opts) => { calls++; if (request) return request(url, opts, remote); return String(url).endsWith('.sig.json') ? remote.envelope : remote.bytes; } });
    return { loader, cache, get calls() { return calls; }, set remote(value) { remote = value; } };
}
const bundled = async () => ({ generated_at: '2025-01-01T00:00:00.000Z', items: [{ id: 'bundled' }] });
test('cache-first is immediate, offline refresh retains verified copy and marks it stale', async () => {
    let offline = false, clock = now;
    const env = setup({ clock: () => clock, request: (_url, opts, f) => { if (offline) throw Error('offline'); return opts.as === 'bytes' ? f.bytes : f.envelope; } });
    await env.loader.load('migration', { bundled });
    const count = env.calls; offline = true; clock += 337 * 3600000;
    const value = await env.loader.load('migration', { bundled });
    assert.equal(env.calls, count); assert.equal(value.items[0].id, 'a'); assert.equal(env.loader.status.get('migration').refreshDue, true);
    await env.loader.load('migration', { bundled, refresh: true });
    assert.equal(datasetStatus('migration', env.loader).stale, true);
    assert.match(datasetStatus('migration', env.loader).text, /last valid copy/);
});
test('bad remote or corrupt cache cannot replace a valid snapshot; bundled fallback is explicit', async () => {
    const env = setup(); await env.loader.load('migration', { bundled });
    env.remote = fixture(now - 1000); await env.loader.load('migration', { bundled, refresh: true });
    assert.equal(env.loader.status.get('migration').error, 'data_rollback');
    const saved = await env.cache.read('migration'); saved.record.bytes[0] ^= 1;
    const fresh = setup({ cache: env.cache, request: () => { throw Error('offline'); } });
    assert.equal((await fresh.loader.load('migration', { bundled })).items[0].id, 'bundled');
    assert.equal(fresh.loader.status.get('migration').source, 'bundled');
});
test('cancellation never becomes an offline fallback, storage failure keeps session verification', async () => {
    const ctrl = new AbortController(); ctrl.abort(); const env = setup();
    await assert.rejects(env.loader.load('migration', { bundled, signal: ctrl.signal }), { name: 'AbortError' });
    assert.equal(env.calls, 0);
    const denied = setup({ cache: { read: async () => { throw Error('denied'); }, write: async () => { throw Error('quota'); } } });
    assert.equal((await denied.loader.load('migration', { bundled })).items[0].id, 'a');
    assert.equal(denied.loader.status.get('migration').persistent, false);
});
test('receipt expiring during download is rejected; disabled channel makes no remote request', async () => {
    let clock = now;
    const env = setup({ clock: () => clock, request: (_url, opts, f) => { if (opts.as === 'bytes') { clock += 337 * 3600000; return f.bytes; } return f.envelope; } });
    assert.equal((await env.loader.load('migration', { bundled })).items[0].id, 'bundled');
    assert.equal(env.loader.status.get('migration').error, 'data_expired');
    env.loader.channel.enabled = false; const calls = env.calls;
    await env.loader.load('migration', { bundled }); assert.equal(env.calls, calls);
});
test('eviction bounds payloads while retaining anti-rollback watermarks', async () => {
    const cache = new MemoryDataCache(), f = fixture();
    await cache.write('migration', { bytes: new Uint8Array(1) }, f.statement);
    await cache.write('conflict', { bytes: new Uint8Array(CACHE_BUDGET) }, { ...f.statement, target: { ...f.statement.target, length: CACHE_BUDGET } });
    assert.equal((await cache.read('migration')).record, undefined);
    assert.equal((await cache.read('migration')).minimum.version, now);
    await assert.rejects(cache.write('migration', {}, fixture(now - 1000).statement), /data_rollback/);
});

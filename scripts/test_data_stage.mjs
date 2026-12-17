import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes, createHash } from 'node:crypto';
import { mkdtempSync, rmSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { loadKey } from './sign_news.mjs';
import { stageDataset } from './stage_data.mjs';

const now = Date.parse('2026-12-16T12:00:00Z'), key = { type: 'ed25519', private: randomBytes(32).toString('base64') }, loaded = loadKey(key);
const channel = { enabled: true, keys: [{ keyid: loaded.keyid, public: loaded.publicHex }] };
function candidate(at = now, count = 10) {
    const bytes = Buffer.from(JSON.stringify({ generated_at: new Date(at).toISOString(), sources: { test: 'fixture' },
        items: Array.from({ length: count }, (_, n) => ({ id: String(n), lat: 1, lng: 2, d: '2026-12-15', dead: 1, miss: 0 })) }));
    return { candidate: bytes, report: { datasets: [{ id: 'migration', status: 'candidate', bytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex'), records: count }] } };
}
const temporary = t => { const root = mkdtempSync(join(tmpdir(), 'qglobe-stage-')); t.after(() => rmSync(root, { recursive: true, force: true })); return root; };
test('staging rechecks artifact, trust anchor and previous data before promoting', async t => {
    const root = temporary(t), args = { id: 'migration', root, key, channel, now, ...candidate() };
    await stageDataset(args);
    const latest = readFileSync(join(root, 'migration.sig.json'));
    for (const change of [candidate(now - 1000), candidate(now, 9), candidate(now + 1000, 5)]) {
        await assert.rejects(stageDataset({ ...args, ...change }));
        assert.deepEqual(readFileSync(join(root, 'migration.sig.json')), latest);
    }
    await stageDataset({ ...args, ...candidate(now + 1000, 9) });
    assert.notDeepEqual(readFileSync(join(root, 'migration.sig.json')), latest);
    assert.equal(readdirSync(join(root, 'objects')).length, 2);
});
test('untrusted signing key, missing activation and mismatched artifact are fail-closed', async t => {
    const root = temporary(t), args = { id: 'migration', root, key, channel, now, ...candidate() };
    await assert.rejects(stageDataset({ ...args, channel: { ...channel, keys: [] } }), /inactive/);
    await assert.rejects(stageDataset({ ...args, key: { type: 'ed25519', private: randomBytes(32).toString('base64') } }), /data_signature/);
    await assert.rejects(stageDataset({ ...args, candidate: Buffer.from('tampered') }), /report_hash/);
    await assert.rejects(stageDataset({ ...args, report: { datasets: [{ ...args.report.datasets[0], records: 99 }] } }), /report_records/);
    assert.deepEqual(readdirSync(root), []);
});

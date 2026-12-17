#!/usr/bin/env node
// Separate DSSE role for independently refreshed datasets. No key means failure, never an unsigned publication.
import { createHash, sign } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync, existsSync, renameSync, rmSync } from 'node:fs';
import { resolve, join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';
import { loadKey } from './sign_news.mjs';
import { DATA_TYPE, DATA_STATEMENT, DATA_POLICIES, canonicalData, dataPae } from '../js/data-trust.mjs';
import { validateOsintCandidate } from './lib/dataset_validation.mjs';

export function signDataset(bytes, id, keyRecord, { now = Date.now(), previous = null } = {}) {
    if (!Object.hasOwn(DATA_POLICIES, id) || bytes.length > DATA_POLICIES[id].maxBytes) throw Error('data_size');
    const data = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
    validateOsintCandidate(id, data, previous, now);
    const generated = Date.parse(data.generated_at), policy = DATA_POLICIES[id];
    if (!Number.isFinite(generated) || new Date(generated).toISOString() !== data.generated_at) throw Error('data_time');
    const stale = data.stale_after === undefined ? Infinity : Date.parse(data.stale_after);
    if (Number.isNaN(stale)) throw Error('data_time');
    const expires = Math.min(generated + policy.hours * 3600000, stale);
    if (!Number.isSafeInteger(generated) || generated <= 0 || generated > now + 300000 || expires <= now) throw Error('data_expired');
    const digest = createHash('sha256').update(bytes).digest('hex');
    const statement = { _type: DATA_STATEMENT, spec: 1, dataset: id, version: generated,
        generated_at: new Date(generated).toISOString(), expires: new Date(expires).toISOString(),
        target: { name: `objects/${id}-${digest}.json`, length: bytes.length, sha256: digest } };
    const payload = Buffer.from(canonicalData(statement)), key = loadKey(keyRecord);
    const envelope = { payloadType: DATA_TYPE, payload: payload.toString('base64'),
        signatures: [{ keyid: key.keyid, sig: sign(null, dataPae(DATA_TYPE, payload), key.privateKey).toString('base64') }] };
    return { statement, envelope, publicKey: { keyid: key.keyid, public: key.publicHex } };
}
function atomic(path, bytes) {
    mkdirSync(dirname(path), { recursive: true }); const temp = path + '.' + randomUUID() + '.tmp';
    try { writeFileSync(temp, bytes, { flag: 'wx' }); renameSync(temp, path); } finally { rmSync(temp, { force: true }); }
}
if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
    try {
        const args = process.argv.slice(2), arg = name => args[args.indexOf('--' + name) + 1];
        const id = arg('id'), input = arg('in'), output = arg('out');
        if (!args.includes('--id') || !args.includes('--in') || !args.includes('--out') || !process.env.DATA_SIGNING_KEY) throw Error('DATA_SIGNING_KEY, --id, --in and --out are required');
        let record; try { record = JSON.parse(process.env.DATA_SIGNING_KEY); } catch { throw Error('data_key_invalid'); }
        const bytes = readFileSync(input), { statement, envelope } = signDataset(bytes, id, record);
        const root = resolve(output), target = join(root, statement.target.name);
        if (existsSync(target) && !readFileSync(target).equals(bytes)) throw Error('immutable target conflict');
        if (!existsSync(target)) atomic(target, bytes);
        atomic(join(root, id + '.sig.json'), Buffer.from(JSON.stringify(envelope)));
        console.log(JSON.stringify({ dataset: id, version: statement.version, sha256: statement.target.sha256, bytes: bytes.length }));
    } catch { console.error('Dataset signing failed: check key, input, validation and output permissions. No unsigned publication.'); process.exitCode = 1; }
}

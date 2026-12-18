#!/usr/bin/env node
// Consumes the same checksummed candidate artifacts as CI. This process has no network or Git credentials.
import { existsSync, readFileSync, readdirSync, statSync, mkdirSync, writeFileSync, renameSync, rmSync } from 'node:fs';
import { resolve, join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash, randomUUID, webcrypto } from 'node:crypto';
import { DATA_CHANNEL } from '../js/data-channel.mjs';
import { DATA_POLICIES, verifyDatasetEnvelope, verifyDatasetBytes } from '../js/data-trust.mjs';
import { signDataset } from './sign_data.mjs';

const atomic = (path, bytes) => {
    mkdirSync(dirname(path), { recursive: true }); const temp = path + '.' + randomUUID() + '.tmp';
    try { writeFileSync(temp, bytes, { flag: 'wx' }); renameSync(temp, path); } finally { rmSync(temp, { force: true }); }
};
const readBounded = (path, limit) => { if (!statSync(path).isFile() || statSync(path).size > limit) throw Error('data_size'); return readFileSync(path); };
export async function stageDataset({ id, candidate, report, root, key, channel = DATA_CHANNEL, now = Date.now() }) {
    // Publishing is gated by the workflow variable. Reader activation can follow a verified first publication.
    if (!channel.keys.length || !Object.hasOwn(DATA_POLICIES, id)) throw Error('data_channel_inactive');
    const entries = report?.datasets;
    if (!Array.isArray(entries) || entries.length !== 1 || entries[0].id !== id || entries[0].status !== 'candidate') throw Error('data_report');
    const info = entries[0];
    if (candidate.length !== info.bytes || createHash('sha256').update(candidate).digest('hex') !== info.sha256) throw Error('data_report_hash');
    root = resolve(root); const latest = join(root, id + '.sig.json');
    let previous = null, minimum = null;
    if (existsSync(latest)) {
        const envelope = JSON.parse(readBounded(latest, 32768));
        const statement = await verifyDatasetEnvelope(envelope, { id, keys: channel.keys, now, allowExpired: true }, webcrypto.subtle);
        previous = await verifyDatasetBytes(readBounded(join(root, statement.target.name), DATA_POLICIES[id].maxBytes), statement, webcrypto.subtle);
        minimum = { version: statement.version, sha256: statement.target.sha256 };
    }
    const signed = signDataset(candidate, id, key, { now, previous });
    const statement = await verifyDatasetEnvelope(signed.envelope, { id, keys: channel.keys, now, minimum }, webcrypto.subtle);
    const value = await verifyDatasetBytes(candidate, statement, webcrypto.subtle);
    if ((id === 'tor' ? value.relays : value.items).length !== info.records) throw Error('data_report_records');
    const target = join(root, statement.target.name);
    if (existsSync(target) && !readBounded(target, DATA_POLICIES[id].maxBytes).equals(candidate)) throw Error('data_immutable_conflict');
    if (!existsSync(target)) atomic(target, candidate);
    atomic(latest, Buffer.from(JSON.stringify(signed.envelope)));
    return { id, version: statement.version, sha256: statement.target.sha256, bytes: candidate.length, records: info.records };
}
export async function stageCandidates({ candidates, output, key, channel = DATA_CHANNEL, now = Date.now() }) {
    const root = join(resolve(output), 'v1'), staged = [], rejected = [];
    const folders = readdirSync(candidates).filter(name => /^qglobe-data-[a-z]+-candidate$/.test(name))
        .map(name => ({ id: name.slice('qglobe-data-'.length, -'-candidate'.length), folder: join(candidates, name) }));
    // download-artifact v8 flattens a single matching artifact even with merge-multiple: false.
    // Its checksummed report identifies the dataset; the same staging/trust checks still apply.
    if (existsSync(join(candidates, 'report.json'))) {
        if (folders.length) throw Error('data_artifact_layout');
        const report = JSON.parse(readBounded(join(candidates, 'report.json'), 1024 * 1024));
        const id = report?.datasets?.[0]?.id;
        if (report?.datasets?.length !== 1 || typeof id !== 'string' || !Object.hasOwn(DATA_POLICIES, id)) throw Error('data_report');
        folders.push({ id, folder: candidates });
    }
    for (const { id, folder } of folders) {
        if (!Object.hasOwn(DATA_POLICIES, id)) continue;
        try {
            const candidate = readBounded(join(folder, id + '.json'), DATA_POLICIES[id].maxBytes);
            const report = JSON.parse(readBounded(join(folder, 'report.json'), 1024 * 1024));
            staged.push(await stageDataset({ id, candidate, report, root, key, channel, now }));
        } catch { rejected.push(id); }
    }
    return { staged, rejected };
}
if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
    try {
        const [candidates, output] = process.argv.slice(2);
        if (!candidates || !output || !process.env.DATA_SIGNING_KEY) throw Error('data_setup');
        const result = await stageCandidates({ candidates, output, key: JSON.parse(process.env.DATA_SIGNING_KEY) });
        console.log(JSON.stringify(result, null, 2));
        if (!result.staged.length) process.exitCode = 1;
    } catch { console.error('Signed dataset staging failed; check channel setup, key, artifacts and output permissions.'); process.exitCode = 1; }
}

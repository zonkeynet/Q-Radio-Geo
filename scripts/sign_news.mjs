#!/usr/bin/env node
/**
 * Signs news.json the way Q-P1NG checks what it downloads (Q-P1NG tools/catalog/catalog_trust.py, AiPackCatalogTrust.kt):
 * a DSSE envelope (payloadType, base64 payload, Ed25519 signatures over "DSSEv1 <len> <type> <len> <payload>") around a
 * statement of the file: its name, length and SHA-256, a version (generated_at in seconds: never lower than the last, so
 * an old file cannot be served again as new) and an expiry a few hours after it was built.
 *
 * The key is the news role's own. It has to be online (a run every 10 minutes signs), so it signs only this payload type
 * and what it signs expires: a stolen news key forges no AI catalog, and no headlines for long. Its file is the one
 * catalog_trust.py keygen writes ({"type": "ed25519", "private": base64 seed, "public": hex}), given in NEWS_SIGNING_KEY
 * (a GitHub secret), never in the repository.
 *
 * Usage: NEWS_SIGNING_KEY='<key file JSON>' node scripts/sign_news.mjs --in out/news.json --out out/news.json.sig.json [--hours 6]
 * Without NEWS_SIGNING_KEY it says so and signs nothing (exit 0): the file goes out unsigned, as before.
 */
import { createHash, createPrivateKey, createPublicKey, sign } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

export const NEWS_TYPE = 'application/vnd.qp1ng.globe-news+json';
export const STATEMENT_TYPE = 'globe-news';
export const TARGET_NAME = 'news.json';
// Ed25519 PKCS#8 header for a raw 32-byte seed.
const PKCS8_ED25519 = Buffer.from('302e020100300506032b657004220420', 'hex');
const SPKI_ED25519 = Buffer.from('302a300506032b6570032100', 'hex');

/** DSSE's pre-authentication encoding: what is signed, so that the bytes are carried as signed. */
export function pae(payloadType, payload) {
    const type = Buffer.from(payloadType, 'utf8');
    return Buffer.concat([Buffer.from(`DSSEv1 ${type.length} `), type, Buffer.from(` ${payload.length} `), payload]);
}

/** JSON with sorted keys and no spaces, as catalog_trust.py's canonical() writes it. */
export function canonical(value) {
    if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
    if (value && typeof value === 'object') {
        return `{${Object.keys(value).sort().map(k => `${JSON.stringify(k)}:${canonical(value[k])}`).join(',')}}`;
    }
    return JSON.stringify(value);
}

/** 2026-11-30T09:40:00Z: seconds, UTC, as catalog_trust.py's iso(). */
export const iso = ms => new Date(Math.floor(ms / 1000) * 1000).toISOString().replace('.000Z', 'Z');

/** The key of a catalog_trust.py key file: its private key, its public key in hex and its id (SHA-256 of the public key). */
export function loadKey(record) {
    if (record?.type !== 'ed25519' || typeof record.private !== 'string') throw new Error('not an ed25519 key file');
    const seed = Buffer.from(record.private, 'base64');
    if (seed.length !== 32) throw new Error('an ed25519 seed is 32 bytes');
    const privateKey = createPrivateKey({ key: Buffer.concat([PKCS8_ED25519, seed]), format: 'der', type: 'pkcs8' });
    const publicRaw = createPublicKey(privateKey).export({ format: 'der', type: 'spki' }).subarray(SPKI_ED25519.length);
    if (record.public && record.public !== publicRaw.toString('hex')) throw new Error('the key file\'s public key is not its own');
    return { privateKey, publicHex: publicRaw.toString('hex'), keyid: createHash('sha256').update(publicRaw).digest('hex') };
}

/** The signed statement of [bytes] (a news.json), from its generated_at. */
export function statementFor(bytes, hours = 6) {
    const generated = Date.parse(JSON.parse(bytes.toString('utf8')).generated_at);
    if (!Number.isFinite(generated)) throw new Error('news.json has no generated_at');
    return {
        _type: STATEMENT_TYPE, spec: 1, version: Math.floor(generated / 1000), expires: iso(generated + hours * 36e5),
        target: { name: TARGET_NAME, length: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') }
    };
}

export function envelopeFor(bytes, record, hours = 6) {
    const key = loadKey(record);
    const payload = Buffer.from(canonical(statementFor(bytes, hours)), 'utf8');
    const sig = sign(null, pae(NEWS_TYPE, payload), key.privateKey).toString('base64');
    return { payloadType: NEWS_TYPE, payload: payload.toString('base64'), signatures: [{ keyid: key.keyid, sig }] };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
    const args = process.argv.slice(2), arg = name => { const i = args.indexOf(`--${name}`); return i < 0 ? null : args[i + 1]; };
    const input = arg('in') || 'out/news.json', output = arg('out') || `${input}.sig.json`, hours = Number(arg('hours') || 6);
    const secret = process.env.NEWS_SIGNING_KEY?.trim();
    if (!secret) {
        console.log('NEWS_SIGNING_KEY is not set: news.json goes out unsigned');
    } else {
        const envelope = envelopeFor(readFileSync(input), JSON.parse(secret), hours);
        writeFileSync(output, JSON.stringify(envelope));
        // The key id only: never the key.
        console.log(`signed ${input} with news key ${envelope.signatures[0].keyid.slice(0, 16)}…, expires in ${hours} h`);
    }
}

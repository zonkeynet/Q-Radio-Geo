// Dynamic datasets have their own signing role. An envelope cannot nominate its own key.
export const DATA_TYPE = 'application/vnd.qp1ng.globe-dataset+json';
export const DATA_STATEMENT = 'globe-dataset';
export const DATA_POLICIES = Object.freeze({
    fires: { maxBytes: 32 * 1024 * 1024, hours: 8 }, tor: { maxBytes: 32 * 1024 * 1024, hours: 6 },
    internet: { maxBytes: 2 * 1024 * 1024, hours: 48 }, migration: { maxBytes: 32 * 1024 * 1024, hours: 336 },
    conflict: { maxBytes: 64 * 1024 * 1024, hours: 840 }, embassies: { maxBytes: 32 * 1024 * 1024, hours: 720 },
    wifi: { maxBytes: 32 * 1024 * 1024, hours: 720 }
});
const encoder = new TextEncoder(), decoder = new TextDecoder('utf-8', { fatal: true });
const fail = code => { throw Object.assign(new Error(code), { code }); };
const check = (v, code) => { if (!v) fail(code); };
const exact = (v, keys) => v && typeof v === 'object' && !Array.isArray(v)
    && Object.keys(v).length === keys.length && keys.every(k => Object.hasOwn(v, k));
const hex = bytes => [...new Uint8Array(bytes)].map(b => b.toString(16).padStart(2, '0')).join('');
export const canonicalData = value => Array.isArray(value) ? '[' + value.map(canonicalData).join(',') + ']'
    : value && typeof value === 'object' ? '{' + Object.keys(value).sort().map(k => JSON.stringify(k) + ':' + canonicalData(value[k])).join(',') + '}' : JSON.stringify(value);
export function dataPae(type, payload) {
    const name = encoder.encode(type), prefix = encoder.encode(`DSSEv1 ${name.length} `), middle = encoder.encode(` ${payload.length} `);
    const out = new Uint8Array(prefix.length + name.length + middle.length + payload.length);
    let at = 0; for (const part of [prefix, name, middle, payload]) { out.set(part, at); at += part.length; } return out;
}
function fromBase64(text, max) {
    check(typeof text === 'string' && text.length <= Math.ceil(max / 3) * 4 && /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(text), 'data_encoding');
    let raw; try { raw = atob(text); } catch { fail('data_encoding'); }
    check(raw.length <= max && btoa(raw) === text, 'data_encoding');
    return Uint8Array.from(raw, c => c.charCodeAt(0));
}
export async function dataDigest(bytes, subtle = globalThis.crypto?.subtle) {
    check(subtle, 'data_crypto_unavailable'); return hex(await subtle.digest('SHA-256', bytes));
}
function readStatement(payload, id, now, minimum, allowExpired) {
    check(Object.hasOwn(DATA_POLICIES, id), 'data_dataset');
    let s; try { s = JSON.parse(decoder.decode(payload)); } catch { fail('data_statement'); }
    check(exact(s, ['_type', 'spec', 'dataset', 'version', 'generated_at', 'expires', 'target'])
        && s._type === DATA_STATEMENT && s.spec === 1 && s.dataset === id, 'data_statement');
    check(Number.isSafeInteger(s.version) && s.version > 0 && Number.isFinite(now), 'data_version');
    const generated = Date.parse(s.generated_at), expires = Date.parse(s.expires);
    check(typeof s.generated_at === 'string' && typeof s.expires === 'string' && Number.isFinite(generated) && Number.isFinite(expires)
        && new Date(generated).toISOString() === s.generated_at && new Date(expires).toISOString() === s.expires
        && generated === s.version && generated <= now + 300000 && expires > generated
        && expires - generated <= DATA_POLICIES[id].hours * 3600000, 'data_time');
    check(allowExpired || expires > now, 'data_expired');
    check(exact(s.target, ['name', 'length', 'sha256']) && /^[a-f0-9]{64}$/.test(s.target.sha256)
        && Number.isSafeInteger(s.target.length) && s.target.length > 0 && s.target.length <= DATA_POLICIES[id].maxBytes
        && s.target.name === `objects/${id}-${s.target.sha256}.json`, 'data_target');
    if (minimum) check(s.version >= minimum.version
        && (s.version !== minimum.version || s.target.sha256 === minimum.sha256), 'data_rollback');
    check(decoder.decode(payload) === canonicalData(s), 'data_canonical');
    return s;
}
/** keys are part of the installed reader, never read from the downloaded envelope. */
export async function verifyDatasetEnvelope(envelope, { id, keys, now = Date.now(), minimum = null, allowExpired = false }, subtle = globalThis.crypto?.subtle) {
    check(subtle, 'data_crypto_unavailable');
    check(exact(envelope, ['payloadType', 'payload', 'signatures']) && envelope.payloadType === DATA_TYPE
        && Array.isArray(envelope.signatures) && envelope.signatures.length > 0 && envelope.signatures.length <= 4, 'data_envelope');
    check(Array.isArray(keys) && keys.length > 0 && keys.length <= 4, 'data_trust');
    const payload = fromBase64(envelope.payload, 16384), statement = readStatement(payload, id, now, minimum, allowExpired);
    const message = dataPae(DATA_TYPE, payload);
    for (const entry of envelope.signatures) {
        if (!exact(entry, ['keyid', 'sig']) || typeof entry.keyid !== 'string') continue;
        const trusted = keys.find(k => k.keyid === entry.keyid);
        if (!trusted || !/^[a-f0-9]{64}$/.test(trusted.public)) continue;
        const raw = Uint8Array.from(trusted.public.match(/../g), b => parseInt(b, 16));
        if (await dataDigest(raw, subtle) !== entry.keyid) continue;
        try {
            const signature = fromBase64(entry.sig, 64); if (signature.length !== 64) continue;
            const key = await subtle.importKey('raw', raw, { name: 'Ed25519' }, false, ['verify']);
            if (await subtle.verify({ name: 'Ed25519' }, key, signature, message)) return statement;
        } catch { /* A bad signature cannot select another role or key. */ }
    }
    fail('data_signature');
}
export async function verifyDatasetBytes(bytes, statement, subtle = globalThis.crypto?.subtle) {
    check(bytes instanceof Uint8Array && bytes.length === statement.target.length, 'data_length');
    check(await dataDigest(bytes, subtle) === statement.target.sha256, 'data_hash');
    let value; try { value = JSON.parse(decoder.decode(bytes)); } catch { fail('data_json'); }
    const records = statement.dataset === 'tor' ? value?.relays : value?.items;
    check(value && value.generated_at === statement.generated_at && Array.isArray(records) && records.length > 0, 'data_schema');
    return value;
}

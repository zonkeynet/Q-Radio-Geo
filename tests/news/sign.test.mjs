// news.json's signature (scripts/sign_news.mjs) and the check before publishing (scripts/check_news.mjs).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, createPublicKey, generateKeyPairSync, verify } from 'node:crypto';
import { NEWS_TYPE, canonical, envelopeFor, loadKey, pae } from '../../scripts/sign_news.mjs';
import { problems } from '../../scripts/check_news.mjs';

/** A test key in catalog_trust.py's key file format. */
function testKey() {
    const { privateKey, publicKey } = generateKeyPairSync('ed25519');
    const seed = Buffer.from(privateKey.export({ format: 'jwk' }).d, 'base64url');
    const pub = Buffer.from(publicKey.export({ format: 'jwk' }).x, 'base64url');
    return { record: { type: 'ed25519', test: true, private: seed.toString('base64'), public: pub.toString('hex') }, publicKey, pub };
}

const NOW = Date.parse('2026-11-30T09:40:00Z');
const item = i => ({ id: createHash('sha1').update(`l${i}`).digest('hex').slice(0, 12), t: `Headline ${i}`, u: `https://example.org/${i}`,
    s: 'Outlet', l: 'en', ts: '2026-11-30T09:30:00.000Z', topic: 'politics', lat: 41.9, lng: 12.5, cc: 'IT', pl: 'Italy', loc: 'country' });
const news = (over = {}) => ({ generated_at: '2026-11-30T09:39:00.000Z', stale_after: '2026-11-30T11:39:00.000Z',
    feeds: [{ name: 'A', url: 'https://a', lang: 'en', n: 40 }, { name: 'B', url: 'https://b', lang: 'en', error: 'HTTP 403' }],
    items: Array.from({ length: 80 }, (_, i) => item(i)), ...over });

test('the statement says the bytes, a version from generated_at and an expiry hours after it', () => {
    const { record, publicKey, pub } = testKey();
    const bytes = Buffer.from(JSON.stringify(news()));
    const env = envelopeFor(bytes, record, 6);
    assert.equal(env.payloadType, NEWS_TYPE);
    const payload = Buffer.from(env.payload, 'base64');
    const statement = JSON.parse(payload.toString('utf8'));
    assert.deepEqual(statement, { _type: 'globe-news', spec: 1, version: Math.floor(Date.parse('2026-11-30T09:39:00Z') / 1000),
        expires: '2026-11-30T15:39:00Z', target: { name: 'news.json', length: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') } });
    // Canonical as catalog_trust.py writes it: sorted keys, no spaces; signed over DSSE's encoding of those bytes.
    assert.equal(payload.toString('utf8'), canonical(statement));
    assert.equal(env.signatures[0].keyid, createHash('sha256').update(pub).digest('hex'));
    assert.ok(verify(null, pae(NEWS_TYPE, payload), publicKey, Buffer.from(env.signatures[0].sig, 'base64')));
    // Another payload type's encoding does not verify: a news signature never passes for a catalog's.
    assert.ok(!verify(null, pae('application/vnd.qp1ng.ai-catalog+json', payload), publicKey, Buffer.from(env.signatures[0].sig, 'base64')));
});

test('a key file whose public key is not its own, or not ed25519, is refused', () => {
    const { record } = testKey();
    assert.throws(() => loadKey({ ...record, public: '00'.repeat(32) }), /not its own/);
    assert.throws(() => loadKey({ ...record, type: 'rsa' }), /ed25519/);
    assert.equal(loadKey(record).publicHex, record.public);
    assert.equal(createPublicKey(loadKey(record).privateKey).asymmetricKeyType, 'ed25519');
});

test('a good file passes the check before publishing', () => {
    assert.deepEqual(problems(news(), { now: NOW }), []);
});

test('an empty, broken, old or malformed file is not published', () => {
    assert.match(problems(news({ items: [] }), { now: NOW }).join(), /only 0 headlines/);
    assert.match(problems(news({ generated_at: '2026-11-29T09:39:00.000Z' }), { now: NOW }).join(), /min off the clock/);
    assert.match(problems(news({ feeds: [{ name: 'A', error: 'x' }, { name: 'B', error: 'y' }] }), { now: NOW }).join(), /0 of 2 feeds/);
    const bad = news();
    bad.items[3] = { ...bad.items[3], u: 'javascript:alert(1)' };
    bad.items[4] = { ...bad.items[4], lat: 120 };
    bad.items[5] = { ...bad.items[5], id: bad.items[6].id };
    const found = problems(bad, { now: NOW }).join('\n');
    assert.match(found, /item 3: link not http/);
    assert.match(found, /item 4: position/);
    assert.match(found, /item 6: duplicate id/);
});

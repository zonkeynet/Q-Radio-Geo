// One account cron trigger, UTC dispatch, independent errors and no token leaks.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import worker, { dispatch, planJobs, runScheduled } from '../../workers/news-cron/src/worker.js';

const env = { GITHUB_DISPATCH_TOKEN: 'token-for-the-test', REPO: 'zonkeynet/Q-Radio-Geo', WORKFLOW: 'news.yml', DATA_WORKFLOW: 'data-engine.yml', REF: 'main' };
const utc = value => Date.parse(value);
const ok = () => new Response(null, { status: 204 });
const config = JSON.parse(readFileSync(new URL('../../workers/news-cron/wrangler.jsonc', import.meta.url), 'utf8').replace(/^\s*\/\/[^\n]*$/gm, ''));

test('one and only one Cloudflare cron slot, no public Worker route', () => {
    assert.deepEqual(config.triggers.crons, ['*/15 * * * *']);
    assert.equal(config.workers_dev, false);
    assert.equal(config.preview_urls, false);
    assert.equal(config.vars.DATA_WORKFLOW, 'data-engine.yml');
    assert.equal(Object.hasOwn(config.vars, 'GITHUB_DISPATCH_TOKEN'), false);
});

test('one week yields 672 news, 168 rapid, 7 daily and 1 humanitarian dispatches', () => {
    const start = utc('2026-12-14T00:00:00Z');
    const counts = { news: 0, rapid: 0, daily: 0, humanitarian: 0 };
    for (let i = 0; i < 7 * 96; i++) {
        const jobs = planJobs(start + i * 900000);
        assert.equal(new Set(jobs).size, jobs.length);
        for (const job of jobs) counts[job ?? 'news']++;
    }
    assert.deepEqual(counts, { news: 672, rapid: 168, daily: 7, humanitarian: 1 });
});

test('UTC slots, midnight and Monday boundary', () => {
    assert.deepEqual(planJobs(utc('2026-12-20T23:45:00Z')), [null]);
    assert.deepEqual(planJobs(utc('2026-12-21T00:00:00Z')), [null, 'rapid']);
    assert.deepEqual(planJobs(utc('2026-12-21T02:30:00Z')), [null, 'daily']);
    assert.deepEqual(planJobs(utc('2026-12-21T04:45:00Z')), [null, 'humanitarian']);
    assert.deepEqual(planJobs(utc('2026-12-22T04:45:00Z')), [null]);
});

test('bad timestamps fail closed and off-slot events do not dispatch', async () => {
    for (const value of [undefined, null, NaN, Infinity, '0', 1e20]) assert.throws(() => planJobs(value), /Invalid scheduledTime/);
    let calls = 0;
    for (const stamp of ['2026-12-21T00:01:00Z', '2026-12-21T00:00:01Z', '2026-12-21T00:00:00.001Z']) {
        assert.deepEqual(await runScheduled(utc(stamp), env, async () => { calls++; return ok(); }), []);
    }
    assert.equal(calls, 0);
});

test('news POST preserves API contract; HTTP 200 and 204 both succeed', async () => {
    const calls = [];
    for (const status of [200, 204]) await dispatch(env, async (url, init) => { calls.push({ url, init }); return new Response(null, { status }); });
    assert.equal(calls.length, 2);
    for (const { url, init } of calls) {
        assert.equal(url, 'https://api.github.com/repos/zonkeynet/Q-Radio-Geo/actions/workflows/news.yml/dispatches');
        assert.equal(init.method, 'POST');
        assert.equal(init.redirect, 'error');
        assert.ok(init.signal instanceof AbortSignal);
        assert.equal(init.headers.Authorization, 'Bearer token-for-the-test');
        assert.equal(init.headers['Content-Type'], 'application/json');
        assert.equal(init.headers['X-GitHub-Api-Version'], '2022-11-28');
        assert.deepEqual(JSON.parse(init.body), { ref: 'main' });
    }
});

test('rapid, daily and humanitarian use the data workflow with explicit inputs', async () => {
    for (const group of ['rapid', 'daily', 'humanitarian']) await dispatch(env, async (url, init) => {
        assert.match(url, /\/workflows\/data-engine\.yml\/dispatches$/);
        assert.deepEqual(JSON.parse(init.body), { ref: 'main', inputs: { group } });
        return ok();
    }, group);
});

test('a failed news request does not prevent the independent rapid dispatch', async () => {
    const calls = [];
    await assert.rejects(runScheduled(utc('2026-12-21T00:00:00Z'), env, async url => {
        calls.push(url);
        return new Response(null, { status: url.includes('/news.yml/') ? 503 : 204 });
    }), /HTTP 503/);
    assert.equal(calls.length, 2);
    assert.ok(calls.some(url => url.includes('/data-engine.yml/')));
});

test('a failed data request does not prevent news, and all errors are surfaced', async () => {
    const calls = [];
    await assert.rejects(runScheduled(utc('2026-12-21T00:00:00Z'), env, async url => {
        calls.push(url);
        return new Response(null, { status: url.includes('/news.yml/') ? 401 : 429 });
    }), e => /news:.*HTTP 401/.test(e.message) && /rapid:.*HTTP 429/.test(e.message));
    assert.equal(calls.length, 2);
});

test('HTTP refusal and network errors do not leak credentials or retry ambiguous POSTs', async () => {
    await assert.rejects(dispatch(env, async () => new Response('token-for-the-test', { status: 401 })), e => /HTTP 401/.test(e.message) && !e.message.includes('token-for-the-test'));
    let calls = 0;
    await assert.rejects(dispatch(env, async () => { calls++; throw Error('token-for-the-test'); }), e => /network failure/.test(e.message) && !e.message.includes('token-for-the-test'));
    assert.equal(calls, 1);
});

test('missing or malformed configuration never sends a request', async () => {
    let calls = 0;
    const read = async () => { calls++; return ok(); };
    await assert.rejects(dispatch({ ...env, GITHUB_DISPATCH_TOKEN: '' }, read), /not set/);
    await assert.rejects(dispatch({ ...env, REPO: '../evil' }, read), /malformed/);
    await assert.rejects(dispatch({ ...env, DATA_WORKFLOW: '../evil.yml' }, read, 'rapid'), /malformed/);
    await assert.rejects(dispatch(env, read, 'unknown'), /malformed/);
    assert.equal(calls, 0);
});

test('no public endpoint', async () => {
    assert.equal((await worker.fetch(new Request('https://example.org/'))).status, 404);
});

test('scheduled handler registers exactly one promise with waitUntil', async () => {
    const waited = [];
    worker.scheduled({ scheduledTime: utc('2026-12-21T00:15:00Z') }, { ...env, GITHUB_DISPATCH_TOKEN: '' }, { waitUntil: p => waited.push(p.catch(e => e)) });
    assert.equal(waited.length, 1);
    assert.match(String(await waited[0]), /not set/);
});

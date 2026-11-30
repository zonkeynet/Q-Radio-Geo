// The news cron Worker (workers/news-cron): one workflow_dispatch, the right request, refusals surfaced, no token leaked.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import worker, { dispatch } from '../../workers/news-cron/src/worker.js';

const env = { GITHUB_DISPATCH_TOKEN: 'token-for-the-test', REPO: 'zonkeynet/Q-Radio-Geo', WORKFLOW: 'news.yml', REF: 'main' };

test('it asks GitHub to run the news workflow on main', async () => {
    const calls = [];
    await dispatch(env, async (url, init) => { calls.push({ url, init }); return new Response(null, { status: 204 }); });
    assert.equal(calls.length, 1);
    assert.equal(calls[0].url, 'https://api.github.com/repos/zonkeynet/Q-Radio-Geo/actions/workflows/news.yml/dispatches');
    assert.equal(calls[0].init.method, 'POST');
    assert.equal(calls[0].init.headers.Authorization, 'Bearer token-for-the-test');
    assert.equal(calls[0].init.headers['X-GitHub-Api-Version'], '2022-11-28');
    assert.deepEqual(JSON.parse(calls[0].init.body), { ref: 'main' });
});

test('a refusal is an error with its status and without the token', async () => {
    await assert.rejects(dispatch(env, async () => new Response('{}', { status: 401 })), err => {
        assert.match(err.message, /HTTP 401/);
        assert.ok(!err.message.includes('token-for-the-test'));
        return true;
    });
    await assert.rejects(dispatch({ ...env, GITHUB_DISPATCH_TOKEN: '' }, async () => new Response(null, { status: 204 })), /not set/);
    await assert.rejects(dispatch({ ...env, REPO: '../evil' }, async () => new Response(null, { status: 204 })), /malformed/);
});

test('it answers no request: it has no endpoint', async () => {
    assert.equal((await worker.fetch(new Request('https://example.org/'))).status, 404);
});

test('the cron hands the dispatch to waitUntil', async () => {
    const waited = [];
    await worker.scheduled({}, { ...env, GITHUB_DISPATCH_TOKEN: '' }, { waitUntil: p => waited.push(p.catch(e => e)) });
    assert.equal(waited.length, 1);
    assert.match(String(await waited[0]), /not set/);
});

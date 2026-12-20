/**
 * One Cloudflare cron trigger, shared by News and the Data Engine.
 * Use the scheduled UTC slot, not the execution time: delayed invocations
 * must not accidentally dispatch a different group.
 * Secret: GITHUB_DISPATCH_TOKEN, repository-scoped Actions read/write only.
 * No storage, no public HTTP endpoint, and no dataset processing here.
 */
export function planJobs(scheduledTime) {
    if (!Number.isSafeInteger(scheduledTime)) throw new Error('Invalid scheduledTime');
    const t = new Date(scheduledTime);
    if (!Number.isFinite(t.getTime())) throw new Error('Invalid scheduledTime');
    const hour = t.getUTCHours(), minute = t.getUTCMinutes();
    if (minute % 15 !== 0 || t.getUTCSeconds() !== 0 || t.getUTCMilliseconds() !== 0) return [];
    const jobs = [null]; // News every 15 minutes.
    if (minute === 0) jobs.push('rapid');
    if (hour === 2 && minute === 30) jobs.push('daily');
    if (t.getUTCDay() === 1 && hour === 4 && minute === 45) jobs.push('humanitarian');
    return jobs;
}

/** One workflow_dispatch; a failed/ambiguous POST is not automatically repeated. */
export async function dispatch(env, fetchImpl = fetch, group = null) {
    const token = env.GITHUB_DISPATCH_TOKEN;
    if (!token) throw new Error('GITHUB_DISPATCH_TOKEN is not set');
    const repo = env.REPO, workflow = group === null ? env.WORKFLOW : env.DATA_WORKFLOW;
    if (!/^[A-Za-z0-9-]+\/(?!\.{1,2}$)[A-Za-z0-9._-]+$/.test(repo || '')
        || !/^[A-Za-z0-9_-][A-Za-z0-9_-]*\.ya?ml$/.test(workflow || '')
        || (group !== null && !['rapid', 'daily', 'humanitarian'].includes(group))) {
        throw new Error('REPO, WORKFLOW or group malformed');
    }
    const label = group === null ? 'news' : group;
    const body = { ref: env.REF || 'main' };
    if (group !== null) body.inputs = { group };
    let response;
    try {
        response = await fetchImpl('https://api.github.com/repos/' + repo + '/actions/workflows/' + workflow + '/dispatches', {
            method: 'POST',
            redirect: 'error',
            signal: AbortSignal.timeout(20000),
            headers: {
                Authorization: 'Bearer ' + token,
                Accept: 'application/vnd.github+json',
                'Content-Type': 'application/json',
                'X-GitHub-Api-Version': '2022-11-28',
                'User-Agent': 'qp1ng-news-cron'
            },
            body: JSON.stringify(body)
        });
    } catch {
        // Never propagate an upstream error that might contain credentials or request details.
        throw new Error(label + ': workflow_dispatch network failure');
    }
    if (![200, 204].includes(response.status)) throw new Error(label + ': workflow_dispatch refused: HTTP ' + response.status);
}

export async function runScheduled(scheduledTime, env, fetchImpl = fetch) {
    const jobs = planJobs(scheduledTime);
    const results = await Promise.allSettled(jobs.map(group => dispatch(env, fetchImpl, group)));
    const failed = results.flatMap((result, index) => result.status === 'rejected'
        ? [(jobs[index] ?? 'news') + ': ' + result.reason.message] : []);
    if (failed.length) throw new Error(failed.join('; '));
    return jobs;
}

export default {
    scheduled(controller, env, ctx) {
        ctx.waitUntil(runScheduled(controller.scheduledTime, env));
    },
    async fetch() {
        return new Response('Not found', { status: 404 });
    }
};

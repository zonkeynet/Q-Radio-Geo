/**
 * Every 10 minutes, asks GitHub to run the news workflow (.github/workflows/news.yml) through workflow_dispatch, which
 * GitHub runs at once: its own schedule came 3 to 8 hours apart in November 2026. The build, its checks and its
 * signature stay in the workflow; this Worker sends one request and holds no data.
 *
 * Secret: GITHUB_DISPATCH_TOKEN, a fine-grained token for this repository only, with "Actions: read and write" and
 * nothing else. Vars: REPO, WORKFLOW, REF (wrangler.jsonc). No HTTP endpoint: any request is answered 404.
 */
export default {
    async scheduled(controller, env, ctx) {
        ctx.waitUntil(dispatch(env));
    },
    async fetch() {
        return new Response('Not found', { status: 404 });
    }
};

/** One workflow_dispatch of [env].WORKFLOW on [env].REF; throws with the status when GitHub refuses it. */
export async function dispatch(env, fetchImpl = fetch) {
    const token = env.GITHUB_DISPATCH_TOKEN;
    if (!token) throw new Error('GITHUB_DISPATCH_TOKEN is not set');
    const repo = env.REPO, workflow = env.WORKFLOW;
    // An owner is letters, digits and hyphens; a repository no "." or ".."; a workflow a plain file name.
    if (!/^[A-Za-z0-9-]+\/(?!\.{1,2}$)[A-Za-z0-9._-]+$/.test(repo || '') || !/^[A-Za-z0-9_-][A-Za-z0-9._-]*\.ya?ml$/.test(workflow || '')) {
        throw new Error('REPO or WORKFLOW malformed');
    }
    const response = await fetchImpl(`https://api.github.com/repos/${repo}/actions/workflows/${workflow}/dispatches`, {
        method: 'POST',
        headers: {
            Authorization: `Bearer ${token}`,
            Accept: 'application/vnd.github+json',
            'X-GitHub-Api-Version': '2022-11-28',
            'User-Agent': 'qp1ng-news-cron'
        },
        body: JSON.stringify({ ref: env.REF || 'main' })
    });
    // 204 No Content is GitHub's "queued". Anything else is logged by the failed invocation (status only, no token).
    if (response.status !== 204) throw new Error(`workflow_dispatch refused: HTTP ${response.status}`);
}

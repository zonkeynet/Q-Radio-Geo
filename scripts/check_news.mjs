#!/usr/bin/env node
/**
 * Checks a freshly built news.json before it replaces the published one: a broken run (feeds down, a parser change, a
 * clock gone wrong) must leave the last good file in place rather than publish an empty or malformed one. Exit 1 says
 * why.
 *
 * Usage: node scripts/check_news.mjs out/news.json [--min-items 60] [--min-feeds 0.5]
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const TOPICS = new Set(['conflict', 'disaster', 'migration', 'humanitarian', 'rights', 'press', 'health', 'politics', 'economy', 'other']);
const LOCS = new Set(['place', 'country', 'source']);

/** What is wrong with [news] (a parsed news.json) at [now]; empty when it may be published. */
export function problems(news, { now = Date.now(), minItems = 60, minFeeds = 0.5 } = {}) {
    const out = [];
    const generated = Date.parse(news?.generated_at), stale = Date.parse(news?.stale_after);
    if (!Number.isFinite(generated)) out.push('no generated_at');
    else if (Math.abs(now - generated) > 15 * 60e3) out.push(`generated_at is ${Math.round((now - generated) / 60e3)} min off the clock`);
    if (!Number.isFinite(stale) || stale <= generated) out.push('stale_after missing or not after generated_at');
    const feeds = Array.isArray(news?.feeds) ? news.feeds : [];
    const answered = feeds.filter(f => Number.isInteger(f.n)).length;
    if (!feeds.length || answered / feeds.length < minFeeds) out.push(`only ${answered} of ${feeds.length} feeds answered`);
    const items = Array.isArray(news?.items) ? news.items : [];
    if (items.length < minItems) out.push(`only ${items.length} headlines (at least ${minItems})`);
    const ids = new Set();
    items.forEach((item, i) => {
        const at = `item ${i}`;
        if (typeof item.id !== 'string' || !/^[0-9a-f]{12}$/.test(item.id)) out.push(`${at}: id`);
        else if (ids.has(item.id)) out.push(`${at}: duplicate id ${item.id}`);
        ids.add(item.id);
        if (typeof item.t !== 'string' || !item.t.trim()) out.push(`${at}: no title`);
        try { if (!/^https?:$/.test(new URL(item.u).protocol)) out.push(`${at}: link not http(s)`); } catch { out.push(`${at}: no link`); }
        if (!Number.isFinite(Date.parse(item.ts)) || Date.parse(item.ts) > now + 60e3) out.push(`${at}: time`);
        if (!(Math.abs(item.lat) <= 90 && Math.abs(item.lng) <= 180)) out.push(`${at}: position`);
        if (!TOPICS.has(item.topic)) out.push(`${at}: topic ${item.topic}`);
        if (!LOCS.has(item.loc)) out.push(`${at}: loc ${item.loc}`);
    });
    return out.slice(0, 20);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
    const args = process.argv.slice(2), arg = name => { const i = args.indexOf(`--${name}`); return i < 0 ? null : args[i + 1]; };
    const file = args.find(a => !a.startsWith('--') && !/^\d/.test(a)) || 'out/news.json';
    const found = problems(JSON.parse(readFileSync(file, 'utf8')), {
        minItems: Number(arg('min-items') || 60), minFeeds: Number(arg('min-feeds') || 0.5)
    });
    if (found.length) {
        console.error(`news.json not published:\n  ${found.join('\n  ')}`);
        process.exit(1);
    }
    console.log('news.json checked');
}

#!/usr/bin/env node
/**
 * Builds the NEWS layer's headlines: the latest items of public RSS and Atom feeds, each placed on the globe from
 * the place named in it and tagged with a topic. Only the headline, a short summary and the link are kept.
 * .github/workflows/news.yml runs it every 15 minutes (dispatched by workers/news-cron; GitHub's own schedule came hours apart) and
 * publishes the result to the news-data branch, which the page reads. Nothing is bundled with the site: an old copy
 * shown as current was worse than none. The file says when it was built (generated_at), when the page should call it
 * stale (stale_after), and how each feed answered (feeds[].n, feeds[].error).
 *
 * Usage: node scripts/build_news.mjs [--out out/news.json] [--gazetteer]
 *   --gazetteer  first rebuilds scripts/news-gazetteer.json from Natural Earth (public domain)
 */
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createLocator, topicOf } from './news_place.mjs';

const args = process.argv.slice(2), arg = name => { const i = args.indexOf(`--${name}`); return i < 0 ? null : args[i + 1] ?? ''; };
const OUT = resolve(arg('out') || 'out/news.json');
const GAZETTEER = join(dirname(fileURLToPath(import.meta.url)), 'news-gazetteer.json');
const UA = 'Q-Radio-Geo/1.0 news reader (+https://github.com/zonkeynet/Q-Radio-Geo)';
const MAX_AGE_H = 48, MAX_ITEMS = 900;
// Built every 15 minutes; past this the page shows the file's age as a warning (js/news.mjs).
const STALE_AFTER_H = 2;

// [name, feed URL, language, home country]. Public feeds offered for readers; only headlines, summaries and links
// are used. A national outlet's headline that names no place is put on its home country, and says so.
const FEEDS = [
    ["tagesschau","https://www.tagesschau.de/xml/rss2","de","DE"],
    ["Deutschlandfunk","https://www.deutschlandfunk.de/nachrichten-100.rss","de","DE"],
    ["netzpolitik.org","https://netzpolitik.org/feed/","de","DE"],
    ["CORRECTIV","https://correctiv.org/feed/","de","DE"],
    ["Reporterre","https://reporterre.net/spip.php?page=backend","fr","FR"],
    ["France 24 Français","https://www.france24.com/fr/rss","fr","FR"],
    ["RTÉ News","https://www.rte.ie/news/rss/news-headlines.xml","en","IE"],
    ["The Journal","https://www.thejournal.ie/feed/","en","IE"],
    ["Swissinfo","https://cdn.prod.swi-services.ch/rss/eng/rssxml/latest-news/rss","en","CH"],
    ["The Kyiv Independent","https://kyivindependent.com/news-archive/rss/","en","UA"],
    ["ERR News","https://news.err.ee/rss","en","EE"],
    ["Voxeurop","https://voxeurop.eu/en/feed/","en"],
    ["Il Post","https://www.ilpost.it/feed","it","IT"],
    ["ANSA Italia","https://www.ansa.it/sito/notizie/topnews/topnews_rss.xml","it","IT"],
    ["elDiario.es","https://www.eldiario.es/rss/","es","ES"],
    ["infoLibre","https://www.infolibre.es/rss","es","ES"],
    ["El País","https://feeds.elpais.com/mrss-s/pages/ep/site/elpais.com/portada","es","ES"],
    ["Europa Press","https://www.europapress.es/rss/rss.aspx?ch=00066","es","ES"],
    ['BBC World', 'https://feeds.bbci.co.uk/news/world/rss.xml', 'en'],
    ['Al Jazeera', 'https://www.aljazeera.com/xml/rss/all.xml', 'en'],
    ['DW', 'https://rss.dw.com/rdf/rss-en-all', 'en'],
    ['France 24', 'https://www.france24.com/en/rss', 'en'],
    ['The Guardian', 'https://www.theguardian.com/world/rss', 'en'],
    ['NPR', 'https://feeds.npr.org/1004/rss.xml', 'en'],
    ['UN News', 'https://news.un.org/feed/subscribe/en/news/all/rss.xml', 'en'],
    ['Euronews', 'https://www.euronews.com/rss', 'en'],
    ['CNA', 'https://www.channelnewsasia.com/rssfeeds/8395986', 'en'],
    ['SCMP', 'https://www.scmp.com/rss/91/feed', 'en'],
    ['Meduza', 'https://meduza.io/rss/en/all', 'en', 'RU'],
    ['Times of Israel', 'https://www.timesofisrael.com/feed/', 'en', 'IL'],
    ['Middle East Eye', 'https://www.middleeasteye.net/rss', 'en'],
    ['Africanews', 'https://www.africanews.com/feed/rss', 'en'],
    ['AllAfrica', 'https://allafrica.com/tools/headlines/rdf/latest/headlines.rdf', 'en'],
    ['MercoPress', 'https://en.mercopress.com/rss', 'en'],
    ['El País English', 'https://feeds.elpais.com/mrss-s/pages/ep/site/english.elpais.com/portada', 'en'],
    ['ANSA English', 'https://www.ansa.it/english/news/english_nr_rss.xml', 'en', 'IT'],
    ['ABC Australia', 'https://www.abc.net.au/news/feed/2942460/rss.xml', 'en', 'AU'],
    ['The Hindu', 'https://www.thehindu.com/news/international/feeder/default.rss', 'en'],
    ['Dawn', 'https://www.dawn.com/feeds/home', 'en', 'PK'],
    ['Daily Maverick', 'https://www.dailymaverick.co.za/dmrss/', 'en', 'ZA'],
    ['Premium Times', 'https://www.premiumtimesng.com/feed', 'en', 'NG'],
    ['Balkan Insight', 'https://balkaninsight.com/feed/', 'en'],
    ['The Moscow Times', 'https://www.themoscowtimes.com/rss/news', 'en', 'RU'],
    ['Buenos Aires Times', 'https://www.batimes.com.ar/feed', 'en', 'AR'],
    ['Asia Times', 'https://asiatimes.com/feed/', 'en'],
    ['Rest of World', 'https://restofworld.org/feed/latest/', 'en'],
    ['ReliefWeb', 'https://reliefweb.int/updates/rss.xml', 'en'],
    ['The New Humanitarian', 'https://www.thenewhumanitarian.org/rss/all.xml', 'en'],
    ['Human Rights Watch', 'https://www.hrw.org/rss/news', 'en'],
    ['Amnesty International', 'https://www.amnesty.org/en/feed/', 'en'],
    ['CPJ', 'https://cpj.org/feed/', 'en'],
    ['Global Voices', 'https://globalvoices.org/feed/', 'en'],
    ['Bellingcat', 'https://www.bellingcat.com/feed/', 'en'],
    ['ICIJ', 'https://www.icij.org/feed/', 'en'],
    ['OCCRP', 'https://www.occrp.org/en/feed', 'en'],
    ['Access Now', 'https://www.accessnow.org/feed/', 'en'],
    ['EFF', 'https://www.eff.org/rss/updates.xml', 'en'],
    ['Statewatch', 'https://www.statewatch.org/feed/', 'en'],
    ['Rai News', 'https://www.rainews.it/rss/tutti', 'it', 'IT'],
    ['Internazionale', 'https://www.internazionale.it/sitemaps/rss.xml', 'it']
];

async function buildGazetteer() {
    const get = async f => (await (await fetch(`https://raw.githubusercontent.com/nvkelso/natural-earth-vector/master/geojson/${f}`)).json()).features;
    const [admin, places] = await Promise.all([get('ne_50m_admin_0_countries.geojson'), get('ne_50m_populated_places_simple.geojson')]);
    const countries = {};
    for (const { properties: p } of admin) {
        const cc = [p.ISO_A2_EH, p.ISO_A2].find(v => /^[A-Z]{2}$/.test(v || ''));
        if (!cc || countries[cc]) continue;
        const names = [...new Set([p.NAME_EN, p.ADMIN, p.NAME_LONG, p.NAME_IT].filter(n => n && n.length > 3))];
        countries[cc] = { n: p.NAME_EN || p.ADMIN, p: [Math.round(p.LABEL_Y * 100) / 100, Math.round(p.LABEL_X * 100) / 100], names };
    }
    countries.EU = { n: 'European Union', p: [50.85, 4.35], names: [] };
    const towns = places.map(f => f.properties).filter(p => (p.adm0cap === 1 || p.pop_max >= 1500000) && /^[A-Z]{2}$/.test(p.iso_a2 || ''))
        .map(p => [p.name, Math.round(p.latitude * 100) / 100, Math.round(p.longitude * 100) / 100, p.iso_a2]);
    writeFileSync(GAZETTEER, JSON.stringify({ source: 'Natural Earth 1:50m (public domain)', countries, places: towns }));
    console.log(`gazetteer: ${Object.keys(countries).length} countries, ${towns.length} places`);
}
if (args.includes('--gazetteer')) await buildGazetteer();
const gaz = JSON.parse(readFileSync(GAZETTEER, 'utf8'));

// ---------- place a headline: a town or hotspot named in it, else a country, else nothing (news_place.mjs) ----------
const { locate, home } = createLocator(gaz);

// ---------- RSS 2.0, RSS 1.0 (RDF) and Atom, read with a few regular expressions ----------
const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', rsquo: '’', lsquo: '‘', ldquo: '“', rdquo: '”', ndash: '–', mdash: '—', hellip: '…', eacute: 'é', egrave: 'è', agrave: 'à', ograve: 'ò', ugrave: 'ù', igrave: 'ì' };
const decode = s => s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) => e[0] === '#' ? String.fromCodePoint(e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : +e.slice(1)) : ENTITIES[e.toLowerCase()] ?? m);
const text = s => decode(decode(String(s || '').replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')).replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();
const field = (block, ...tags) => { for (const t of tags) { const m = block.match(new RegExp(`<${t}\\b[^>]*>([\\s\\S]*?)</${t}>`, 'i')); if (m && text(m[1])) return text(m[1]); } return ''; };
const linkOf = block => field(block, 'link') || (block.match(/<link\b[^>]*rel="alternate"[^>]*href="([^"]+)"/i) || block.match(/<link\b[^>]*href="([^"]+)"/i) || [])[1] || field(block, 'guid');
const safeUrl = v => { try { const u = new URL(decode(v).trim()); return /^https?:$/.test(u.protocol) ? u.href : null; } catch { return null; } };
const clip = (s, n) => s.length > n ? `${s.slice(0, n - 1).replace(/\s+\S*$/, '')}…` : s;

async function readFeed([source, url, lang, cc]) {
    const res = await fetch(url, { headers: { 'User-Agent': UA, Accept: 'application/rss+xml, application/atom+xml, application/xml;q=0.9, */*;q=0.5' }, signal: AbortSignal.timeout(20000) });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const xml = await res.text(), items = [];
    for (const block of xml.match(/<(item|entry)\b[\s\S]*?<\/(item|entry)>/gi) || []) {
        const title = field(block, 'title'), link = safeUrl(linkOf(block)), when = Date.parse(field(block, 'pubDate', 'dc:date', 'updated', 'published'));
        if (!title || !link || !Number.isFinite(when)) continue;
        items.push({ title, link, when, source, lang, cc, summary: clip(field(block, 'description', 'summary', 'content:encoded', 'content'), 260) });
    }
    return items;
}

const now = Date.now(), seen = new Set(), news = [], report = [];
const results = await Promise.allSettled(FEEDS.map(readFeed));
results.forEach((r, i) => report.push(`${r.status === 'fulfilled' ? String(r.value.length).padStart(3) : 'ERR'} ${FEEDS[i][0]}${r.status === 'rejected' ? ` (${r.reason.message})` : ''}`));
for (const item of results.flatMap(r => r.status === 'fulfilled' ? r.value : [])) {
    if (now - item.when > MAX_AGE_H * 36e5) continue;
    item.when = Math.min(item.when, now); // some feeds state the wrong time zone and would sit "in the future" at the top
    const key = item.title.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
    if (seen.has(item.link) || seen.has(key)) continue;
    seen.add(item.link); seen.add(key);
    const where = locate(item.title) || locate(item.summary) || (item.cc ? home(item.cc) : null);
    if (!where) continue; // a world outlet's headline that names no place cannot go on the globe
    const topic = topicOf(item.title, item.summary);
    news.push({ id: createHash('sha1').update(item.link).digest('hex').slice(0, 12), t: clip(item.title, 220), u: item.link, s: item.source, l: item.lang,
        ts: new Date(item.when).toISOString(), ...(item.summary && item.summary !== item.title ? { sum: item.summary } : {}), topic, ...where });
}
news.sort((a, b) => b.ts.localeCompare(a.ts));
const items = news.slice(0, MAX_ITEMS);
mkdirSync(dirname(OUT), { recursive: true });
const built = Date.now();
writeFileSync(OUT, JSON.stringify({ generated_at: new Date(built).toISOString(), stale_after: new Date(built + STALE_AFTER_H * 36e5).toISOString(),
    feeds: FEEDS.map(([name, url, lang], i) => ({ name, url, lang, ...(results[i].status === 'fulfilled' ? { n: results[i].value.length } : { error: String(results[i].reason?.message || 'failed').slice(0, 120) }) })),
    items }));
// The headlines are the outlets' own: shown with their name and a link back, never as full articles.
console.log(report.join('\n'));
console.log(`${items.length} headlines placed: ${items.filter(i => i.loc === 'place').length} at a named place, ${items.filter(i => i.loc === 'country').length} on a country, ${items.filter(i => i.loc === 'source').length} on the outlet's country`);

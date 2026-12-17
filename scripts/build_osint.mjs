#!/usr/bin/env node
/**
 * Independent OSINT candidate generators, preserving Q-Globe's existing JSON schemas.
 * Usage: node scripts/build_osint.mjs --only fires,tor,internet --out out/osint
 * Each requested dataset is attempted independently. A failed dataset is never
 * written. A nonzero exit indicates at least one failure; the report records all.
 * Default --only is all; default output is out/osint, never published data.
 */
import { mkdirSync, existsSync, readFileSync, writeFileSync, renameSync, rmSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { inflateRawSync } from 'node:zlib';
import { createHash, randomUUID } from 'node:crypto';
import { overpassElements } from './lib/overpass.mjs';
import { buildFires, buildTor, buildInternet, FIRMS_SOURCES, TOR_URL, OONI_TESTS, ooniUrl, ooniWindow, csvObjects } from './lib/dynamic_datasets.mjs';
import { validateOsintCandidate, sourceCount } from './lib/dataset_validation.mjs';

const args=Object.fromEntries(process.argv.slice(2).reduce((a,v,i,all)=>v.startsWith('--')?[...a,[v.slice(2),all[i+1]]]:a,[]));
const OUT=resolve(args.out||'out/osint'), BASELINE=resolve(args.baseline||'data'), CACHE=resolve(args.cache||join(tmpdir(),'q-radio-geo-osint'));
if(OUT===BASELINE)throw Error('output must be separate from the published baseline');
const SINCE=Number(args.since)||2024;
if(!Number.isInteger(SINCE)||SINCE<1989||SINCE>new Date().getUTCFullYear())throw Error('invalid --since');
const UA='Q-Radio-Geo/1.0 (+https://github.com/zonkeynet/Q-Radio-Geo)';
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
mkdirSync(OUT,{recursive:true});mkdirSync(CACHE,{recursive:true});
function atomic(path,bytes){
    const tmp=path+'.'+randomUUID()+'.tmp';
    try{writeFileSync(tmp,bytes,{flag:'wx'});renameSync(tmp,path);}
    finally{rmSync(tmp,{force:true});}
}
async function cached(file,url,init={},maxAgeHours=20,maxBytes=256*1024*1024){
    // Include the complete URL in the cache key: different time windows may
    // never accidentally reuse the same OONI response.
    const path=join(CACHE,createHash('sha256').update(url).digest('hex').slice(0,20)+'-'+file);
    if(existsSync(path)&&Date.now()-statSync(path).mtimeMs<maxAgeHours*3600000&&statSync(path).size<=maxBytes)return readFileSync(path);
    for(let attempt=1;attempt<=3;attempt++){
        try{
            const res=await fetch(url,{...init,signal:AbortSignal.timeout(180000),headers:{'User-Agent':UA,...(init.headers||{})}});
            if(!res.ok)throw Error('HTTP '+res.status+' '+new URL(url).hostname);
            if(new URL(res.url||url).protocol!=='https:')throw Error('insecure source redirect');
            if(Number(res.headers.get('content-length'))>maxBytes)throw Error('source exceeds size limit');
            const chunks=[];let n=0;
            for await(const chunk of res.body){n+=chunk.byteLength;if(n>maxBytes)throw Error('source exceeds size limit');chunks.push(Buffer.from(chunk));}
            const buf=Buffer.concat(chunks,n);
            if(!n)throw Error('empty source response');
            atomic(path,buf);return buf;
        }catch(e){
            if(attempt===3){
                if(e?.message==='fetch failed'){
                    // Bound diagnostics to host and error codes: never log headers, URL queries or response bodies.
                    const causes=[e.cause,...(e.cause?.errors||[])];
                    const codes=[...new Set(causes.map(c=>c?.code).filter(c=>typeof c==='string'&&/^[A-Z0-9_]{1,48}$/.test(c)))].slice(0,3);
                    throw Error(`source fetch failed: ${new URL(url).hostname} [${codes.join(',')||'NETWORK_ERROR'}]`);
                }
                throw e;
            }
            await sleep(5000*attempt);
        }
    }
}
function unzipFirst(buf){
    // Find a valid end-of-central-directory record within the ZIP comment limit.
    let e=buf.length-22;
    const min=Math.max(0,buf.length-65557);
    while(e>=min&&buf.readUInt32LE(e)!==0x06054b50)e--;
    if(e<min)throw Error('invalid source ZIP');
    const p=buf.readUInt32LE(e+16);
    if(p+46>buf.length||buf.readUInt32LE(p)!==0x02014b50)throw Error('invalid ZIP central directory');
    const method=buf.readUInt16LE(p+10),size=buf.readUInt32LE(p+20),uncompressed=buf.readUInt32LE(p+24),local=buf.readUInt32LE(p+42);
    if(uncompressed>512*1024*1024||local+30>buf.length||buf.readUInt32LE(local)!==0x04034b50)throw Error('invalid ZIP entry');
    const start=local+30+buf.readUInt16LE(local+26)+buf.readUInt16LE(local+28);
    if(start+size>buf.length||![0,8].includes(method))throw Error('unsupported or truncated ZIP entry');
    const bytes=method===8?inflateRawSync(buf.subarray(start,start+size),{maxOutputLength:512*1024*1024}):buf.subarray(start,start+size);
    if(bytes.length!==uncompressed)throw Error('ZIP size mismatch');
    return bytes;
}
function previous(name){
    const path=join(BASELINE,name+'.json');
    return existsSync(path)?JSON.parse(readFileSync(path,'utf8')):null;
}
const data=(items,sources,extra={})=>({generated_at:new Date().toISOString(),sources,...extra,items});

const clean = (v, max = 100) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
const round = (v, d = 4) => Math.round(v * 10 ** d) / 10 ** d;
const valid = (lat, lng) => Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180 && (lat || lng);
let countries=null;
async function getCountries(){
    if(countries)return countries;
    const ne = JSON.parse(await cached('ne_50m_admin_0.geojson', 'https://raw.githubusercontent.com/nvkelso/natural-earth-vector/master/geojson/ne_50m_admin_0_countries.geojson', {}, 24 * 365));
    countries = ne.features.filter(f => ['Polygon','MultiPolygon'].includes(f.geometry?.type)).map(f => {
        const p = f.properties, iso = [p.ISO_A2_EH, p.ISO_A2, p.WB_A2].find(v => /^[A-Z]{2}$/.test(v || '')) || null;
        const polys = f.geometry.type === 'Polygon' ? [f.geometry.coordinates] : f.geometry.coordinates;
        const bbox = [180, 90, -180, -90];
        for (const poly of polys) for (const [x, y] of poly[0]) { bbox[0] = Math.min(bbox[0], x); bbox[1] = Math.min(bbox[1], y); bbox[2] = Math.max(bbox[2], x); bbox[3] = Math.max(bbox[3], y); }
        return { name: p.NAME_EN || p.ADMIN, iso, polys, bbox, label: [p.LABEL_Y, p.LABEL_X] };
    });
    if(countries.length<150){countries=null;throw Error('incomplete Natural Earth country dataset');}
    return countries;
}
function inRing(x, y, ring) {
    let inside = false;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
        const [xi, yi] = ring[i], [xj, yj] = ring[j];
        if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) inside = !inside;
    }
    return inside;
}
function hostOf(lat, lng) {
    for (const c of countries) {
        if (lng < c.bbox[0] || lng > c.bbox[2] || lat < c.bbox[1] || lat > c.bbox[3]) continue;
        if (c.polys.some(poly => inRing(lng, lat, poly[0]) && !poly.slice(1).some(h => inRing(lng, lat, h)))) return c;
    }
    return null;
}

async function overpass(name, body) {
    const file = join(CACHE, `osm_${name}.json`);
    if (existsSync(file) && Date.now() - statSync(file).mtimeMs < 7 * 864e5) return JSON.parse(readFileSync(file, 'utf8')).elements || [];
    const elements = await overpassElements(body, name);
    if (!Array.isArray(elements) || elements.length === 0) throw Error('empty OSM source '+name);
    atomic(file, JSON.stringify({ elements }));
    return elements;
}
const osmPoint = el => el.type === 'node' ? [el.lat, el.lon] : el.center ? [el.center.lat, el.center.lon] : [NaN, NaN];
const osmId = el => `${el.type[0]}${el.id}`;
const osmName = t => clean(t['name:en'] || t.name || t.official_name || '', 90);
const safeUrl = v => { try { const u = new URL(String(v).trim()); return ['http:', 'https:'].includes(u.protocol) ? u.href : undefined; } catch { return undefined; } };
async function buildEmbassies() {
    await getCountries();
    const diplomatic = await overpass('diplomatic', '[out:json][timeout:900];nwr["diplomatic"~"^(embassy|consulate|high_commission|permanent_mission|delegation|liaison)$"];out center tags;');
    const embassies = [];
    for (const el of diplomatic) {
        const [lat, lng] = osmPoint(el), t = el.tags || {};
        if (!valid(lat, lng)) continue;
        const kind = /consulate/.test(t.diplomatic) ? 'CONSULATE' : /embassy|high_commission/.test(t.diplomatic) ? 'EMBASSY' : 'MISSION';
        const host = hostOf(lat, lng);
        const it = { id: osmId(el), kind, name: osmName(t), lat: round(lat), lng: round(lng) };
        const from = String(t.country || '').toUpperCase().split(/[;,]/)[0].trim();
        if (/^[A-Z]{2}$/.test(from)) it.from = from;
        if (host) { it.host = host.name; if (host.iso) it.hostCc = host.iso; }
        if (clean(t['addr:city'])) it.city = clean(t['addr:city'], 50);
        if (clean(t.phone || t['contact:phone'])) it.phone = clean(t.phone || t['contact:phone'], 40);
        const web = safeUrl(t.website || t['contact:website']); if (web) it.web = web;
        if (t.diplomatic === 'consulate' && clean(t.consulate)) it.sub = clean(t.consulate, 30);
        embassies.push(it);
    }
    // Refugee camps and facilities for refugees, migrants and asylum seekers (shelters, reception centres).
    const refugeEls = await overpass('refugee', '[out:json][timeout:900];(nwr["amenity"="refugee_site"];nwr["social_facility:for"~"(^|;)(refugee|migrant|asylum_seeker)(;|$)"];);out center tags;');
    for (const el of refugeEls) {
        const [lat, lng] = osmPoint(el), t = el.tags || {};
        if (!valid(lat, lng)) continue;
        const host = hostOf(lat, lng);
        const it = { id: osmId(el), kind: 'REFUGE', name: osmName(t), lat: round(lat), lng: round(lng) };
        if (host) { it.host = host.name; if (host.iso) it.hostCc = host.iso; }
        if (clean(t['addr:city'])) it.city = clean(t['addr:city'], 50);
        if (clean(t.operator)) it.operator = clean(t.operator, 60);
        const detail = t.amenity === 'refugee_site' ? clean(t.refugee_site || t['refugee_site:type'] || 'refugee site', 40)
            : clean([t.social_facility, t['social_facility:for']].filter(Boolean).join(' for '), 60);
        if (detail) it.detail = detail;
        if (clean(t.phone || t['contact:phone'])) it.phone = clean(t.phone || t['contact:phone'], 40);
        const web = safeUrl(t.website || t['contact:website']); if (web) it.web = web;
        embassies.push(it);
    }
    return data(embassies,{osm:'© OpenStreetMap contributors, ODbL — https://www.openstreetmap.org/copyright'});
}
async function buildSecurity() {
    await getCountries();
    const prisonEls = await overpass('prisons', '[out:json][timeout:900];nwr["amenity"="prison"];out center tags;');
    const militaryEls = await overpass('military', '[out:json][timeout:900];nwr["military"~"^(base|naval_base|airfield)$"];out center tags;');
    const borderEls = await overpass('border_control', '[out:json][timeout:900];nwr["barrier"="border_control"];out center tags;');
    const security = [];
    for (const [els, kindOf] of [[prisonEls, () => 'PRISON'], [militaryEls, t => ({ base: 'MILITARY BASE', naval_base: 'NAVAL BASE', airfield: 'MILITARY AIRFIELD' })[t.military]],
        [borderEls, () => 'BORDER CONTROL']]) {
        for (const el of els) {
            const [lat, lng] = osmPoint(el), t = el.tags || {};
            if (!valid(lat, lng)) continue;
            const host = hostOf(lat, lng);
            const it = { id: osmId(el), kind: kindOf(t), name: osmName(t), lat: round(lat), lng: round(lng) };
            if (host) { it.host = host.name; if (host.iso) it.hostCc = host.iso; }
            if (clean(t.operator)) it.operator = clean(t.operator, 60);
            if (clean(t['prison:type'] || t.prison_type || t.border_type)) it.detail = clean(t['prison:type'] || t.prison_type || t.border_type, 40);
            if (clean(t.access) && t.access !== 'yes') it.access = clean(t.access, 20);
            security.push(it);
        }
    }
    return data(security,{osm:'© OpenStreetMap contributors, ODbL — https://www.openstreetmap.org/copyright'});
}
async function buildConflict() {
    const UCDP = 'https://ucdp.uu.se/downloads';
    const VIOLENCE = { 1: 'State-based', 2: 'Non-state', 3: 'One-sided' };
    const conflict = [], conflictIds = new Set(), sourceReports = [];
    const cols = ['id', 'year', 'type_of_violence', 'conflict_name', 'dyad_name', 'side_a', 'side_b', 'where_prec', 'where_description', 'adm_1', 'country', 'latitude', 'longitude', 'date_start', 'date_end', 'deaths_civilians', 'best'];
    function addConflict(r) {
        if (+r.year < SINCE || conflictIds.has(r.id)) return;
        const lat = +r.latitude, lng = +r.longitude;
        if (!valid(lat, lng)) return;
        conflictIds.add(r.id);
        const it = { id: `u${r.id}`, kind: VIOLENCE[r.type_of_violence] || 'Other', d: r.date_start.slice(0, 10), lat: round(lat), lng: round(lng),
            conflict: clean(r.conflict_name, 90), a: clean(r.side_a, 70), b: clean(r.side_b, 70), cc: clean(r.country, 50), best: sourceCount(r.best), prec: +r.where_prec || 0 };
        if (r.date_end && r.date_end.slice(0, 10) !== it.d) it.d2 = r.date_end.slice(0, 10);
        if (clean(r.where_description)) it.place = clean(r.where_description, 90);
        if (clean(r.adm_1)) it.adm = clean(r.adm_1, 60);
        if (sourceCount(r.deaths_civilians)) it.civ = sourceCount(r.deaths_civilians);
        conflict.push(it);
    }
    const gedUrl = `${UCDP}/ged/ged261-csv.zip`, gedRaw = await cached('ged261-csv.zip', gedUrl, {}, 24 * 30);
    const gedText = new TextDecoder('utf-8', { fatal: true }).decode(unzipFirst(gedRaw));
    sourceReports.push({id:'ucdp-ged',url:gedUrl,raw_sha256:createHash('sha256').update(gedRaw).digest('hex')});
    for (const r of csvObjects(gedText, cols)) addConflict(r);
    const page = (await cached('ucdp_downloads.html', `${UCDP}/`, {}, 24)).toString('utf8');
    const candidates = [...new Set([...page.matchAll(/href="(https:\/\/ucdp\.uu\.se\/downloads\/candidateged\/GEDEvent_v[\w.]+\.csv)"/g)].map(m => m[1]))];
    for (const url of candidates) {
        const raw = await cached(url.split('/').pop(), url, {}, 24 * 7), text = new TextDecoder('utf-8', { fatal: true }).decode(raw);
        sourceReports.push({id:url.split('/').pop(),url,raw_sha256:createHash('sha256').update(raw).digest('hex')});
        for (const r of csvObjects(text, cols)) addConflict(r);
    }
    conflict.sort((x, y) => y.d.localeCompare(x.d));
    return data(conflict,{ucdp:`UCDP Georeferenced Event Dataset 26.1 and candidate events, ${SINCE}– (CC BY 4.0) — https://ucdp.uu.se`},{since:SINCE,latest_event:conflict[0]?.d||null,source_reports:sourceReports});
}
async function buildWifi() {
    await getCountries();
    const wifiEls = await overpass('wifi', '[out:json][timeout:900];nwr["internet_access"~"^(wlan|yes|public)$"]["internet_access:fee"~"^(no|customers|donation)$"];out center tags;');
    const PLACE_KEYS = ['amenity', 'shop', 'tourism', 'leisure', 'office', 'public_transport', 'railway', 'aeroway', 'building'];
    const wifi = [];
    for (const el of wifiEls) {
        const [lat, lng] = osmPoint(el), t = el.tags || {};
        if (!valid(lat, lng)) continue;
        const key = PLACE_KEYS.find(k => t[k] && t[k] !== 'yes');
        const it = { id: osmId(el), name: osmName(t), lat: round(lat), lng: round(lng), fee: t['internet_access:fee'] };
        if (key) it.kind = clean(t[key], 30);
        const host = hostOf(lat, lng); if (host?.iso) it.cc = host.iso;
        if (clean(t['addr:city'])) it.city = clean(t['addr:city'], 50);
        if (clean(t['internet_access:ssid'])) it.ssid = clean(t['internet_access:ssid'], 40);
        if (clean(t['internet_access:operator'] || t.operator)) it.op = clean(t['internet_access:operator'] || t.operator, 50);
        if (clean(t.opening_hours)) it.hours = clean(t.opening_hours, 60);
        wifi.push(it);
    }
    return data(wifi,{osm:'© OpenStreetMap contributors, ODbL — https://www.openstreetmap.org/copyright'});
}
async function buildMigration() {
    const CORRIDORS = [
        ['MED_C', /^Central Mediterranean$/],
        ['MED_SEA', /Mediterranean|Canary Islands/],
        ['EUROPE', /Balkans|to the UK|Türkiye-Europe|Belarus-EU|Italy to France|Ukraine to Europe|^Europe$/],
        ['AMERICAS', /US-Mexico|Darien|Caribbean|Puerto Rico|Dominican Republic|America/],
        ['AFRICA', /Sahara|EHOA|Horn of Africa|Southern Africa|Mayotte|DRC to Uganda|Africa/],
        ['ASIA', /Afghanistan|Iran|Syria to Türkiye|Bengal|Andaman|Naf River|Asia/]
    ];
    const corridorOf = (route, region) => (CORRIDORS.find(([, re]) => route && re.test(route)) || CORRIDORS.find(([, re]) => re.test(region)) || ['OTHER'])[0];
    const MMP_COLS = ['Main ID', 'Incident Type', 'Region of Incident', 'Incident Date', 'Number of Dead', 'Minimum Estimated Number of Missing', 'Number of Survivors',
        'Number of Females', 'Number of Males', 'Number of Children', 'Country of Origin', 'Cause of Death', 'Country of Incident', 'Migration Route',
        'Location of Incident', 'Coordinates', 'Information Source', 'URL', 'Source Quality'];
    const sourceUrl = 'https://missingmigrants.iom.int/sites/g/files/tmzbdl601/files/report-migrant-incident/Missing_Migrants_Global_Figures_allData.csv';
    const raw = await cached('mmp_all.csv', sourceUrl, {}, 24), mmpText = new TextDecoder('utf-8', { fatal: true }).decode(raw);
    const migration = [], rejected = { location_or_date: 0, count: 0 };
    let rows = 0, eligible = 0;
    for (const r of csvObjects(mmpText, MMP_COLS)) {
        rows++;
        const [lat, lng] = r.Coordinates.split(',').map(Number);
        if (!valid(lat, lng) || !/^\d{4}-\d{2}-\d{2}/.test(r['Incident Date'])) { rejected.location_or_date++; continue; }
        eligible++;
        let counts;
        try { counts = Object.fromEntries([['dead','Number of Dead'],['miss','Minimum Estimated Number of Missing'],['surv','Number of Survivors'],['f','Number of Females'],['m','Number of Males'],['ch','Number of Children']].map(([key,col])=>[key,sourceCount(r[col])])); }
        catch { rejected.count++; continue; }
        const route = clean(r['Migration Route'], 60), region = clean(r['Region of Incident'], 40);
        const it = { id: clean(r['Main ID'], 30), d: r['Incident Date'].slice(0, 10), g: corridorOf(route, region), lat: round(lat), lng: round(lng),
            dead: counts.dead, miss: counts.miss };
        if (route) it.route = route;
        if (region) it.region = region;
        for (const k of ['surv','f','m','ch']) if (counts[k]) it[k] = counts[k];
        for (const [k, col, max] of [['cause', 'Cause of Death', 90], ['cc', 'Country of Incident', 60], ['place', 'Location of Incident', 160], ['origin', 'Country of Origin', 120], ['src', 'Information Source', 120]]) {
            if (clean(r[col]) && !/^unknown$/i.test(clean(r[col]))) it[k] = clean(r[col], max);
        }
        const url = safeUrl(String(r.URL).split(/[\s,;]+/)[0]); if (url) it.url = url;
        const q = Math.max(0, ...String(r['Source Quality']).split(',').map(Number).filter(Number.isFinite)); if (q) it.q = q;
        if (r['Incident Type'] !== 'Incident') it.type = clean(r['Incident Type'], 40);
        migration.push(it);
    }
    migration.sort((x, y) => y.d.localeCompare(x.d));
    if (!eligible || rejected.count / eligible > .01) throw Error('IOM invalid count rate exceeds 1%; review source');
    return data(migration,{iom:"IOM's Missing Migrants Project (CC BY 4.0), locations often approximate — https://missingmigrants.iom.int"},
        {latest_event:migration[0]?.d||null,source_reports:[{id:'iom',url:sourceUrl,raw_sha256:createHash('sha256').update(raw).digest('hex'),rows,accepted:migration.length,rejected}]});
}

async function refreshFires(){
    await getCountries();
    const inputs={};
    for(const s of FIRMS_SOURCES)inputs[s.id]=(await cached('firms-'+s.id+'.csv',s.url,{},1,64*1024*1024)).toString('utf8');
    return buildFires(inputs,{hostOf});
}
async function refreshTor(){
    const labels=await getCountries(),points=Object.fromEntries(labels.filter(c=>c.iso&&valid(+c.label[0],+c.label[1])).map(c=>[c.iso.toLowerCase(),[round(+c.label[0],2),round(+c.label[1],2)]]));
    const raw=await cached('onionoo.json',TOR_URL,{},1,32*1024*1024);
    const result=buildTor(JSON.parse(raw.toString('utf8')),points,{previous:previous('tor')});
    result.source_reports[0].raw_sha256=createHash('sha256').update(raw).digest('hex');
    return result;
}
async function refreshInternet(){
    const labels=await getCountries(),now=Date.now(),window=ooniWindow(now),responses={},hashes={};
    for(const test of Object.keys(OONI_TESTS)){
        const raw=await cached('ooni-'+test+'.json',ooniUrl(test,window),{},12,8*1024*1024);
        hashes[test]=createHash('sha256').update(raw).digest('hex');
        responses[test]=JSON.parse(raw.toString('utf8'));
        await sleep(1000);
    }
    const result=buildInternet(responses,labels,{now,window,previous:previous('internet')});
    for(const source of result.source_reports)source.raw_sha256=hashes[source.id];
    return result;
}
const BUILDERS={fires:refreshFires,tor:refreshTor,internet:refreshInternet,conflict:buildConflict,migration:buildMigration,embassies:buildEmbassies,security:buildSecurity,wifi:buildWifi};
const selected=args.only&&args.only!=='all'?[...new Set(args.only.split(','))]:Object.keys(BUILDERS);
if(!selected.length||selected.some(n=>!Object.hasOwn(BUILDERS,n)))throw Error('unknown dataset; allowed: '+Object.keys(BUILDERS).join(','));
const report={schema_version:1,started_at:new Date().toISOString(),datasets:[]};
for(const name of selected){
    try{
        const before=previous(name),result=await BUILDERS[name]();
        const stats=validateOsintCandidate(name,result,before);
        const bytes=JSON.stringify(result);
        atomic(join(OUT,name+'.json'),bytes);
        report.datasets.push({id:name,status:'candidate',bytes:Buffer.byteLength(bytes),sha256:createHash('sha256').update(bytes).digest('hex'),...stats});
        console.log(name+': validated candidate ('+stats.records+' records)');
    }catch(e){
        const reason=String(e?.message||e).slice(0,400);
        console.error(name+': rejected: '+reason);
        report.datasets.push({id:name,status:'failed',reason});
    }
}
report.finished_at=new Date().toISOString();
if(args.report)atomic(resolve(args.report),JSON.stringify(report,null,2)+'\n');
console.log(JSON.stringify(report,null,2));
if(report.datasets.some(d=>d.status==='failed'))process.exitCode=1;

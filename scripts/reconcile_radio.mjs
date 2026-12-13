#!/usr/bin/env node
// Reconcile a fresh export with the published radio catalogue, without weakening HTTPS policy.
// The report accounts for every previous ID. A successful sample is an observation, not a playback guarantee.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expandStations } from '../js/catalog.mjs';
import { encodeStations } from './stations_format.mjs';
import { probeRadio, publicHttps } from './probe_radio.mjs';

const norm = v => String(v ?? '').normalize('NFD').replace(/\p{M}/gu,'').toLowerCase().replace(/[^\p{L}\p{N}]+/gu,' ').trim();
const key = (...v) => JSON.stringify(v);
const idOK = id => typeof id === 'string' && /^[0-9a-f]{12,32}$/.test(id);
const geoOK = p => p && typeof p.id === 'string' && typeof p.country === 'string' && typeof p.city === 'string' &&
    Number.isFinite(p.lat) && Number.isFinite(p.lng) && Math.abs(p.lat)<=90 && Math.abs(p.lng)<=180;
const unique = (rows,fn) => {
    const m=new Map();
    for(const row of rows){const k=fn(row);if(k!==null)m.set(k,m.has(k)?null:row);}
    return m;
};
const canonical = s => publicHttps(s.stream_url);
const home = s => {
    try {const u=new URL(s.homepage);if(!/^https?:$/.test(u.protocol)||u.username||u.password)return '';
        return u.hostname.replace(/^www\./,'').toLowerCase()+u.pathname.replace(/\/+$/,'');}
    catch{return '';}
};
export const CURATED = [{
    title:'Radio Mitology 70-80', country:'Italy', cities:['Florence','Firenze'],
    homepage:'https://mitology.it/', stream_url:'https://stream9.xdevel.com/audio2s977583-3054/stream/icecast.audio',
    evidence:'https://tingfm.com/radio/44612', official_page:'https://mitology.it/come-ascoltarci/'
}];

export async function reconcile(previous,fresh,{probe=probeRadio,curated=CURATED,concurrency=24}={}){
    const old=previous.stations, next=[], rejectedFresh=[];
    assert.ok(Array.isArray(old)&&Array.isArray(fresh.stations),'invalid catalogue arrays');
    const oldPlaces=new Map(previous.places.map(p=>[p.id,p]));
    const points=new Map(fresh.places.map(p=>[p.id,{...p}]));
    assert.ok(old.length&&fresh.stations.length,'empty catalogue');
    assert.equal(new Set(old.map(s=>s.id)).size,old.length,'duplicate previous IDs');
    // Keep the accepted subset strict, but quarantine individual malformed upstream records.
    for(const row of fresh.stations){
        const reason=!row||!idOK(row.id)?'invalid ID':
            !geoOK(points.get(row.place_id))?'invalid geographic reference':
            !canonical(row)?'invalid public HTTPS URL':
            typeof row.title!=='string'||!norm(row.title)?'empty normalized title':null;
        if(reason){rejectedFresh.push({id:row?.id??null,title:typeof row?.title==='string'?row.title.slice(0,100):null,reason});continue;}
        next.push({...row});
    }
    const maxRejected=Math.max(1,Math.floor(fresh.stations.length*0.005));
    if(rejectedFresh.length)console.warn('Quarantined fresh records:',rejectedFresh.length,'of',fresh.stations.length);
    assert.ok(next.length&&rejectedFresh.length<=maxRejected,'fresh catalogue is materially malformed');
    assert.equal(new Set(next.map(s=>s.id)).size,next.length,'duplicate fresh IDs');
    const country=(p,s)=>p.get(s.place_id)?.country;
    // Country + exact name + same stream is the strongest equivalent record.
    // Homepage alone is insufficient because many networks share a website.
    const exact=(p,s)=>canonical(s)&&country(p,s)&&norm(s.title)?key(country(p,s),norm(s.title),canonical(s)):null;
    const named=(p,s)=>country(p,s)&&home(s)&&norm(s.title)?key(country(p,s),s.place_id,norm(s.title),home(s)):null;
    const oldExact=unique(old,s=>exact(oldPlaces,s)),newExact=unique(next,s=>exact(points,s));
    const oldNamed=unique(old,s=>named(oldPlaces,s)),newNamed=unique(next,s=>named(points,s));
    const ids=new Set(next.map(s=>s.id)),oldIds=new Set(old.map(s=>s.id));
    const report={old:old.length,fresh:fresh.stations.length,fresh_accepted:next.length,rejected_fresh:rejectedFresh,unchanged_ids:0,reused_ids:0,recovered:0,aliases:[],unavailable:[],curated:[],curated_added:0};
    for(const row of next){
        if(oldIds.has(row.id)){report.unchanged_ids++;continue;}
        const a=exact(points,row),b=named(points,row);
        const match=(a&&newExact.get(a)===row?oldExact.get(a):null)||(b&&newNamed.get(b)===row?oldNamed.get(b):null);
        if(match&&!ids.has(match.id)&&idOK(match.id)){ids.delete(row.id);row.id=match.id;ids.add(row.id);report.reused_ids++;}
    }
    const aliases=Object.create(null),exactIndex=new Map(),namedIndex=new Map(),placeTitle=new Map();
    function index(row){
        for(const [m,k] of [[exactIndex,exact(points,row)],[namedIndex,named(points,row)],[placeTitle,key(row.place_id,norm(row.title))]]){
            if(k!==null)m.set(k,m.has(k)?null:row);
        }
    }
    for(const row of next)index(row);
    function equivalent(row){
        const p=points.get(row.place_id);
        return exactIndex.get(exact(oldPlaces,row))||namedIndex.get(named(oldPlaces,row))||
            (p&&p.country===country(oldPlaces,row)?placeTitle.get(key(row.place_id,norm(row.title))):null);
    }
    function add(row,point){
        const present=points.get(point.id);
        if(!geoOK(point)||(present&&present.country!==point.country)||ids.has(row.id))return false;
        if(!present)points.set(point.id,{...point});
        next.push(row);ids.add(row.id);index(row);return true;
    }
    function alias(row,target){
        aliases[row.id]=target.id;
        report.aliases.push({id:row.id,title:row.title,target:target.id,reason:'equivalent current station'});
    }
    const seenProbe=new Map();
    const checked=url=>{
        if(!seenProbe.has(url))seenProbe.set(url,Promise.resolve().then(()=>probe(url)).catch(e=>({ok:false,reason:String(e.message||e)})));
        return seenProbe.get(url);
    };
    const priorManual=previous.summary.manual_station_sources||{},manual=Object.create(null);
    for(const row of next)if(priorManual[row.id]?.stream_url===row.stream_url)manual[row.id]=priorManual[row.id];
    // Curated records have a separately recorded source; never add a broken URL as a playable station.
    for(const c of curated){
        const url=publicHttps(c.stream_url);
        const exists=next.find(s=>country(points,s)===c.country&&(canonical(s)===url||
            (c.title==='Radio Mitology 70-80'&&/\bmitology\b/i.test(s.title)&&home(s)==='mitology.it')));
        if(exists){
            const result=await checked(canonical(exists));
            report.curated.push({title:c.title,status:result.ok?'existing stream sampled':'existing stream probe failed',id:exists.id,...(!result.ok?{reason:result.reason}:{})});
            continue;
        }
        const point=[...points.values(),...oldPlaces.values()].find(p=>p.country===c.country&&!p.loc&&c.cities.some(n=>norm(n)===norm(p.city)));
        if(!url||!point){report.curated.push({title:c.title,status:'missing safe URL or city'});continue;}
        const result=await checked(url);
        if(!result.ok){report.curated.push({title:c.title,status:'probe failed',reason:result.reason});continue;}
        const id=createHash('sha256').update(key(c.country,c.title)).digest('hex').slice(0,24);
        if(!add({id,place_id:point.id,title:c.title,stream_url:url,homepage:c.homepage,...(result.kind==='hls'?{hls:1}:{})},point)){
            report.curated.push({title:c.title,status:'ID or place collision'});continue;
        }
        manual[id]={homepage:c.homepage,evidence:c.evidence,official_page:c.official_page,stream_url:url};
        report.curated.push({title:c.title,status:'added after media sample',id});report.curated_added++;
    }
    const todo=[];
    for(const row of old){
        if(ids.has(row.id))continue;
        const point=oldPlaces.get(row.place_id),url=canonical(row);
        if(!idOK(row.id)||!geoOK(point)||!url||!norm(row.title)){report.unavailable.push({id:row.id,title:row.title,reason:'invalid prior record'});continue;}
        const match=equivalent(row);
        if(match){alias(row,match);continue;}
        todo.push({row,point,url});
    }
    const results=new Array(todo.length);
    let cursor=0;
    await Promise.all(Array.from({length:Math.max(1,Math.min(32,concurrency,todo.length))},async()=>{
        for(;;){const i=cursor++;if(i>=todo.length)return;results[i]=await checked(todo[i].url);}
    }));
    for(let i=0;i<todo.length;i++){
        const {row,point,url}=todo[i],result=results[i],match=equivalent(row);
        if(match){alias(row,match);continue;}
        if(!result.ok){report.unavailable.push({id:row.id,title:row.title,reason:result.reason||'probe failed'});continue;}
        if(!add({...row,stream_url:url},point)){report.unavailable.push({id:row.id,title:row.title,reason:'place or ID collision'});continue;}
        if(priorManual[row.id]?.stream_url===row.stream_url)manual[row.id]=priorManual[row.id];
        report.recovered++;
    }
    // Preserve older direct links where their target can still be resolved without a chain or ambiguity.
    for(const [id,target] of Object.entries(previous.summary.station_aliases||{})){
        if(!idOK(id)||ids.has(id)||!idOK(target)||id===target)continue;
        const resolved=ids.has(target)?target:aliases[target];
        if(resolved&&ids.has(resolved)&&!aliases[id])aliases[id]=resolved;
    }
    const counts=new Map();
    for(const row of next)counts.set(row.place_id,(counts.get(row.place_id)||0)+1);
    const places=[...points.values()].filter(p=>counts.has(p.id)).map(p=>({...p,count:counts.get(p.id)}))
        .sort((a,b)=>a.country.localeCompare(b.country)||b.count-a.count);
    const cByName=new Map([...previous.countries,...fresh.countries].map(c=>[c.country,c]));
    const totals=new Map();
    for(const p of places){const c=totals.get(p.country)||{stations_count:0,cities_count:0};c.stations_count+=p.count;c.cities_count+=p.loc?0:1;totals.set(p.country,c);}
    const countries=[...totals].map(([country,counts])=>{const c=cByName.get(country);assert.ok(c,'unknown country '+country);return {...c,...counts};}).sort((a,b)=>a.country.localeCompare(b.country));
    const generated_at=new Date().toISOString();
    const summary={...fresh.summary,generated_at,stations:next.length,places:places.length,countries:countries.length,hls_stations:next.filter(s=>s.hls).length,
        location_precision:{city:next.filter(s=>!points.get(s.place_id).loc).length,region:next.filter(s=>points.get(s.place_id).loc==='r').length,national:next.filter(s=>points.get(s.place_id).loc==='n').length},
        sources:{...fresh.summary.sources,reconciled:'Previous published catalogue; missing records retained only after public HTTPS media observation',curated:'Documented manual candidates; source URLs per station in manual_station_sources'},
        manual_station_sources:manual,station_aliases:aliases};
    report.final=next.length;
    report.missing_previous_ids=old.filter(s=>!ids.has(s.id)).length;
    assert.equal(report.missing_previous_ids,report.aliases.length+report.unavailable.length,'unaccounted previous station IDs');
    assert.equal(new Set(next.map(s=>s.id)).size,next.length);
    assert.equal(places.reduce((a,p)=>a+p.count,0),next.length);
    assert.equal(countries.reduce((a,p)=>a+p.stations_count,0),next.length);
    for(const [id,target] of Object.entries(aliases))assert.ok(!ids.has(id)&&ids.has(target),'invalid alias target');
    return {stations:next,places,countries,summary,report};
}
function load(dir){
    const read=n=>JSON.parse(readFileSync(join(dir,n+'.json'),'utf8'));
    const stations=expandStations(read('stations'));assert.ok(Array.isArray(stations),'invalid station file');
    return {stations,places:read('places'),countries:read('countries'),summary:read('summary')};
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
    const [oldDir,newDir,reportPath]=process.argv.slice(2);
    if(!oldDir||!newDir||!reportPath)throw Error('Usage: reconcile_radio.mjs OLD_DIR NEW_DIR REPORT_JSON');
    const result=await reconcile(load(oldDir),load(newDir));
    for(const k of ['places','countries','summary'])writeFileSync(join(newDir,k+'.json'),JSON.stringify(result[k]));
    writeFileSync(join(newDir,'stations.json'),JSON.stringify(encodeStations(result.stations,result.summary.generated_at)));
    writeFileSync(reportPath,JSON.stringify(result.report,null,2));
    const {aliases,unavailable,rejected_fresh,...small}=result.report;
    console.log(JSON.stringify({...small,aliases:aliases.length,unavailable:unavailable.length,rejected_fresh:rejected_fresh.length},null,2));
}

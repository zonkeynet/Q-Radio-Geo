// Independent, deterministic transformers for Q-Globe's fast-changing public datasets.
// No network or filesystem I/O here: the runner supplies source bytes and a clock.
import { createHash } from 'node:crypto';

const HOUR=3600000, DAY=24*HOUR;
const fail=message=>{throw new Error(message);};
const require=(condition,message)=>{if(!condition)fail(message);};
const stamp=ms=>new Date(ms).toISOString();
const round=(v,d=4)=>Math.round(v*10**d)/10**d;
const sha=text=>createHash('sha256').update(text).digest('hex');
const coord=(lat,lng)=>Number.isFinite(lat)&&Number.isFinite(lng)&&Math.abs(lat)<=90&&Math.abs(lng)<=180;
const number=v=>typeof v==='number'||(typeof v==='string'&&v.trim()!=='')?Number(v):NaN;
const integer=v=>{const n=number(v);require(Number.isSafeInteger(n)&&n>=0,'invalid measurement counter');return n;};

export const FIRMS_SOURCES=Object.freeze([
    Object.freeze({id:'J',name:'NOAA-20',codes:['N20','NOAA-20','J1','1'],url:'https://firms.modaps.eosdis.nasa.gov/data/active_fire/noaa-20-viirs-c2/csv/J1_VIIRS_C2_Global_24h.csv'}),
    Object.freeze({id:'J2',name:'NOAA-21',codes:['N21','NOAA-21','J2','2'],url:'https://firms.modaps.eosdis.nasa.gov/data/active_fire/noaa-21-viirs-c2/csv/J2_VIIRS_C2_Global_24h.csv'})
]);
export const TOR_FIELDS='nickname,fingerprint,or_addresses,exit_addresses,country,as,as_name,flags,advertised_bandwidth,consensus_weight_fraction,guard_probability,middle_probability,exit_probability,first_seen,platform';
export const TOR_URL='https://onionoo.torproject.org/details?running=true&type=relay&fields='+TOR_FIELDS;
export const OONI_TESTS=Object.freeze({web_connectivity:'Websites',tor:'Tor',signal:'Signal',whatsapp:'WhatsApp',telegram:'Telegram',facebook_messenger:'Messenger',psiphon:'Psiphon'});

// CSV is parsed strictly enough to distinguish a broken response from a genuinely
// empty source. Quoted commas/newlines, escaped quotes, CRLF and BOM are supported.
export function* csvRows(text){
    text=String(text).replace(/^\uFEFF/,'');
    let row=[],value='',quoted=false,closed=false;
    for(let i=0;i<text.length;i++){
        const c=text[i];
        if(quoted){
            if(c==='"'&&text[i+1]==='"'){value+='"';i++;}
            else if(c==='"'){quoted=false;closed=true;}
            else value+=c;
        }else if(c===','||c==='\n'||c==='\r'){
            row.push(value);value='';closed=false;
            if(c!==','){
                if(c==='\r'&&text[i+1]==='\n')i++;
                yield row;row=[];
            }
        }else if(c==='"'){require(!closed&&value==='','invalid CSV quote');quoted=true;}
        else{require(!closed,'invalid CSV suffix');value+=c;}
    }
    require(!quoted,'unterminated CSV field');
    if(row.length||value!==''||closed){row.push(value);yield row;}
}
export function* csvObjects(text,columns){
    const iter=csvRows(text),head=iter.next().value;
    require(Array.isArray(head)&&new Set(head).size===head.length,'missing or duplicate CSV header');
    const indices=columns.map(c=>head.indexOf(c));
    require(indices.every(i=>i>=0),'CSV is missing required columns: '+columns.filter((_,i)=>indices[i]<0).join(', '));
    for(const row of iter){
        if(row.length===1&&row[0]==='')continue;
        require(row.length===head.length,'truncated CSV row');
        yield Object.fromEntries(columns.map((c,i)=>[c,row[indices[i]]]));
    }
}
function utc(date,time){
    date=date.trim();time=time.trim();
    // A compact HHMM value or an explicitly formatted UTC minute. Never
    // infer a timezone or accept a calendar rollover (e.g. February 30).
    if(/^\d{2}:\d{2}$/.test(time))time=time.replace(':','');
    if(!/^\d{4}-\d{2}-\d{2}$/.test(date)||!/^\d{1,4}$/.test(time))return NaN;
    const h=time.padStart(4,'0'),v=date+'T'+h.slice(0,2)+':'+h.slice(2)+':00.000Z',ms=Date.parse(v);
    return Number.isFinite(ms)&&stamp(ms)===v?ms:NaN;
}
const FIRE_CONFIDENCE=Object.freeze({l:'l',low:'l',n:'n',nominal:'n',h:'h',high:'h'});
const FIRE_DAY_NIGHT=Object.freeze({D:'D',DAY:'D',N:'N',NIGHT:'N'});
const FIRE_COLUMNS=['latitude','longitude','bright_ti4','acq_date','acq_time','satellite','confidence','frp','daynight'];
// Bounded diagnostics: never emit arbitrary CSV strings, coordinates or full
// downloaded files into CI logs. These are counts, not a bypass of quality gates.
function recordToken(set,raw){
    const token=String(raw).trim();
    if(set.size<4)set.add(/^[a-zA-Z0-9 .:_-]{1,24}$/.test(token)?token:'[invalid]');
}
function diagnosticText(invalid,tokens,now){
    return JSON.stringify({fields:Object.fromEntries(Object.entries(invalid).filter(([,n])=>n)),
        sat:[...tokens.sat],conf:[...tokens.conf],time:[...tokens.time],date:[...tokens.date],clock:stamp(now)});
}
export function buildFires(inputs,{now=Date.now(),hostOf=()=>null}={}){
    const items=[],reports=[],seen=new Set();
    require(Number.isFinite(now),'invalid clock');
    for(const source of FIRMS_SOURCES){
        const raw=inputs[source.id];
        require(typeof raw==='string'&&raw.length>0,source.name+' response missing');
        let total=0,bad=0,old=0,low=0,duplicates=0,first=Infinity,last=-Infinity,accepted=0;
        const invalid={satellite:0,coordinate:0,timestamp:0,future:0,frp:0,brightness:0,confidence:0,daynight:0};
        const tokens={sat:new Set(),conf:new Set(),time:new Set(),date:new Set()};
        for(const row of csvObjects(raw,FIRE_COLUMNS)){
            total++;
            const lat=number(row.latitude),lng=number(row.longitude),frp=number(row.frp),bt=number(row.bright_ti4),
                at=utc(row.acq_date,row.acq_time),sat=row.satellite.trim().toUpperCase(),
                conf=row.confidence.trim().toLowerCase(),daynight=row.daynight.trim().toUpperCase(),
                c=Object.hasOwn(FIRE_CONFIDENCE,conf)?FIRE_CONFIDENCE[conf]:null,
                dn=Object.hasOwn(FIRE_DAY_NIGHT,daynight)?FIRE_DAY_NIGHT[daynight]:null;
            const faults={satellite:!source.codes.includes(sat),coordinate:!coord(lat,lng),timestamp:!Number.isFinite(at),
                future:Number.isFinite(at)&&at>now+5*60000,frp:!Number.isFinite(frp)||frp<0,brightness:!Number.isFinite(bt)||bt<=0,
                confidence:!c,daynight:!dn};
            if(Object.values(faults).some(Boolean)){
                bad++;
                for(const [field,failed] of Object.entries(faults))if(failed)invalid[field]++;
                if(faults.satellite)recordToken(tokens.sat,row.satellite);
                if(faults.confidence)recordToken(tokens.conf,row.confidence);
                if(faults.timestamp||faults.future){recordToken(tokens.time,row.acq_time);recordToken(tokens.date,row.acq_date);}
                continue;
            }
            if(at<now-DAY){old++;continue;}
            if(c==='l'){low++;continue;}
            const t=stamp(at).slice(0,16).replace('T',' '),la=round(lat),lo=round(lng),key=[source.id,t,la,lo].join('|');
            if(seen.has(key)){duplicates++;continue;}seen.add(key);
            const host=hostOf(la,lo);
            items.push({id:'f'+sha(key).slice(0,24),lat:la,lng:lo,t,frp:round(frp,1),c,dn,bt:Math.round(bt),s:source.id,...(host?.name?{host:host.name}:{})});
            first=Math.min(first,at);last=Math.max(last,at);accepted++;
        }
        // Worldwide products must not be silently replaced by an empty, stale or
        // grossly malformed response. A real low-activity exception requires review.
        const diagnosis=diagnosticText(invalid,tokens,now);
        require(total>0&&bad/total<=0.01,source.name+' malformed CSV rows: '+bad+'/'+total+' '+diagnosis);
        require(accepted>=100,source.name+' suspiciously small global snapshot: '+accepted+' of '+total+'; old='+old+'; low='+low+'; duplicates='+duplicates+' '+diagnosis);
        require(now-last<=8*HOUR,source.name+' latest detection is too old: '+stamp(last)+' (clock '+stamp(now)+')');
        reports.push({id:source.id,name:source.name,url:source.url,raw_sha256:sha(raw),rows:total,accepted,rejected:bad,rejection_fields:invalid,older_than_window:old,low_confidence:low,duplicates,first_observation:stamp(first),last_observation:stamp(last)});
    }
    items.sort((a,b)=>a.t.localeCompare(b.t)||a.id.localeCompare(b.id));
    const observed=Math.min(...reports.map(r=>Date.parse(r.last_observation)));
    return {generated_at:stamp(now),observed_at:stamp(observed),stale_after:stamp(Math.min(now+3*HOUR,observed+8*HOUR)),
        window_hours:24,sources:{firms:'NASA FIRMS VIIRS 375 m NRT, NOAA-20 and NOAA-21; thermal anomalies, not a confirmed wildfire perimeter — https://firms.modaps.eosdis.nasa.gov'},
        source_reports:reports,items};
}

export function buildTor(json,points,{now=Date.now(),previous=null}={}){
    require(Array.isArray(json?.relays)&&(json.relays_skipped===undefined||json.relays_skipped===0),'invalid or paginated Onionoo response');
    require(typeof json.relays_published==='string'&&/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(json.relays_published),'missing Onionoo consensus timestamp');
    const at=Date.parse(json.relays_published.replace(' ','T')+'Z');
    require(Number.isFinite(at)&&stamp(at).slice(0,19).replace('T',' ')===json.relays_published,'invalid Onionoo consensus timestamp');
    require(Number.isFinite(at)&&at<=now+5*60000&&now-at<=6*HOUR,'stale or future Onionoo consensus');
    if(previous?.published){
        const old=Date.parse(previous.published.replace(' ','T')+'Z');
        require(!Number.isFinite(old)||at>=old,'Onionoo consensus rollback');
    }
    const ids=new Set(),relays=[];let unknown=0;
    for(const r of json.relays){
        require(r&&/^[0-9A-F]{40}$/.test(r.fingerprint)&&!ids.has(r.fingerprint)&&Array.isArray(r.flags)&&r.flags.every(f=>typeof f==='string'),'invalid or duplicate relay');
        ids.add(r.fingerprint);
        if(!Object.hasOwn(points,r.country)){unknown++;continue;}
        // Preserve the existing public relay schema, not bridges or client data.
        relays.push(Object.fromEntries(TOR_FIELDS.split(',').filter(k=>Object.hasOwn(r,k)).map(k=>[k,r[k]])));
    }
    require(relays.length>=Math.max(1000,Math.floor((previous?.relays?.length||0)*0.7)),'unexpected relay count drop');
    require(unknown<=json.relays.length*0.2,'unexpected country coverage drop');
    relays.sort((a,b)=>a.fingerprint.localeCompare(b.fingerprint));
    return {generated_at:stamp(now),observed_at:stamp(at),stale_after:stamp(at+6*HOUR),published:json.relays_published,fields:TOR_FIELDS,
        sources:{tor:'Tor Metrics, Onionoo public running relays (CC0) — https://metrics.torproject.org'},source_reports:[{id:'onionoo',url:TOR_URL,rows:json.relays.length,accepted:relays.length,unmapped:unknown}],
        points,relays};
}
export function ooniWindow(now=Date.now()){
    const until=stamp(now).slice(0,10),since=stamp(Date.parse(until+'T00:00:00Z')-30*DAY).slice(0,10);
    return {since,until};
}
export function ooniUrl(test,window){
    require(Object.hasOwn(OONI_TESTS,test),'unknown OONI test');
    return 'https://api.ooni.io/api/v1/aggregation?'+new URLSearchParams({since:window.since,until:window.until,test_name:test,axis_x:'probe_cc'});
}
export function buildInternet(responses,countries,{now=Date.now(),window=ooniWindow(now),previous=null}={}){
    const labels=new Map(countries.filter(c=>c.iso).map(c=>[c.iso,c])),byCountry=new Map(),reports=[];
    require(window.since===ooniWindow(now).since&&window.until===ooniWindow(now).until,'wrong OONI reporting window');
    require(!previous?.until||window.until>=previous.until,'OONI window rollback');
    for(const test of Object.keys(OONI_TESTS)){
        const rows=responses[test]?.result;
        require(Array.isArray(rows)&&rows.length>0,test+' missing aggregation');
        const seen=new Set();let accepted=0,measurements=0;
        for(const r of rows){
            require(r&&typeof r.probe_cc==='string','invalid OONI country');
            const cc=r.probe_cc;
            if(cc==='ZZ')continue;
            require(/^[A-Z]{2}$/.test(cc)&&!seen.has(cc),'invalid or duplicate OONI country');seen.add(cc);
            const m=integer(r.measurement_count),a=integer(r.anomaly_count),c=integer(r.confirmed_count),f=integer(r.failure_count);
            require(a<=m&&c<=m&&f<=m,'OONI counters exceed measurement count');
            if(!labels.has(cc))continue;
            if(!byCountry.has(cc))byCountry.set(cc,{});
            byCountry.get(cc)[test]={m,a,c,f};accepted++;measurements+=m;
        }
        require(accepted>0&&measurements>0,test+' empty mapped aggregation');
        reports.push({id:test,url:ooniUrl(test,window),rows:rows.length,accepted,measurements});
    }
    const items=[];
    for(const [cc,tests] of byCountry){
        const label=labels.get(cc),lat=number(label.label?.[0]),lng=number(label.label?.[1]);
        if(!coord(lat,lng))continue;
        const web=tests.web_connectivity,rate=web?.m?web.c/web.m:0;
        const level=!web||web.m<50?'little data':rate>=.02?'severe':rate>=.002?'notable':web.c>0?'some':'none confirmed';
        items.push({id:'c'+cc,cc,name:label.name,lat:round(lat),lng:round(lng),level,tests});
    }
    const webCoverage=items.filter(x=>x.tests.web_connectivity).length;
    require(webCoverage>=Math.max(50,Math.floor((previous?.items?.filter(x=>x.tests?.web_connectivity).length||0)*0.7)),'unexpected OONI web coverage drop');
    items.sort((a,b)=>a.cc.localeCompare(b.cc));
    return {generated_at:stamp(now),window_end:window.until+'T00:00:00.000Z',stale_after:stamp(Date.parse(window.until+'T00:00:00Z')+2*DAY),
        since:window.since,until:window.until,tests:OONI_TESTS,sources:{ooni:'OONI aggregated volunteer measurements, not proof of absence of censorship (CC BY 4.0) — https://ooni.org'},source_reports:reports,items};
}

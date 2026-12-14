import test from 'node:test';
import assert from 'node:assert/strict';
import { reconcile } from './reconcile_radio.mjs';
import { publicIP,publicHttps,mediaKind } from './probe_radio.mjs';
const p={id:'g1',city:'Florence',country:'Italy',lat:43.77,lng:11.25,count:1};
const country={country:'Italy',code:'IT',lat:42,lng:12,cities_count:1,stations_count:1};
const row=(id,title,url)=>({id,place_id:'g1',title,stream_url:'https://radio.example/'+url,homepage:'https://radio.example/'+title.toLowerCase()});
const data=stations=>({stations,places:[p],countries:[country],summary:{sources:{}}});
test('preserves stable IDs, recovers only sampled prior streams, accounts for every removal',async()=>{
    const old=data([row('aaaaaaaaaaaa','Same','a'),row('bbbbbbbbbbbb','Recover','b'),row('cccccccccccc','Unavailable','c')]);
    const fresh=data([row('dddddddddddd','Same','a'),row('eeeeeeeeeeee','New','e')]);
    const result=await reconcile(old,fresh,{curated:[],probe:async url=>({ok:url.endsWith('/b'),reason:'unreachable'}),concurrency:2});
    assert.deepEqual(result.stations.map(s=>s.id),['aaaaaaaaaaaa','eeeeeeeeeeee','bbbbbbbbbbbb']);
    assert.equal(result.report.reused_ids,1);assert.equal(result.report.recovered,1);
    assert.equal(result.report.missing_previous_ids,1);assert.equal(result.report.unavailable[0].id,'cccccccccccc');
    assert.equal(result.places[0].count,3);assert.equal(result.countries[0].stations_count,3);
});
test('old equivalent direct links resolve to the surviving station',async()=>{
    const a=row('aaaaaaaaaaaa','Same','a'),b=row('bbbbbbbbbbbb','Same','a');
    const old=data([a,b]);
    old.summary.station_aliases={'cccccccccccc':b.id};
    const result=await reconcile(old,data([a]),{curated:[],probe:async()=>{throw Error('should not probe');}});
    assert.equal(result.report.aliases.length,1);
    assert.equal(result.summary.station_aliases[b.id],a.id);
    assert.equal(result.summary.station_aliases.cccccccccccc,a.id);
    assert.equal(result.report.missing_previous_ids,1);
});
test('curated candidates are added only after a media sample with provenance',async()=>{
    const c={title:'Radio Mitology 70-80',country:'Italy',cities:['Firenze','Florence'],homepage:'https://mitology.it/',stream_url:'https://radio.example/m',evidence:'https://example.com/e',official_page:'https://mitology.it/'};
    const d=data([row('aaaaaaaaaaaa','Same','a')]);
    const failed=await reconcile(d,d,{curated:[c],probe:async()=>({ok:false,reason:'timeout'})});
    assert.equal(failed.stations.length,1);
    const passed=await reconcile(d,d,{curated:[c],probe:async()=>({ok:true,kind:'audio'})});
    assert.equal(passed.stations.length,2);
    assert.equal(passed.summary.manual_station_sources[passed.stations[1].id].evidence,c.evidence);
});
test('reject unsafe addresses and recognise media samples',()=>{
    for(const ip of ['127.0.0.1','10.1.1.1','169.254.169.254','100.64.0.1','::1','::ffff:127.0.0.1','fc00::1','2001:db8::1'])assert.equal(publicIP(ip),false,ip);
    assert.equal(publicIP('8.8.8.8'),true);
    for(const url of ['http://example.com/a','https://127.0.0.1/a','https://x.local/a','https://user:pass@example.com/a','https://[::1]/a'])assert.equal(publicHttps(url),null,url);
    assert.equal(mediaKind(Buffer.from('#EXTM3U\n#EXT-X-TARGETDURATION:4\n#EXTINF:4,\na.ts')),'hls');
    assert.equal(mediaKind(Buffer.from('ID3abc')),'audio');
    assert.equal(mediaKind(Buffer.from('<html>error</html>')),null);
});

test('quarantines an isolated symbol-only title without dropping valid rows',async()=>{
    const a=row('aaaaaaaaaaaa','Same','a'),b=row('bbbbbbbbbbbb','*** 🎵','b');
    const result=await reconcile(data([a]),data([a,b]),{curated:[],probe:async()=>({ok:false})});
    assert.deepEqual(result.stations,[a]);
    assert.equal(result.report.fresh,2);
    assert.equal(result.report.fresh_accepted,1);
    assert.deepEqual(result.report.rejected_fresh,[{id:b.id,title:b.title,reason:'empty normalized title'}]);
    assert.equal(result.places[0].count,1);
});
test('rejects materially malformed snapshots and duplicate accepted IDs',async()=>{
    const a=row('aaaaaaaaaaaa','Same','a'),b=row('bbbbbbbbbbbb','***','b'),c=row('cccccccccccc','!!!','c');
    await assert.rejects(reconcile(data([a]),data([a,b,c]),{curated:[]}),/materially malformed/);
    await assert.rejects(reconcile(data([a]),data([a,a]),{curated:[]}),/duplicate fresh IDs/);
});
test('an already-listed curated station is independently sampled and reported',async()=>{
    const a=row('aaaaaaaaaaaa','Same','a');
    const c={title:'Same',country:'Italy',cities:['Florence'],stream_url:a.stream_url,homepage:a.homepage};
    let n=0;
    const result=await reconcile(data([a]),data([a]),{curated:[c],probe:async()=>{n++;return {ok:true,kind:'audio'};}});
    assert.equal(n,1);
    assert.equal(result.report.curated[0].status,'existing stream sampled');
});

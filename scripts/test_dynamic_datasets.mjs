import test from 'node:test';
import assert from 'node:assert/strict';
import {csvObjects,buildFires,buildTor,buildInternet,ooniWindow,ooniUrl,OONI_TESTS} from './lib/dynamic_datasets.mjs';
import {validateOsintCandidate,sourceCount} from './lib/dataset_validation.mjs';
const now=Date.parse('2026-12-14T12:00:00Z');
test('source counters accept documented integer formatting and never turn invalid values into zero',()=>{
    for(const text of ['-1','-2','-13','1.5','unknown','1,2'])assert.throws(()=>sourceCount(text),/invalid source count/);
    assert.equal(sourceCount('1,234'),1234); assert.equal(sourceCount('12.0'),12); assert.equal(sourceCount(''),0);
});
test('humanitarian validation rejects calendar rollover and negative or fractional counts',()=>{
    const row={id:'a',lat:12,lng:20,d:'2026-02-30',dead:1,miss:0};
    const base={generated_at:new Date(now).toISOString(),sources:{test:'source'},items:[row]};
    assert.throws(()=>validateOsintCandidate('migration',base,null,now),/event date/);
    for(const dead of [-1,.5])assert.throws(()=>validateOsintCandidate('migration',{...base,items:[{...row,d:'2026-12-01',dead}]},null,now),/event count/);
});
const header='latitude,longitude,bright_ti4,acq_date,acq_time,satellite,confidence,frp,daynight';
function fire(sat,opts={}){
    const rows=Array.from({length:120},(_,i)=>[30+i/100,10,330,opts.date||'2026-12-14',opts.time||'1000',sat,'n',12,'D'].join(','));
    if(opts.extra)rows.push(opts.extra);
    return [header,...rows].join('\n');
}
test('CSV accepts quoted fields and CRLF, rejects missing columns and truncated rows',()=>{
    assert.deepEqual([...csvObjects('\uFEFFa,b\r\n"x,y","a""b"\r\n',['a','b'])],[{a:'x,y',b:'a"b'}]);
    assert.throws(()=>[...csvObjects('a\n1',['b'])],/missing required/);
    assert.throws(()=>[...csvObjects('a,b\n1',['a','b'])],/truncated/);
    assert.throws(()=>[...csvObjects('a,b\n"x,y',['a','b'])],/unterminated/);
});
test('FIRMS accepts both current satellites, stable IDs and observation times',()=>{
    const inputs={J:fire('N20'),J2:fire('N21')};
    const result=buildFires(inputs,{now,hostOf:()=>({name:'Test'})});
    assert.equal(result.items.length,240);
    assert.equal(new Set(result.items.map(r=>r.id)).size,240);
    assert.deepEqual([...new Set(result.items.map(r=>r.s))].sort(),['J','J2']);
    assert.equal(result.observed_at,'2026-12-14T10:00:00.000Z');
    assert.equal(result.items[0].host,'Test');
    assert.deepEqual(buildFires(inputs,{now:now+60000}).items.map(r=>r.id),result.items.map(r=>r.id));
    assert.equal(validateOsintCandidate('fires',result,null,now).records,240);
});
test('FIRMS rejects stale, missing, wrongly labelled and malformed sources',()=>{
    assert.throws(()=>buildFires({J:fire('N20'),J2:fire('N21',{date:'2026-12-12'})},{now}),/small global snapshot/);
    assert.throws(()=>buildFires({J:fire('N20')},{now}),/missing/);
    assert.throws(()=>buildFires({J:fire('N20'),J2:fire('N20')},{now}),/malformed/);
    assert.throws(()=>buildFires({J:fire('N20'),J2:'<html>error</html>'},{now}),/CSV/);
});
test('FIRMS excludes older than 24h and duplicate detections without inventing timestamps',()=>{
    const inputs={J:fire('N20',{extra:'30,10,330,2026-12-14,1000,N20,n,12,D'}),J2:fire('N21',{extra:'45,20,330,2026-12-12,1000,N21,n,12,D'})};
    const d=buildFires(inputs,{now});
    assert.equal(d.items.length,240);
    assert.equal(d.source_reports[0].duplicates,1);
    assert.equal(d.source_reports[1].older_than_window,1);
});
const points={it:[42,12]};
const relays=Array.from({length:1100},(_,i)=>({fingerprint:i.toString(16).toUpperCase().padStart(40,'0'),country:'it',flags:['Running'],nickname:'public'}));
const tor={relays_published:'2026-12-14 11:00:00',relays};
test('Onionoo preserves public relay schema, rejects stale, rollback, duplicate and incomplete data',()=>{
    const d=buildTor(tor,points,{now});
    assert.equal(d.relays.length,1100);
    assert.equal(d.observed_at,'2026-12-14T11:00:00.000Z');
    assert.throws(()=>buildTor({...tor,relays_published:'2026-12-13 11:00:00'},points,{now}),/stale/);
    assert.throws(()=>buildTor(tor,points,{now,previous:{published:'2026-12-14 11:30:00'}}),/rollback/);
    assert.throws(()=>buildTor({...tor,relays:[...relays,relays[0]]},points,{now}),/duplicate/);
    assert.throws(()=>buildTor({...tor,relays:relays.slice(0,100)},points,{now}),/count drop/);
    assert.throws(()=>buildTor({...tor,relays_skipped:1},points,{now}),/paginated/);
});
const countries=Array.from({length:60},(_,i)=>({iso:String.fromCharCode(65+Math.floor(i/26),65+i%26),name:'Country '+i,label:[10+i/10,20]}));
const result=countries.map(c=>({probe_cc:c.iso,measurement_count:1000,anomaly_count:30,confirmed_count:20,failure_count:5}));
const responses=Object.fromEntries(Object.keys(OONI_TESTS).map(t=>[t,{result}]));
test('OONI retains all required test results with a complete UTC date window',()=>{
    const window=ooniWindow(now),d=buildInternet(responses,countries,{now,window});
    assert.deepEqual(window,{since:'2026-11-14',until:'2026-12-14'});
    assert.match(ooniUrl('tor',window),/since=2026-11-14/);
    assert.equal(d.items.length,60);
    assert.equal(d.items[0].level,'severe');
    assert.equal(Object.keys(d.items[0].tests).length,7);
    assert.equal(validateOsintCandidate('internet',d,null,now).records,60);
});
test('OONI rejects partial responses, false zeroes and invalid counts',()=>{
    assert.throws(()=>buildInternet({...responses,signal:null},countries,{now}),/missing aggregation/);
    assert.throws(()=>buildInternet({...responses,signal:{result:[]} },countries,{now}),/missing aggregation/);
    assert.throws(()=>buildInternet({...responses,signal:{result:[{...result[0],measurement_count:null}]}},countries,{now}),/invalid measurement/);
    assert.throws(()=>buildInternet({...responses,signal:{result:[{...result[0],confirmed_count:1001}]}},countries,{now}),/exceed/);
    assert.throws(()=>buildInternet(responses,countries,{now,previous:{until:'2026-12-15'}}),/rollback/);
});
test('candidate validator rejects duplicates, invalid coordinates, count collapse and event rollback',()=>{
    const row={id:'a',lat:12,lng:20,d:'2026-11-01'},base={generated_at:new Date(now).toISOString(),sources:{test:'source'},items:[row]};
    assert.throws(()=>validateOsintCandidate('migration',{...base,items:[row,row]},null,now),/duplicate/);
    assert.throws(()=>validateOsintCandidate('migration',{...base,items:[{...row,lat:92}]},null,now),/coordinate/);
    assert.throws(()=>validateOsintCandidate('migration',base,{items:Array.from({length:10},()=>row)},now),/30%/);
    assert.throws(()=>validateOsintCandidate('migration',base,{items:[{...row,d:'2026-12-01'}]},now),/regressed/);
});

test('FIRMS accepts explicit confidence and day/night names and colon-separated UTC minutes',()=>{
    const inputs={J:fire(' N20 ').replaceAll(',n,12,D',',nominal,12,Day').replaceAll(',1000,',',10:00,'),
        J2:fire('N21').replaceAll(',n,12,D',',high,12,Night')};
    const d=buildFires(inputs,{now});
    assert.equal(d.items.length,240);
    assert.ok(d.items.some(r=>r.s==='J'&&r.c==='n'&&r.dn==='D'));
    assert.ok(d.items.some(r=>r.s==='J2'&&r.c==='h'&&r.dn==='N'));
});
test('FIRMS rejection diagnostics distinguish field errors and do not accept future or invalid times',()=>{
    assert.throws(()=>buildFires({J:fire('OTHER'),J2:fire('N21')},{now}),/\"satellite\":120/);
    assert.throws(()=>buildFires({J:fire('N20',{time:'2500'}),J2:fire('N21')},{now}),/\"timestamp\":120/);
    assert.throws(()=>buildFires({J:fire('N20',{time:'1300'}),J2:fire('N21')},{now}),/\"future\":120/);
    assert.throws(()=>buildFires({J:fire('N20',{date:'2026-02-30'}),J2:fire('N21')},{now}),/\"timestamp\":120/);
});

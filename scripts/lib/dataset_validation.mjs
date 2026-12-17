// Conservative quality gates for candidate OSINT data. No publishing side effects.
export function sourceCount(value) {
    const text=String(value??'').trim(); if(!text)return 0;
    if(!/^(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.0+)?$/.test(text))throw Error('invalid source count');
    const n=Number(text.replace(/,/g,'')); if(!Number.isSafeInteger(n))throw Error('invalid source count'); return n;
}
export function validateOsintCandidate(name,value,previous=null,now=Date.now()){
    const check=(v,m)=>{if(!v)throw Error(name+': '+m);};
    const generated=Date.parse(value?.generated_at);
    check(Number.isFinite(generated)&&generated<=now+300000,'invalid generation timestamp');
    check(value.sources&&Object.keys(value.sources).length>0,'missing source attribution');
    const rows=name==='tor'?value.relays:value.items;
    check(Array.isArray(rows)&&rows.length>0,'empty records');
    const ids=new Set();
    for(const row of rows){
        const id=name==='tor'?row.fingerprint:row.id;
        check(typeof id==='string'&&id.length>0&&!ids.has(id),'invalid or duplicate ID');
        ids.add(id);
        if(name!=='tor')check(Number.isFinite(row.lat)&&Number.isFinite(row.lng)&&Math.abs(row.lat)<=90&&Math.abs(row.lng)<=180,'invalid coordinate');
    }
    const before=name==='tor'?previous?.relays:previous?.items;
    if(name!=='fires'&&Array.isArray(before))check(rows.length>=Math.floor(before.length*.7),'record count dropped over 30%; review needed');
    if(['fires','tor','internet'].includes(name)){
        check(Number.isFinite(Date.parse(value.stale_after))&&Date.parse(value.stale_after)>now,'snapshot expired');
        check(Array.isArray(value.source_reports)&&value.source_reports.length>0,'missing source reports');
    }
    if(['migration','conflict'].includes(name)){
        const validDate=d=>typeof d==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(d)&&Number.isFinite(Date.parse(d))&&new Date(d).toISOString().slice(0,10)===d&&Date.parse(d)<=now+86400000;
        check(rows.every(r=>validDate(r.d)&&(!r.d2||validDate(r.d2)&&r.d2>=r.d)),'invalid event date');
        const counters=name==='migration'?['dead','miss','surv','f','m','ch']:['best','civ'];
        check(rows.every(r=>counters.every(k=>r[k]===undefined||Number.isSafeInteger(r[k])&&r[k]>=0)),'invalid event count');
        const latest=rows.reduce((a,r)=>r.d>a?r.d:a,'');
        const oldLatest=(before||[]).reduce((a,r)=>typeof r.d==='string'&&r.d>a?r.d:a,'');
        check(!oldLatest||latest>=oldLatest,'latest event regressed');
    }
    return {records:rows.length,previous_records:before?.length??null,generated_at:value.generated_at,observed_at:value.observed_at??null,stale_after:value.stale_after??null};
}

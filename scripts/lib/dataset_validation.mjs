// Conservative quality gates for candidate OSINT data. No publishing side effects.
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
        check(rows.every(r=>/^\d{4}-\d{2}-\d{2}$/.test(r.d)&&Number.isFinite(Date.parse(r.d))&&Date.parse(r.d)<=now+86400000),'invalid event date');
        const latest=rows.reduce((a,r)=>r.d>a?r.d:a,'');
        const oldLatest=(before||[]).reduce((a,r)=>typeof r.d==='string'&&r.d>a?r.d:a,'');
        check(!oldLatest||latest>=oldLatest,'latest event regressed');
    }
    return {records:rows.length,previous_records:before?.length??null,generated_at:value.generated_at,observed_at:value.observed_at??null,stale_after:value.stale_after??null};
}

const exact=(v,keys)=>v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).length===keys.length&&keys.every(k=>Object.hasOwn(v,k));
const date=v=>typeof v==='string'&&Number.isFinite(Date.parse(v));
const count=v=>Number.isSafeInteger(v)&&v>=0&&v<=10000;
const id=v=>typeof v==='string'&&/^[A-Za-z0-9_.:-]{1,80}$/.test(v);
export function validateXdrDashboard(value,subjectId){
  const bad=()=>{throw Object.assign(Error('ENGINE_RESULT_UNVERIFIED'),{code:'ENGINE_RESULT_UNVERIFIED'});};
  if(!exact(value,['schema','subjectId','checkedAt','delivery','state','mode','incidents'])||value.schema!=='keshev.sdp.xdr-dashboard.v1'
    ||typeof value.subjectId!=='string'||!/^[a-f0-9]{64}$/.test(value.subjectId)||subjectId!==undefined&&value.subjectId!==subjectId
    ||!date(value.checkedAt)||Math.abs(Date.now()-Date.parse(value.checkedAt))>60000||!['connected','unavailable','not-configured'].includes(value.state)
    ||!exact(value.delivery,['pending','sent','lastSentAt'])||!count(value.delivery.pending)||!count(value.delivery.sent)||value.delivery.lastSentAt!==null&&!date(value.delivery.lastSentAt))bad();
  if(value.state==='connected'){
    if(value.mode!=='observe'||!Array.isArray(value.incidents)||value.incidents.length>20)bad();
    for(const row of value.incidents)if(!exact(row,['id','ruleId','severity','firstTs','lastTs','createdAt','eventCount','mode'])||!id(row.id)||!id(row.ruleId)
      ||!['low','medium','high','critical'].includes(row.severity)||!date(row.firstTs)||!date(row.lastTs)||!date(row.createdAt)||!count(row.eventCount)||row.eventCount<1||row.mode!=='observe')bad();
    if(new Set(value.incidents.map(r=>r.id)).size!==value.incidents.length)bad();
  }else if(value.mode!==null||value.incidents!==null)bad();
  return value;
}

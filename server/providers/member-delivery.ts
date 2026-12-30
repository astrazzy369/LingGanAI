import {analysisFields} from '../image-analyses/schema'

// Service objects contain the immutable execution record used by workers,
// retries and admin diagnostics. Only project the final delivery at HTTP exit.
type Row = Record<string,unknown>
const row=(v:unknown):Row=>v!==null&&typeof v==='object'&&!Array.isArray(v)?v as Row:{}
function pick(value:unknown,...keys:string[]):Row{
 const source=row(value),target:Row={}
 for(const key of keys)if(Object.hasOwn(source,key))target[key]=source[key]
 return target
}
const mapRows=(list:unknown,fn:(v:Row)=>unknown)=>Array.isArray(list)?list.map(v=>fn(row(v))):[]
const work=(value:unknown)=>value?pick(value,'id','deletedAt','automatic'):null
const asset=(value:unknown)=>value?pick(value,'id','assetType','filename','contentType','size','status','version','createdAt','expiresAt','available'):null
const copy=(value:unknown)=>pick(value,'title','body','tags')
function resultFor(run:Row){
 const out=run.result
 if(!out)return null
 if(run.capability==='image_edit'||run.capability==='image_generation')return pick(out,'assetId','candidateIds','expiresAt')
 switch(run.feature){
  case 'copywriting':
  case 'copywriting-personal':{
   const result=copy(out)
   if(Array.isArray(row(out).copies))result.copies=mapRows(row(out).copies,copy)
   return result
  }
  case 'topics':return pick(out,'tags')
  case 'title-variants':return pick(out,'titles')
  case 'image-analysis':return row(run.creation).batchId?null:pick(out,...analysisFields,'inferredPrompt')
  case 'product-locate':return pick(out,'confidence','outline','note')
  case 'product-check':return pick(out,'confidence','verdict','findings')
  case 'note-rewrite':return pick(out,'value')
  // The user's explicitly requested rewrite is a deliverable, not our template.
  case 'optimizer':return pick(out,'prompt')
  default:return null
 }
}

export function memberRun(value:unknown){
 const run=row(value)
 const result=pick(run,'id','kind','capability','feature','status','errorCode','errorMessage','createdAt','completedAt','autoSaveFailed')
 if('asset' in run)result.asset=asset(run.asset)
 if('savedWork' in run)result.savedWork=work(run.savedWork)
 const creation=row(run.creation)
 if(run.creation){
  const input=pick(creation.input,'retryRunId','retryTarget','retryIndex','hotTitle')
  result.creation={...pick(creation,'kind','taskId','taskVersion','editId','batchId','itemId'),input}
  if(run.capability==='image_edit')result.canInspect=!!row(creation.input).imageInputs
 }
 if(run.analysis)result.analysis=pick(run.analysis,'assetId')
 if(run.sourceTopics===true)result.sourceTopics=true
 if(run.editions)result.editions=mapRows(run.editions,e=>({...pick(e,'runId','index'),...(e.sourceTopics===true?{sourceTopics:true}:{}),savedWork:work(e.savedWork),result:copy(e.result)}))
 result.result=resultFor(run)
 return result
}
export function memberRuns(value:unknown){
 const data=row(value)
 if(Array.isArray(data.items))return {items:mapRows(data.items,memberRun),...pick(data,'nextOffset')}
 return memberRun(data)
}

function noteContent(source:unknown){
 if(typeof source!=='string'||!source)return ''
 try{return JSON.stringify(pick(JSON.parse(source),'title','body','tags','topics'))}catch{return ''}
}

// Only active images can expose progress. Never pass through diagnostic event details.
const memberImagePhases=new Set([
 '等待领取','等待恢复','生成准备','读取原图','素材就绪','等待提交','等待连接','恢复提交',
 '上传参考图','参考图上传完成','等待重传参考图','重传参考图','模型暂不可用，等待重试',
 '取回原结果','接收响应','校验图片','保存图片'
])

export function memberBatch(value:unknown){
 const batch=row(value)
 const input=row(batch.input)
 const models=Object.fromEntries(Object.entries(row(batch.models)).map(([purpose,pin])=>
  [purpose,pick(pin,'modelId','mappingVersion','credentialVersion')]))
 return {
  ...pick(batch,'id','taskId','taskKind','taskVersion','status','background','retryable','executorOffline','credentialVersion','reservedCalls','createdAt','expiresAt','autoSaveFailed'),
  lockedCopy:batch.lockedCopy?pick(batch.lockedCopy,'hold','listHold'):undefined,
  savedWork:work(batch.savedWork),
  summary:pick(batch.summary,'total','succeeded','failed','unknown','pending','running'),
  models,
  input:{...pick(input,'scenePolicy','standard','independent','planRetry','threeStages'),sourceNote:noteContent(input.sourceNote),
   groups:mapRows(input.groups,g=>pick(g,'name','referenceId','quantity'))},
  items:mapRows(batch.items,item=>{
   const run=item.run?memberRun(item.run):null
   if(run&&(item.stage==='analysis'||item.stage==='plan'))run.result=null
   const visible=pick(item,'id','ordinal','groupIndex','stage','status','errorCode','planRetries','retryCount','cached','restoringText','writeAttempts','recoveryAt','recoveryState','recoveryAttempts','recoveryOnly')
   if(item.stage==='image'&&(item.status==='pending'||item.status==='running')&&
    typeof item.dispatchPhase==='string'&&memberImagePhases.has(item.dispatchPhase))visible.dispatchPhase=item.dispatchPhase
   return {...visible,run}
  })
 }
}

export function memberEdit(value:unknown){
 const edit=row(value)
 const selection=row(edit.input).selection
 return {
  ...pick(edit,'id','workId','taskId','taskVersion','target','slot','targetRevision','status','errorCode','createdAt','expiresAt','appliedAt','queueId'),
  input:selection?{selection:pick(selection,'start','end','text')}:{},
  run:edit.run?memberRun(edit.run):null
 }
}

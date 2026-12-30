import type {Env} from '../../src/worker/env'
import {AuthError} from '../auth/errors'
import {AssetService} from '../assets/service'
import {readPicture} from '../assets/preview'
import {refLabel,type PlanRef} from '../providers/visual-plan'
import {loadProviderSecrets,containsAnySecret} from '../providers/secrets'

const missing=()=>new AuthError(404,'TRACE_UNAVAILABLE','没有可查看的图片生成记录')
const parse=(value:any)=>typeof value==='string'?JSON.parse(value):value
const columns=`SELECT p.id,p.provider,p.model_id model,p.feature,p.capability,p.status,p.error_code error,p.created_at at,
 p.input_tokens inputTokens,p.output_tokens outputTokens,p.total_tokens totalTokens,p.creation_batch_id batch,p.creation_task_id task,COALESCE(r.external_id,p.billing_request,p.provider_request_id) external,p.prompt_version_id version,
 p.prompt_snapshot_json snapshot,p.creation_input_json inputs,p.result_json result,
 t.plan_response raw,t.filtered_source echoes,t.filtered_duplicate duplicates,t.metadata,
 a.requested_images requested,a.returned_images returned,a.requested_size size,a.returned_size received,
 a.started_at started,a.outcome,a.estimate_micros estimate,a.operation,a.http_status http,a.quality,a.attempt,a.responded_at responded,
 p.charge_basis basis,COALESCE(r.micros,CASE WHEN p.provider='openai' THEN p.charge_cny_micros END) micros,COALESCE(r.state,h.state) billing,h.amount frozen,h.paid,i.group_index grp,i.ordinal
 FROM provider_runs p LEFT JOIN image_batch_items i ON i.id=p.creation_item_id AND i.user_id=p.user_id
 LEFT JOIN image_run_trace t ON t.run_id=p.id
 LEFT JOIN model_call_attempts a ON a.run_id=p.id AND a.attempt=(SELECT max(attempt) FROM model_call_attempts WHERE run_id=p.id)
 LEFT JOIN model_receipts r ON r.run_id=p.id AND r.user_id=p.user_id
 LEFT JOIN model_holds h ON h.run_id=p.id AND h.user_id=p.user_id
 WHERE p.user_id=? AND p.kind='text' AND p.creation_kind='images'
 AND (p.capability IN ('image_edit','image_generation') OR (p.capability='text' AND p.feature LIKE 'image-%-plan'))`
function attachments(meta:unknown){
 const value=parse(meta)
 return Array.isArray(value)?value:value?.attachments
}
function links(row:any){
 const snapshot=parse(row.snapshot)??{},inputs=parse(row.inputs)??{},result=parse(row.result)??{}
 const plan=row.capability==='text'
 const refs:PlanRef[]=plan?(snapshot.visualRefs??[]):(parse(inputs.imageInputs)??snapshot.editReferences?.map((id:string)=>({id,role:'参考图'}))??[])
 const files=attachments(row.metadata)
 const sources=refs.map((ref,i)=>({id:ref.id,label:plan?(files?.[i]?.label??refLabel(ref,i)):ref.role||'参考图',preview:!!files?.[i]?.preview}))
 const ids:string[]=result.candidateIds??(result.assetId?[result.assetId]:[])
 return {sources,outputs:ids.map((id,i)=>({id,label:'候选 '+(i+1)+(id===result.assetId?' · 主图':'')}))}
}
async function owner(env:Env,run:string,user:string){
 if(!/^[\w-]{1,100}$/.test(run))throw missing()
 const row=await env.DB.prepare('SELECT user_id,creation_batch_id FROM provider_runs WHERE id=? AND user_id=?').bind(run,user).first<{user_id:string;creation_batch_id:string|null}>()
 if(!row)throw missing()
 return row
}
export async function traceAsset(env:Env,run:string,asset:string,admin:string){
 const {user_id}=await owner(env,run,admin)
 const row=await env.DB.prepare(columns+' AND p.id=?').bind(user_id,run).first()
 if(!row)throw missing()
 const {sources,outputs}=links(row)
 if(![...sources,...outputs].some(x=>x.id===asset))throw missing()
 const service=new AssetService(env,user_id),r=await service.row(asset)
 if(!service.public(r).available||!['image/jpeg','image/png','image/webp','image/gif','image/avif'].includes(r.content_type))throw missing()
 const {object,preview}=await readPicture(env,r.object_key,r.content_type,r.file_size,true)
 if(!object)throw missing()
 return new Response(object.body as unknown as BodyInit,{headers:{'Content-Type':preview?object.httpMetadata!.contentType!:r.content_type,
  'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff','Cross-Origin-Resource-Policy':'same-origin'}})
}
export async function promptTrace(env:Env,run:string,admin:string){
 const {user_id,creation_batch_id}=await owner(env,run,admin)
 const rows=(await env.DB.prepare(columns+(creation_batch_id?' AND p.creation_batch_id=?':' AND p.id=?')+
  ' ORDER BY i.group_index,i.ordinal,p.created_at').bind(user_id,creation_batch_id??run).all<any>()).results
 if(!rows.some(r=>r.id===run))throw missing()
 if(creation_batch_id){
  // Cached steps reuse immutable source runs. Trace them in current shot order without charging twice.
  const cached=await env.DB.prepare('SELECT cached_run_id id,group_index grp,ordinal FROM image_batch_items WHERE batch_id=? AND user_id=? AND cached_run_id IS NOT NULL')
   .bind(creation_batch_id,user_id).all<{id:string;grp:number;ordinal:number}>()
  if(cached.results.length){
   const refs=(await env.DB.prepare(columns+' AND p.id IN (SELECT value FROM json_each(?))').bind(user_id,JSON.stringify(cached.results.map(r=>r.id))).all<any>()).results
   for(const item of cached.results){
    const prior=refs.find(p=>p.id===item.id)
    if(prior)rows.push({...prior,...item,cached:true})
   }
   rows.sort((a,b)=>a.ordinal-b.ordinal||a.at-b.at)
  }
 }
 const calls=rows.map(row=>{
  const {snapshot,inputs,result,metadata,...base}=row
  const s=parse(snapshot)??{},plan=row.capability==='text',messages=s.messages??[]
  const {sources,outputs}=links(row)
  const editor=messages.map((m:any)=>m.content).join('\n\n')
  return {...base,plan,sources,outputs,observation:s.observation,matchReason:s.matchReason,skills:s.skills,
   observe:row.feature==='image-observe-plan',scope:s.promptScope,choice:s.productChoice,
   photography:s.photographyVersion,strategy:s.strategyVersion,visualVersion:s.visualPlanVersion,retake:s.naturalReshoot,
   maxTokens:s.outputTokenLimit,fragments:s.fragments,
   prompt:plan&&sources.length?[...messages,{role:'user',content:sources.map(x=>x.label+'\n[图片附件]').join('\n')}]:plan?messages:editor,
   checked:plan?parse(result):undefined,
   analysis:s.analysis,settings:parse(parse(inputs)?.imageSettings),attachmentInfo:attachments(metadata),connectionError:parse(metadata)?.connectionError,sourceIndex:parse(inputs)?.independentShot?Number(parse(inputs).sourceOrdinal):undefined}
 })
 // Source ids are only usable through the admin-only, run-bound preview endpoint.
 const ids=[...new Set(calls.flatMap(c=>[...c.sources,...c.outputs].map(x=>x.id)))]
 const files=await env.DB.prepare('SELECT id,checksum_sha256 hash FROM assets WHERE user_id=? AND id IN (SELECT value FROM json_each(?))').bind(user_id,JSON.stringify(ids)).all<{id:string;hash:string}>()
 const hashes=new Map(files.results.map(f=>[f.id,f.hash]))
 for(const c of calls)for(const item of c.outputs){
  if(c.sources.some((x:{id:string})=>hashes.get(x.id)&&hashes.get(x.id)===hashes.get(item.id)))item.label+=' · 与原图一致'
 }
 if(containsAnySecret(calls,await loadProviderSecrets(env,user_id)))throw new AuthError(409,'TRACE_UNAVAILABLE','此记录含敏感信息，已阻止展示')
 const now=Date.now()
 await env.DB.prepare("INSERT INTO admin_audit_logs(id,admin_user_id,action,target_id,metadata_json,created_at,expires_at) VALUES(?,?,'view_image_prompt',?,'{}',?,?)")
  .bind(crypto.randomUUID(),admin,run,now,now+180*86400000).run()
 return {run,calls}
}

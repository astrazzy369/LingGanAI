import type {Env} from '../../src/worker/env'
import {saveWithRetry} from '../providers/result-write'
import {stoppedText} from '../recovery/checkpoint'
import {digest} from '../auth/crypto'
import {AuthError} from '../auth/errors'
import {observeFeature} from '../prompts/observation'
import type {ImagePlan} from './plan'
import type {PlanRef} from '../providers/visual-plan'

// Bind only a verified existing response. No synthetic provider run, wallet hold or new receipt.
export async function reusePhotoStep(env:Env,user:string,batch:{id:string;itemId:string;retry?:boolean},
 feature:string,model:string,credential:number,refs:PlanRef[],snapshot:any,input:Record<string,string>,
 guard:string,args:unknown[],recheck?:(raw:string)=>ImagePlan|Record<string,unknown>,recoveryOnly=false){
 const db=env.DB,now=Date.now()
 const assets=await db.prepare('SELECT id,checksum_sha256 hash FROM assets WHERE user_id=? AND id IN (SELECT value FROM json_each(?))')
  .bind(user,JSON.stringify(refs.map(r=>r.id))).all<{id:string;hash:string}>()
 const hashes=refs.map(ref=>assets.results.find(f=>f.id===ref.id)?.hash)
 if(!hashes.length||hashes.some(h=>!h))return
 const key=await digest(env.SESSION_PEPPER,'photo-step-v1',JSON.stringify({
  user,model,credential,feature,hashes,roles:refs.map(({id,...r})=>r),
  template:snapshot.versionId,rules:snapshot.skills?.hits.map((s:any)=>s.id),
  plan:feature===observeFeature?undefined:[snapshot.photographyVersion,snapshot.visualPlanVersion,snapshot.strategyVersion,snapshot.naturalReshoot],
  messages:snapshot.messages
 }))
 input.photoCacheKey=key
 if(input.planningRetry&&!recoveryOnly)return
 const claim=(hit:string)=>db.prepare("UPDATE image_batch_items SET cached_run_id=?,status='succeeded',started_at=?,completed_at=? WHERE id=? AND batch_id=? AND user_id=? AND status='pending' AND provider_run_id IS NULL AND NOT EXISTS(SELECT 1 FROM studio_jobs j WHERE j.result_id=image_batch_items.batch_id AND j.user_id=image_batch_items.user_id AND j.stop_requested=1) AND "+guard.replace("i.status='running' AND i.claim_id=?","i.status='pending' AND i.claim_id IS NULL AND ? IS NOT NULL"))
  .bind(hit,now,now,batch.itemId,batch.id,user,...args)
 // A guarded retry may salvage a complete response rejected by an older local
 // validator. Never change the original failed call or its financial records.
 if(recheck){
  const observation=feature===observeFeature
  const prior=await db.prepare(`SELECT p.id,t.plan_response raw FROM provider_runs p JOIN image_run_trace t ON t.run_id=p.id
   JOIN image_batch_items i ON i.id=p.creation_item_id AND i.batch_id=p.creation_batch_id AND i.user_id=p.user_id
   WHERE p.user_id=? AND p.creation_batch_id=? AND p.creation_item_id=? AND i.retry_count>0 AND i.stage='plan' AND i.is_analysis=?
    AND p.model_id=? AND p.credential_version=? AND p.feature=? AND p.capability='text' AND p.status IN ('failed','unknown_provider_state')
    AND p.error_code NOT IN ('UNSAFE_PROVIDER_RESPONSE','OUTPUT_ACCESS_CHANGED','CREDENTIAL_CHANGED')
    AND json_extract(p.creation_input_json,'$.photoCacheKey')=? AND (t.plan_response IS NOT NULL OR EXISTS(
     SELECT 1 FROM delivery_recovery d WHERE d.run_id=p.id AND d.source='stream' AND d.cleaned=0 AND d.expires_at>?))
   ORDER BY p.completed_at DESC LIMIT 1`).bind(user,batch.id,batch.itemId,Number(observation),model,credential,feature,key,now).first<{id:string;raw:string|null}>()
  if(prior){
   let value
   const raw=prior.raw??await stoppedText(env,user,prior.id).catch(()=>undefined)
   try{if(raw)value=recheck(raw)}catch(e){
    if(!(e instanceof AuthError)||!['INVALID_MODEL_OUTPUT','PLAN_OBSERVATION_CONFLICT'].includes(e.code))throw e
   }
   if(value){
    let attached=false
    await saveWithRetry(db,prior.id,user,'revalidate',async()=>{
     const [linked,saved]=await db.batch([claim(prior.id),db.prepare(`UPDATE image_run_trace SET metadata=json_set(metadata,?,json(?))
      WHERE run_id=? AND changes()=1`).bind(observation?'$.recheckedObservation':'$.recheckedPlan',JSON.stringify(value),prior.id)])
     attached=!!(linked.meta.changes&&saved.meta.changes)
    }).catch(()=>{throw new AuthError(503,'OUTPUT_PERSISTENCE_FAILED','未能保存复核结果，已停止，未重新调用模型')})
    if(!attached&&!await db.prepare("SELECT 1 FROM image_batch_items WHERE id=? AND batch_id=? AND user_id=? AND cached_run_id=? AND status='succeeded'").bind(batch.itemId,batch.id,user,prior.id).first())throw new AuthError(409,'BATCH_BUSY','识图或规划状态已变化，未重复调用')
    return prior.id
   }
  }
 }
 if(recoveryOnly||feature!==observeFeature&&input.reusePlan!=='1')return
 // Cross-batch reuse must not pass off a previous thumbnail analysis as an
 // original. The explicit same-item recovery above still uses its paid response.
 const edge=snapshot.analysis?.edge??0
 const query=`SELECT p.id FROM provider_runs p JOIN image_run_trace t ON t.run_id=p.id
  WHERE p.status='succeeded' AND p.capability='text' AND json_valid(p.creation_input_json)
  AND p.user_id=? AND p.feature=? AND json_extract(p.creation_input_json,'$.photoCacheKey')=?
  AND p.completed_at>? AND p.result_json IS NOT NULL AND p.creation_batch_id<>?
  AND json_array_length(t.metadata,'$.attachments')=?
  AND NOT EXISTS(SELECT 1 FROM json_each(t.metadata,'$.attachments') a WHERE
   CASE WHEN ?=0 THEN coalesce(json_extract(a.value,'$.preview'),1)<>0
   ELSE coalesce(json_extract(a.value,'$.target'),0)<>? END)
  ORDER BY p.completed_at DESC LIMIT 1`
 const hit=await db.prepare(query).bind(user,feature,key,now-30*86400000,batch.id,refs.length,edge,edge).first<string>('id')
 if(!hit)return
 const result=await claim(hit).run()
 if(!result.meta.changes)throw new AuthError(409,'BATCH_BUSY','本阶段状态已变化，未重复调用')
 return hit
}

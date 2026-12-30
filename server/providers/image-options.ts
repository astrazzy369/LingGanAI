import {enqueueDisplay} from '../assets/auto-preview'
import type {Env} from '../../src/worker/env'
import {AuthError} from '../auth/errors'
import {persistGenerated,discardGenerated,decodeGeneratedImage} from './generated-assets'
import {validSessionSql} from '../auth/repository'

// Publish extras only after the primary has committed. Each candidate remains private
// and shares the normal generated-asset cleanup policy. A bad extra cannot undo delivery.
export async function saveOptions(env:Env,user:string,run:string,version:number,images:any[],secrets:string[],
 ratio:string,primary?:string,reject?:(bytes:Uint8Array)=>boolean){
 if(!Array.isArray(images)||images.length<2)return
 const db=env.DB
 const ids=primary?[primary]:[]
 const seen=new Set<string>()
 if(primary){
  const hash=await db.prepare('SELECT checksum_sha256 FROM assets WHERE user_id=? AND id=? AND status=\'active\'').bind(user,primary).first<string>('checksum_sha256')
  if(!hash)return
  seen.add(hash)
 }
 for(const candidate of images.slice(0,16)){
  let pending:string|undefined
  try{
   const image=decodeGeneratedImage({data:[candidate]},secrets,ratio)
   if(reject?.(image.bytes))continue
   const hash=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',image.bytes as BufferSource)),v=>v.toString(16).padStart(2,'0')).join('')
   if(seen.has(hash))continue
   const file=await persistGenerated(env,user,version,image)
   if(!file)break
   pending=file.assetId
   ids.push(pending)
   seen.add(hash)
   const now=Date.now()
   const [result]=await db.batch([
    db.prepare(`UPDATE provider_runs SET result_json=json_set(COALESCE(result_json,'{}'),'$.candidateIds',json(?))
     WHERE user_id=? AND id=? AND status='succeeded' AND capability IN ('image_edit','image_generation')
     AND credential_version=? AND EXISTS(SELECT 1 FROM generation_keys WHERE user_id=? AND version=? AND status!='deleted')
     AND EXISTS(SELECT 1 FROM assets a JOIN asset_groups g ON a.asset_group_id=g.id AND a.user_id=g.user_id
       WHERE a.id=? AND a.user_id=? AND a.status='pending' AND a.expires_at>? AND g.status='active' AND g.expires_at>?)`)
     .bind(JSON.stringify(ids),user,run,version,user,version,pending,user,now,now),
    db.prepare("UPDATE assets SET status='active',version=version+1,updated_at=? WHERE id=? AND user_id=? AND changes()=1").bind(now,pending,user)
   ])
   if(!result.meta.changes)throw Error()
   await enqueueDisplay(env,'asset',pending)
   pending=undefined
  }catch{
   if(pending){await discardGenerated(env,user,pending).catch(()=>{});break}
  }
 }
}

export async function chooseOption(env:Env,user:string,session:string,id:string,current:string,next:string){
 const now=Date.now()
 const r=await env.DB.prepare(`UPDATE provider_runs SET result_json=json_set(result_json,'$.assetId',?,
  '$.expiresAt',(SELECT expires_at FROM assets WHERE id=? AND user_id=?))
  WHERE id=? AND user_id=? AND status='succeeded' AND capability IN ('image_generation','image_edit')
   AND creation_kind='images' AND creation_task_id IS NOT NULL AND creation_edit_id IS NULL
   AND json_extract(result_json,'$.assetId')=? AND ? IN (SELECT value FROM json_each(result_json,'$.candidateIds'))
   AND (creation_batch_id IS NULL OR EXISTS(SELECT 1 FROM image_batches b WHERE b.id=provider_runs.creation_batch_id AND b.user_id=provider_runs.user_id AND b.status!='active'))
   AND EXISTS(SELECT 1 FROM assets a JOIN asset_groups g ON a.asset_group_id=g.id AND a.user_id=g.user_id
    WHERE a.id=? AND a.user_id=? AND a.asset_type='generated_image' AND a.status='active' AND a.expires_at>? AND g.status='active' AND g.expires_at>?)
   AND ${validSessionSql()}`).bind(next,next,user,id,user,current,next,next,user,now,now,session,user,now).run()
 if(!r.meta.changes)throw new AuthError(409,'OPTION_CHANGED','图片已变化、已过期或本轮仍在生成，请刷新后重试')
 return {assetId:next}
}

export async function optionGallery(env:Env,user:string,page:number){
 if(!Number.isInteger(page)||page<0||page>100000)throw new AuthError(400,'INVALID_PAGE','页码不正确')
 const now=Date.now()
 const rows=await env.DB.prepare(`SELECT p.id,p.created_at at,p.feature='commerce' canvas,json_extract(p.result_json,'$.assetId') current,
  (SELECT json_group_array(a.id) FROM json_each(p.result_json,'$.candidateIds') c
    JOIN assets a ON c.value=a.id AND a.user_id=p.user_id JOIN asset_groups g ON g.id=a.asset_group_id AND g.user_id=p.user_id
    WHERE a.asset_type='generated_image' AND a.status='active' AND g.status='active' AND a.expires_at>? AND g.expires_at>?) available
  FROM provider_runs p WHERE p.user_id=? AND p.status='succeeded' AND p.capability IN ('image_generation','image_edit')
  AND json_array_length(p.result_json,'$.candidateIds')>=2 AND available!='[]'
  ORDER BY p.created_at DESC,p.id LIMIT 13 OFFSET ?`).bind(now,now,user,page*12).all<{available:string}>()
 return {items:rows.results.slice(0,12).map(r=>({...r,available:JSON.parse(r.available)})),more:rows.results.length>12}
}

import {isScene} from '../../src/shared/product-creation'
import type {D1Database} from '@cloudflare/workers-types'
import type {Origin} from '../../src/shared/product-vision'
import {parseSubject} from '../../src/shared/shot-settings'
import {revisions} from '../full-note-edits/schema'
import {AuthError} from '../auth/errors'

// Resolve against the immutable request, not a possibly reordered draft.
export async function productOrigin(db:D1Database,user:string,id:string):Promise<Origin>{
 const row=await db.prepare(`SELECT r.creation_input_json AS input,json_extract(r.prompt_snapshot_json,'$.productChoice') AS choice,
   json_extract(e.input_json,'$.productReference') AS repairReference,
   w.id AS workId,w.kind,w.data_json,w.target_revisions_json
   FROM provider_runs r
   LEFT JOIN full_note_edits e ON e.id=r.creation_edit_id AND e.provider_run_id=r.id
    AND e.user_id=r.user_id AND e.target='image' AND e.status='succeeded'
   LEFT JOIN works w ON w.user_id=r.user_id AND w.deleted_at IS NULL
    AND (w.generation_run_id=r.id OR w.generation_batch_id=r.creation_batch_id OR w.id=e.work_id)
   WHERE r.user_id=? AND r.status='succeeded' AND r.creation_kind='images' AND r.capability='image_edit'
   AND json_extract(r.result_json,'$.assetId')=? LIMIT 1`).bind(user,id).first<{
    input:string;choice:string|null;repairReference:string|null;workId:string|null;kind:'note'|'image';data_json:string;target_revisions_json:string}>()
 const inputs=JSON.parse(row?.input??'{}'),choice=JSON.parse(row?.choice??'{}')
 const refs:{role:string;id:string}[]=JSON.parse(inputs.imageInputs??'[]')
 // A targeted redo stores its original product on the edit, not in imageInputs.
 const ref=row?.repairReference?{id:row.repairReference}:refs.find(r=>r.role==='标准商品图'||r.role==='商品外观')??refs.find(r=>r.role==='主参考')
 if(!row||!ref||isScene(choice))throw new AuthError(404,'NO_PRODUCT_SOURCE','本次生成没有可用的商品原图记录')
 const subject=parseSubject({category:choice.category??'通用商品',item:choice.item??''})
 const result:Origin={referenceId:ref.id,subject}
 if(row.workId){
  const slot=JSON.parse(row.data_json).assetIds?.indexOf(id)??-1
  if(slot>=0)result.work={id:row.workId,kind:row.kind,slot,revision:revisions(row.target_revisions_json).images[slot]}
 }
 return result
}

// Both a repair candidate and a Live animation inherit the rules of the source image.
export function generatedStrategy(db:D1Database,user:string,source:string){
 return db.prepare(`SELECT json_extract(prompt_snapshot_json,'$.productChoice') AS choice,
    json_extract(prompt_snapshot_json,'$.promptScope.subject') AS subject,
    json_extract(prompt_snapshot_json,'$.strategyVersion') AS version FROM provider_runs
    WHERE user_id=? AND creation_kind='images' AND status='succeeded'
    AND json_extract(result_json,'$.assetId')=? LIMIT 1`).bind(user,source).first<{choice:string|null;subject:string|null;version:string}>()
}

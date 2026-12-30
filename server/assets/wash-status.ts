import {sha256} from '@noble/hashes/sha2.js'
import {bytesToHex} from '@noble/hashes/utils.js'
import type {Env} from '../../src/worker/env'
import {digest} from '../auth/crypto'
import {AuthError} from '../auth/errors'

export function canvasWashName(owner:string,file:string){
 const key=bytesToHex(sha256(new TextEncoder().encode(JSON.stringify([owner,file]))))
 return 'washed-'+key+file.slice(file.lastIndexOf('.'))
}
export const generatedWashKey=(env:Env,id:string)=>digest(env.SESSION_PEPPER,'generation-wash','generation_'+id)

// Return only requested source IDs, never a derivative ID, file path or another user's batch.
export async function washStatus(env:Env,user:string,url:URL){
 const ids=[...new Set(url.searchParams.getAll('id'))],canvas=url.searchParams.get('kind')==='canvas'
 if(!ids.length||ids.length>32||ids.some(id=>!(/^[a-zA-Z0-9_-]{1,120}(?:[.][a-zA-Z0-9_-]{1,32}){0,3}$/).test(id)))
  throw new AuthError(400,'INVALID_IMAGE','图片标识或数量无效')
 if(canvas){
  const keys=ids.filter(f=>/\.(jpg|png)$/.test(f)).map(f=>[f,canvasWashName(user,f)])
  const rows=await env.DB.prepare(`SELECT a.file id FROM json_each(?) k
   JOIN commerce_assets a ON a.file=json_extract(k.value,'$[0]') AND a.owner=?
   JOIN commerce_assets c ON c.file=json_extract(k.value,'$[1]') AND c.owner=a.owner`)
   .bind(JSON.stringify(keys),user).all<{id:string}>()
  return {washed:rows.results.map(x=>x.id),pending:[]}
 }
 const keys=await Promise.all(ids.map(async id=>[id,await generatedWashKey(env,id)]))
 const now=Date.now()
 const rows=await env.DB.prepare(`SELECT a.id,a.created_at,
    json_extract(b.items_json,'$[0].status') status,
    json_extract(b.items_json,'$[0].message') reason,
    CASE WHEN c.id LIKE 'wash-output-%' AND c.status='active' AND cg.status='active'
      AND min(c.expires_at,cg.expires_at)>? THEN 1 ELSE 0 END ready
   FROM json_each(?) k
   JOIN assets a ON a.id=json_extract(k.value,'$[0]') AND a.user_id=? AND a.asset_type='generated_image'
   JOIN asset_groups g ON g.id=a.asset_group_id AND g.user_id=a.user_id
   LEFT JOIN photo_wash_batches b ON b.user_id=a.user_id AND b.request_key=json_extract(k.value,'$[1]')
     AND json_extract(b.items_json,'$[0].sourceId')=a.id
   LEFT JOIN assets c ON c.id=json_extract(b.items_json,'$[0].outputId') AND c.user_id=a.user_id
   LEFT JOIN asset_groups cg ON cg.id=c.asset_group_id AND cg.user_id=a.user_id
   WHERE a.status='active' AND g.status='active' AND min(a.expires_at,g.expires_at)>?`)
   .bind(now,JSON.stringify(keys),user,now).all<{id:string;created_at:number;status:string|null;reason:string|null;ready:number}>()
 // A result can reach the screen just before the worker creates its wash batch.
 const skipped=rows.results.filter(x=>x.status==='skipped'||x.status==='failed')
 return {...(skipped.length?{skipped:skipped.map(x=>({id:x.id,reason:
   x.reason?.includes('内容凭证')?'图片含来源信息，未勾选清理副本来源信息，已跳过洗图':
   x.status==='skipped'?'图片不支持当前洗图设置，已保留原图':'洗图未完成，已保留原图'}))}:{}),
  washed:rows.results.filter(x=>x.ready&&x.status==='success').map(x=>x.id),
  pending:rows.results.filter(x=>x.status==='pending'||(!x.status&&now-x.created_at<4000)).map(x=>x.id)}
}

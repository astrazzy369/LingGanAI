import type {Env} from '../../src/worker/env'
import {AssetService} from '../assets/service'
import type {RecordInput,Resource} from './schema'

// An explicit archive must not change the deadline of a generated work.
// Uploaded originals already have permanent storage and can be reused as-is.
export async function withArchiveImages<T>(env:Env,user:string,resource:Resource,input:RecordInput,save:(record:RecordInput)=>Promise<T>){
 const ids=input.data.assetIds as string[]|undefined
 if(!ids?.length||!['products','inspiration-posts'].includes(resource))return save(input)
 const rows=await env.DB.prepare(`SELECT id FROM assets WHERE user_id=? AND asset_type='generated_image'
  AND id IN (SELECT value FROM json_each(?))`).bind(user,JSON.stringify(ids)).all<{id:string}>()
 if(!rows.results.length)return save(input)
 const files=new AssetService(env,user),copies=new Map<string,string>()
 const assetType=resource==='products'?'product_original':'reference_original'
 try{
  for(const {id} of rows.results){
   const source=await files.row(id)
   const intent=await files.intent({filename:source.filename,contentType:source.content_type,size:source.file_size,assetType})
   copies.set(id,intent.id)
   const image=await files.download(id,false)
   await files.upload(intent.id,new Request('https://internal/upload',{method:'PUT',headers:{
    'Content-Type':source.content_type,'X-Upload-Token':intent.uploadToken
   },body:await image.arrayBuffer()}))
   await files.complete(intent.id)
  }
  return await save({...input,data:{...input.data,...(Array.isArray(input.data.variants)?{variants:input.data.variants.map(v=>({...v,assetIds:v.assetIds.map((id:string)=>copies.get(id)??id)}))}:{}),assetIds:ids.map(id=>copies.get(id)??id)}})
 }catch(error){
  // A write may have committed before its response was interrupted.
  for(const id of copies.values()){
   try{
    const used=await env.DB.prepare(`SELECT 1 FROM ${resource==='products'?'products':'inspiration_posts'} r,
     json_each(r.data_json,'$.assetIds') f WHERE r.user_id=? AND f.value=? LIMIT 1`).bind(user,id).first()
    if(!used)await files.remove(id,(await files.row(id)).version)
   }catch{/* Pending uploads retain their short upload grant. */}
  }
  throw error
 }
}

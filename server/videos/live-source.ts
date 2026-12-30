import type {R2Objects} from '@cloudflare/workers-types'
import type {Env} from '../../src/worker/env'
import {AuthError} from '../auth/errors'
import {inspectMp4} from './mp4'
import {remuxLiveSource} from '../media/client'
import type {VideoRow} from './service'

// Not an asset: unverified data must never be downloadable through the asset API.
const prefix='private/live-staging/'
const key=(row:VideoRow)=>prefix+row.user_id+'/'+row.id
const ttl=24*3600_000
const digest=async(bytes:Uint8Array)=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes as BufferSource)),v=>v.toString(16).padStart(2,'0')).join('')
const conflict=()=>new AuthError(502,'VIDEO_STORAGE_CONFLICT','原片暂存校验失败')
export async function hasStaged(env:Env,row:VideoRow){
 const object=await env.MEDIA.head(key(row))
 return !!object&&object.customMetadata?.jobId===row.id&&object.customMetadata?.owner===row.user_id&&Date.now()-object.uploaded.getTime()<=ttl
}
export async function readStaged(env:Env,row:VideoRow){
 const object=await env.MEDIA.get(key(row))
 if(!object)return
 if(object.size>32*1024*1024||object.customMetadata?.jobId!==row.id||object.customMetadata?.owner!==row.user_id)throw conflict()
 if(Date.now()-object.uploaded.getTime()>ttl){await dropStaged(env,row);return}
 const bytes=new Uint8Array(await object.arrayBuffer())
 if(bytes.length!==object.size||object.customMetadata.sha256!==await digest(bytes))throw conflict()
 return bytes
}
export async function stageSource(env:Env,row:VideoRow,bytes:Uint8Array){
 if(bytes.length<64||bytes.length>32*1024*1024)throw new AuthError(502,'INVALID_VIDEO_OUTPUT','原片大小异常')
 const sha256=await digest(bytes)
 const saved=await env.MEDIA.put(key(row),bytes,{onlyIf:{etagDoesNotMatch:'*'},customMetadata:{sha256,owner:row.user_id,jobId:row.id}})
 if(!saved&&(await env.MEDIA.head(key(row)))?.customMetadata?.sha256!==sha256)throw conflict()
}
export async function dropStaged(env:Env,row:VideoRow){await env.MEDIA.delete(key(row))}
export async function pruneStaged(env:Env){
 let cursor:string|undefined
 do{
  const page:R2Objects=await env.MEDIA.list({prefix,cursor,limit:500})
  const expired=page.objects.filter(item=>Date.now()-item.uploaded.getTime()>ttl).map(item=>item.key)
  if(expired.length)await env.MEDIA.delete(expired)
  cursor=page.truncated?page.cursor:undefined
 }while(cursor)
}

export async function prepareLiveSource(env:Env,row:VideoRow,bytes:Uint8Array,timeoutMs:number){
 try{return {bytes,video:inspectMp4(bytes,false,true,true)}}
 catch(error){
  if(!(error instanceof AuthError)||error.code!=='INVALID_VIDEO_OUTPUT')throw error
  // The second pass additionally accepts QuickTime brands, with identical sample validation.
  const original=inspectMp4(bytes,true,true,true)
  const mp4=await remuxLiveSource(env,bytes,row.id,timeoutMs)
  const video=inspectMp4(mp4,false,true,true)
  if(video.width!==original.width||video.height!==original.height||video.codec!==original.codec||
    Math.abs(video.duration-original.duration)>0.002||Math.abs(video.fps-original.fps)>0.01)throw error
  return {bytes:mp4,video}
 }
}

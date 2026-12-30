import type {Env} from '../../src/worker/env'
import type {LiveVariant,NoteText} from '../../src/shared/note-delivery'
import {AuthError} from '../auth/errors'
import {keys} from './schema'
const invalid=()=>new AuthError(400,'INVALID_COMPOSITION','请核对文案、所选图片和实况版本')
export async function composition(env:Env,user:string,ids:string[],input:unknown){
 if(!input||typeof input!=='object'||Array.isArray(input))throw invalid()
 const value=input as Record<string,unknown>
 keys(value,['live','copy','omitCopy'])
 const raw=value.live,live:LiveVariant[]=[]
 if(!Array.isArray(raw)||raw.length>ids.length||value.omitCopy!==undefined&&typeof value.omitCopy!=='boolean')throw invalid()
 for(const v of raw){
  if(!v||!ids.includes(v.imageId)||typeof v.jobId!=='string'||v.jobId.length>100||typeof v.active!=='boolean'||live.some(i=>i.imageId===v.imageId))throw invalid()
  const job=await env.DB.prepare(`SELECT v.output_asset_id AS videoId FROM video_jobs v JOIN assets a ON a.id=v.output_asset_id AND a.user_id=v.user_id
   JOIN asset_groups g ON g.id=a.asset_group_id AND g.user_id=v.user_id
   WHERE v.user_id=? AND v.id=? AND v.kind='live' AND v.status='succeeded' AND v.source_asset_id=?
   AND a.status='active' AND g.status='active' AND a.asset_type='generated_video' AND min(a.expires_at,g.expires_at)>?`)
   .bind(user,v.jobId,v.imageId,Date.now()).first<{videoId:string}>()
  if(!job&&!v.active)continue
  if(!job)throw new AuthError(410,'LIVE_UNAVAILABLE','实况版本不可用，请切回静态图或重新生成')
  live.push({imageId:v.imageId,jobId:v.jobId,active:v.active,videoId:job.videoId})
 }
 let copy:NoteText|undefined
 if(value.copy!==undefined){
  const text=value.copy as NoteText
  if(!text||typeof text.title!=='string'||text.title.length>200||typeof text.body!=='string'||text.body.length>10000||
   !Array.isArray(text.tags)||text.tags.length>50||text.tags.some(t=>typeof t!=='string'||t.length>100))throw invalid()
  copy={title:text.title,body:text.body,tags:text.tags}
 }
 return {live,copy,omitCopy:value.omitCopy===true}
}
export async function composeWork(env:Env,user:string,ids:string[],input:unknown,allowText:boolean){
 if(input===undefined)return {}
 const {live,copy,omitCopy}=await composition(env,user,ids,input)
 if(copy&&!allowText)throw invalid()
 return {composed:true,liveVariants:live,omitCopy,...(omitCopy&&allowText?{title:'',body:'',topics:[]}:copy?{title:copy.title,body:copy.body,topics:copy.tags}:{})}
}

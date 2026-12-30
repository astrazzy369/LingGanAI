import type {Env} from '../../src/worker/env'
import {noteId,noteUrl,type PublicNoteResult} from '../../src/shared/public-note'
import {digest} from '../auth/crypto'
import {AuthError} from '../auth/errors'
import {waitMs} from '../providers/runtime'
import {extractInput,extractPublicNote} from './service'
import {countNote,notePolicy,day} from './cache-policy'

export const isShort=(link:URL)=>/^xhslink\.(com|cn)$/.test(link.hostname.replace(/^www\./,''))
export const aliasOf=(env:Env,link:URL)=>digest(env.SESSION_PEPPER,'note-hd-alias',link.href)
export const canonicalUrl=(id:string)=>'https://www.xiaohongshu.com/explore/'+id
export function lookupAlias(env:Env,hash:string){
 return env.DB.prepare('SELECT note_id FROM note_link_map WHERE hash=? AND expires_at>?').bind(hash,Date.now()).first<string>('note_id')
}
export function mapLink(env:Env,hash:string,id:string,expires:number,operation?:string){
 return env.DB.prepare(`INSERT INTO note_link_map(hash,note_id,expires_at) SELECT ?,?,? WHERE ${operation?'EXISTS(SELECT 1 FROM note_hd_receipts WHERE operation=?)':'1=1'}
 ON CONFLICT(hash) DO UPDATE SET note_id=excluded.note_id,expires_at=MAX(note_link_map.expires_at,excluded.expires_at)
 WHERE note_link_map.note_id=excluded.note_id OR note_link_map.expires_at<=?
 OR (note_link_map.note_id='short:'||excluded.hash AND length(excluded.note_id)=24)`).bind(hash,id,expires,...(operation?[operation]:[]),Date.now())
}
export function webSnapshot(env:Env,id:string,page:PublicNoteResult,alias?:string){
 if(page.contentSource!=='public-page'||!['success','partial'].includes(page.status)||!page.body||!page.images.length||!page.sourceUrl||
   isShort(new URL(page.sourceUrl))||noteId(page.sourceUrl)!==id)return []
 // Only anonymous platform data. Do not retain the pasted URL, share text, or an account's edited post.
 const {title,author,body,topics,images,imageVersions,warnings}=page
 const snapshot:PublicNoteResult={status:page.status,contentSource:'public-page',sourceUrl:canonicalUrl(id),
  title,author,body,topics,images,imageVersions,warnings}
 const expires=Date.now()+15*60000
 return [env.DB.prepare('INSERT OR REPLACE INTO note_standard_cache(note_id,snapshot,expires_at) VALUES(?,?,?)')
  .bind(id,JSON.stringify(snapshot),expires),...(alias?[
   mapLink(env,alias,id,expires),
   // A previously unresolved URL is now verified. Keep a permanent, owner-scoped
   // alias for each successful purchase without rewriting the private post.
   env.DB.prepare(`INSERT OR IGNORE INTO note_hd_aliases(user_id,link_hash,note_id)
    SELECT user_id,?,note_id FROM note_hd_receipts WHERE note_id=? AND state='ready'`)
    .bind('canonical:'+id,'short:'+alias),
   env.DB.prepare('UPDATE note_hd_pool SET note_id=? WHERE note_id=? AND snapshot IS NOT NULL')
    .bind(id,'short:'+alias)
  ]:[])]
}
// Count verified public results only. One atomic write arbitrates the last slot
// across web, batch, cached and short-link requests from different workers.
export async function countStandardResult(env:Env,user:string,page:PublicNoteResult){
 if(page.contentSource!=='public-page'||!['success','partial'].includes(page.status)||
    !(page.title.trim()||page.body.trim()||page.images.length))return
 const id=page.sourceUrl&&noteId(page.sourceUrl)
 if(!id)throw new AuthError(422,'NO_NOTE','未能确认原笔记，未占用标准解析次数')
 const today=day()
 const [,result]=await env.DB.batch([
  env.DB.prepare(`INSERT OR IGNORE INTO standard_note_usage(user_id,day,note_id)
    SELECT ?,?,? FROM note_parse_policy WHERE id=1 AND standard=1 AND
    (SELECT count(*) FROM standard_note_usage WHERE user_id=? AND day=?)<standard_daily`).bind(user,today,id,user,today),
  env.DB.prepare(`SELECT standard_daily AS cap,EXISTS(SELECT 1 FROM standard_note_usage
    WHERE user_id=? AND day=? AND note_id=?) AS accepted FROM note_parse_policy WHERE id=1 AND standard=1`).bind(user,today,id)
 ])
 const row=result.results[0] as {cap:number;accepted:number}|undefined
 if(!row)throw new AuthError(409,'STANDARD_PAUSED','标准解析已暂停')
 if(!row.accepted)throw new AuthError(429,'STANDARD_DAILY_LIMIT',`今日标准解析已达 ${row.cap} 篇上限，北京时间零点重置。当天已解析的笔记仍可使用。`)
}

export async function standardNote(env:Env,input:ReturnType<typeof extractInput>){
 const policy=await notePolicy(env)
 if(!policy.standard)throw new AuthError(409,'STANDARD_PAUSED','标准解析已暂停，不会自动使用高清解析')
 let link:URL|undefined
 try{link=noteUrl(input.url)}catch{/* preserve the existing unsupported result */}
 const alias=policy.shared&&link&&isShort(link)?await aliasOf(env,link):undefined
 let id=alias?await lookupAlias(env,alias):link&&!isShort(link)?noteId(link.href):''
 const cached=async(key:string)=>env.DB.prepare('SELECT snapshot FROM note_standard_cache WHERE note_id=? AND expires_at>?')
  .bind(key,Date.now()).first<string>('snapshot')
 const hit=async(raw:string)=>{
  await countNote(env,'freeHits').run()
  return JSON.parse(raw) as PublicNoteResult
 }
 if(policy.shared&&id){
  const raw=await cached(id)
  if(raw)return hit(raw)
 }
 let observed=''
 const page=await extractPublicNote(input,await waitMs(env,'note'),value=>{observed=value})
 id=observed||id
 const usable=page.contentSource==='public-page'&&['success','partial'].includes(page.status)
 if(policy.shared&&observed&&!usable&&page.status!=='blocked'){
  const raw=await cached(observed)
  if(raw)return hit(raw)
 }
 // A free failure may use the previously ingested public caption only.
 // Do not expose high-resolution bytes, signed URLs or another account's post.
 if(policy.shared&&id&&!usable&&page.failureCode==='REDIRECT_REJECTED'){
  const shared=await pooled(env,id)
  if(shared){
   const {title,body,author,topics}=JSON.parse(shared.snapshot)
   if(title||body){
    await countNote(env,'freeHits').run()
    return {status:'partial',contentSource:'public-page',title,body,author,topics,images:[],
     sourceUrl:id.startsWith('short:')?link!.href:canonicalUrl(id),
     warnings:['仅恢复公开文案，网页图片不可用。可手动上传图片或自行选择高清原图，未扣积分。']} as PublicNoteResult
   }
  }
 }
 const event=usable?'standard':'standard/'+(page.failureCode??page.status)
 const writes=policy.shared&&id?webSnapshot(env,id,page,alias):[]
 await env.DB.batch([...writes,countNote(env,event)])
 if(!usable&&page.status!=='blocked')page.warnings.push('标准解析未取得完整图文，可粘贴原文或手动选择高清原图。未扣积分。')
 return page
}

export interface PoolEntry {token:string;snapshot:string;files:number}
export const objectPath=(token:string,index:number)=>'note-public/hd/'+token+'/'+index
export async function pooled(env:Env,id:string){
 return env.DB.prepare(`SELECT token,snapshot,files FROM note_hd_pool
 WHERE note_id=? AND expires_at>? AND snapshot IS NOT NULL ORDER BY expires_at DESC LIMIT 1`)
 .bind(id,Date.now()).first<PoolEntry>()
}
// Delete only isolated public copies. Never traverse a user's own asset keys.
export async function expirePool(env:Env){
 const now=Date.now()
 const expired=await env.DB.prepare('SELECT token,files FROM note_hd_pool WHERE expires_at<=? LIMIT 8').bind(now).all<PoolEntry>()
 for(const {token,files} of expired.results){
  const deleted=await env.DB.prepare('UPDATE note_hd_pool SET snapshot=NULL WHERE token=? AND expires_at<=?').bind(token,now).run()
  if(!deleted.meta.changes)continue
  await env.MEDIA.delete(Array.from({length:files},(_,i)=>objectPath(token,i)))
  await env.DB.prepare('DELETE FROM note_hd_pool WHERE token=? AND expires_at<=?').bind(token,now).run()
 }
 await env.DB.prepare('DELETE FROM standard_note_usage WHERE rowid IN (SELECT rowid FROM standard_note_usage WHERE day<? LIMIT 500)').bind(day()).run()
 await env.DB.batch(['note_standard_cache','note_link_map'].map(table=>env.DB.prepare('DELETE FROM '+table+' WHERE rowid IN (SELECT rowid FROM '+table+' WHERE expires_at<=? LIMIT 100)').bind(now)))
}

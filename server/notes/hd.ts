import {redfoxSlot} from '../providers/concurrency'
import {countNote,notePolicy} from './cache-policy'
import {aliasOf,isShort,lookupAlias,pooled,objectPath,webSnapshot,type PoolEntry} from './note-cache'
import {waitMs} from '../providers/runtime'
import type {Env} from '../../src/worker/env'
import type {ActiveSession} from '../auth/service'
import {AuthError} from '../auth/errors'
import {digest} from '../auth/crypto'
import {validSessionSql} from '../auth/repository'
import {AssetService} from '../assets/service'
import {BusinessRepository} from '../business/repository'
import {parseRecord,type RecordInput} from '../business/schema'
import {imageDimensions} from '../providers/image-dimensions'
import {redfoxRuntime} from '../selection/settings'
import {HttpRedFoxClient} from '../integrations/redfox/http-client'
import {RedFoxError} from '../integrations/redfox/errors'
import {fields,organize,issues,rule,type Fields} from './text'
import {imageSourceUrl,noteId,noteUrl,type PublicNoteResult} from '../../src/shared/public-note'
import {readPublicImage,type ImageTrace} from './image-transport'
import {extractInput,extractPublicNote} from './service'
import {claim,receipt,refund,hdTimeouts,locked,retryDelay,type Receipt} from './hd-billing'

type Bundle={original?:Fields;origin?:string;readToken?:string;writeToken?:string;record:RecordInput;entry:'creation'|'capture';urls:string[];warnings:string[]}
const unavailable=()=>new AuthError(409,'HD_UNAVAILABLE','高清原图已过期、变更或删除，未再次扣费。请恢复原笔记或选择标准解析')
const pending=(seconds?:number)=>new AuthError(409,'HD_PENDING',seconds?'高清解析正在进行，请稍后查看。':'解析状态已更新，请再次查看结果。',seconds)
const invalid=()=>new AuthError(422,'HD_INCOMPLETE','未能核对完整高清图集，未使用网页图替代，请选择标准解析或联系管理员')
function fileKey(url:string){return new URL(url).pathname.split('/').pop()!.split('!')[0]}
export function orderedUrls(page:string[],raw:unknown[]){
 let urls:string[]
 try{urls=raw.map(x=>imageSourceUrl(x as string))}catch{throw invalid()}
 const byFile=new Map(urls.map(u=>[fileKey(u),u]))
 const aligned=page.map(u=>byFile.get(fileKey(u)))
 if(aligned.every(Boolean)&&new Set(aligned).size===page.length)return aligned as string[]
 // A different CDN can use different identifiers. Never mix partial matches with positional mapping.
 if(aligned.some(Boolean)||urls.length!==page.length||new Set(urls.map(u=>new URL(u).pathname)).size!==urls.length)throw invalid()
 return urls
}
const shortKey=(hash:string)=>'short:'+hash
async function matchesSource(env:Env,value:unknown,id:string){
 if(typeof value!=='string')return false
 try{
  const link=noteUrl(value)
  return isShort(link)?shortKey(await aliasOf(env,link))===id:noteId(link.href)===id
 }catch{return false}
}
function missingText(data:Record<string,unknown>){
 const d=fields(data)
 const flags=issues(d).filter(x=>x!=='缺作者')
 return flags.length?['已保存高清图片，'+flags.join('、')+'。可在我导入的笔记中补全或编辑。']:[]
}
function supplierBundle(media:Awaited<ReturnType<HttpRedFoxClient['getNoteMedia']>>,link:URL,id:string,
 page:PublicNoteResult|undefined,input:Record<string,unknown>,category:unknown):Bundle{
 // The provider has no guaranteed note ID, author or description. Never use
 // pasted share text as a verified note, or expose a signed download URL.
 const web=page?.contentSource==='public-page'&&page.sourceUrl&&noteId(page.sourceUrl)===id?page:undefined
 const warnings:string[]=[]
 const text=(value:string,max:number)=>Array.from(value).length<=max?value:''
 const original=fields({title:text(media.title,20600),body:text(media.body,10000),author:media.author,topics:media.topics})
 const full=web&&!web.warnings.some(w=>w.includes('摘要'))?web:undefined
 const {data,inferred}=organize(original,full,typeof input.shareText==='string'?input.shareText:'')
 const title=text(data.title,300),body=text(data.body,10000),topics=data.topics
 const origin=['标题'+(full?.title?'来自网页':'来自高清接口'),'正文'+(!body?'缺失':full?.body?'来自网页':inferred?'推断分段':'来自高清接口'),'作者'+(!data.author&&!web?.author?'缺失':web?.author?'来自网页':'来自高清接口'),'话题'+(full?.topics.length?'含网页标签':'取自高清接口')].join(' · ')
 if(inferred)warnings.push('标题与正文按文字结构拆分，请核对。')
 const sourceUrl=id.startsWith('short:')?link.href:'https://www.xiaohongshu.com/explore/'+id
 const record=parseRecord('inspiration-posts',{name:Array.from(title||'小红书参考').slice(0,100).join(''),kind:'xiaohongshu',
  data:{title,body,topics:topics.slice(0,20),author:data.author||web?.author||'',sourceUrl,assetIds:[],...(category?{category}:{})}})
 const raw=media.urls
 const fullPage=web?.images.length&&!web.warnings.some(w=>w.includes('已跳过')||w.includes('摘要'))
 let urls:string[]
 if(fullPage&&web&&web.images.length===Math.min(10,raw.length)){
  urls=orderedUrls(web.images,raw.slice(0,10))
 }else{
  if(fullPage&&web&&raw.length<web.images.length)throw invalid()
  try{urls=raw.slice(0,10).map(x=>imageSourceUrl(x as string))}catch{throw invalid()}
  if(!urls.length||new Set(urls.map(fileKey)).size!==urls.length)throw invalid()
 }
 if(raw.length>10)warnings.push('仅保存前 10 张高清图片。')
 return {record,origin,original,entry:input.entry==='capture'?'capture':'creation',urls,warnings:[...missingText(record.data),...warnings]}
}
function fromPool(item:PoolEntry,id:string,link:URL,category:string|undefined,entry:unknown):Bundle{
 const original=fields(JSON.parse(item.snapshot))
 const {data:normalized,inferred}=organize(original)
 const {title,author,body}=normalized,topics=normalized.topics.slice(0,20)

 const sourceUrl=id.startsWith('short:')?link.href:'https://www.xiaohongshu.com/explore/'+id
 const record=parseRecord('inspiration-posts',{name:Array.from(String(title||'小红书参考')).slice(0,100).join(''),kind:'xiaohongshu',
  data:{title,author,body,topics,sourceUrl,assetIds:[],...(category?{category}:{})}})
 return {record,original,origin:inferred?'高清缓存 · 推断分段':'高清缓存',readToken:item.token,urls:Array(item.files).fill(''),entry:entry==='capture'?'capture':'creation',warnings:missingText(record.data)}
}
async function readPoolImage(env:Env,token:string,index:number){
 const file=await env.MEDIA.get(objectPath(token,index))
 if(!file||file.size>8388608||!file.httpMetadata?.contentType)throw unavailable()
 return {bytes:new Uint8Array(await file.arrayBuffer()),contentType:file.httpMetadata.contentType}
}
async function storeImage(env:Env,row:Receipt,url:string,index:number,bundle:Bundle,trace:ImageTrace,timeout:number,fallback:boolean){
 const files=new AssetService(env,row.user_id)
 const id='hd-'+row.post_id+'-'+index
 const latest=await files.row(id).catch(e=>{if(e instanceof AuthError&&e.status===404)return;throw e})
 if(latest&&files.public(latest).available){trace.stage='saved';return id}
 if(latest&&latest.status!=='pending')throw unavailable()
 const {bytes,contentType}=bundle.readToken?await readPoolImage(env,bundle.readToken,index):await readPublicImage(url,undefined,timeout,trace,fallback)
 trace.stage='dimensions'
 const size=imageDimensions(bytes,contentType)
 if(!size||Math.min(size.width,size.height)<480||size.width*size.height>64000000)throw invalid()
 trace.stage='storage'
 const token=await digest(env.SESSION_PEPPER,'hd-source',id)
 const filename=`高清原图${index+1}_${size.width}x${size.height}.${contentType.split('/')[1]}`
 await files.intent({filename,contentType,size:bytes.length,assetType:'reference_original'},{id,token})
 // Only renew an unpublished HD upload for the same owner and active transfer.
 if(latest&&latest.upload_expires_at<=Date.now()){
  const now=Date.now()
  const updated=await env.DB.prepare(`UPDATE assets SET upload_expires_at=?,updated_at=?,version=version+1
   WHERE id=? AND user_id=? AND version=? AND status='pending' AND expires_at>? AND file_size=? AND content_type=?
   AND EXISTS(SELECT 1 FROM note_hd_receipts WHERE user_id=? AND operation=? AND (state='saving' OR (state='retry_files' AND transfer_lease=?)))`)
   .bind(now+300000,now,id,row.user_id,latest.version,now,bytes.length,contentType,row.user_id,row.operation,row.transfer_lease??0).run()
  if(!updated.meta.changes)throw unavailable()
 }
 // Copy only validated supplier bytes to a separate namespace, never an owner's object key.
 if(bundle.writeToken){
  await env.MEDIA.put(objectPath(bundle.writeToken,index),bytes,{httpMetadata:{contentType}})
 }
 if(!latest?.checksum_sha256)await files.upload(id,new Request('https://local.invalid/upload',{method:'PUT',
  headers:{'Content-Type':contentType,'X-Upload-Token':token},body:bytes as BodyInit}))
 await files.complete(id);trace.stage='saved'
 return id
}
async function cached(env:Env,row:Receipt,hit:boolean){
 const user=row.user_id,files=new AssetService(env,user)
 const record=await new BusinessRepository(env.DB,user).get('inspiration-posts',row.post_id).catch(()=>{throw unavailable()})
 const ids=record.data.assetIds as string[]|undefined
 if(record.deletedAt||record.kind!=='xiaohongshu'||!ids?.length||!await matchesSource(env,record.data.sourceUrl,row.note_id)||
   ids.some((id,i)=>id!=='hd-'+row.post_id+'-'+i))throw unavailable()
 const originalCount=await env.DB.prepare("SELECT COUNT(*) AS n FROM assets WHERE user_id=? AND id GLOB ?").bind(user,'hd-'+row.post_id+'-*').first<number>('n')
 if(originalCount!==ids.length)throw unavailable()
 const assets=await Promise.all(ids.map(async id=>files.public(await files.row(id).catch(()=>{throw unavailable()}))))
 if(assets.some(a=>!a.available))throw unavailable()
 return {record,assets,cached:hit,charged:hit?0:row.amount,warnings:missingText(record.data)}
}
async function publish(env:Env,s:Pick<ActiveSession,'user'|'sessionId'>,row:Receipt,bundle:Bundle,ids:string[],ttlHours:number){
 const db=env.DB,now=Date.now(),{user_id:user,post_id:post,note_id:id,operation}=row
 const data=JSON.stringify({...bundle.record.data,assetIds:ids})
 const {title,body,author,topics}=bundle.record.data
 const snapshot=JSON.stringify({title,body,author,topics})
 const [saved]=await db.batch([
  db.prepare(`INSERT INTO inspiration_posts(id,user_id,name,kind,data_json,created_at,updated_at)
   SELECT post_id,user_id,?,'xiaohongshu',?,?,? FROM note_hd_receipts
   WHERE user_id=? AND operation=? AND state='saving' AND ${validSessionSql()}
   AND ?=(SELECT COUNT(*) FROM assets a JOIN asset_groups g ON a.asset_group_id=g.id AND a.user_id=g.user_id
    WHERE a.user_id=? AND a.id IN (SELECT value FROM json_each(?)) AND a.status='active' AND g.status='active' AND a.expires_at>? AND g.expires_at>?)`)
   .bind(bundle.record.name,data,now,now,user,operation,s.sessionId,user,now,ids.length,user,JSON.stringify(ids),now,now),
  db.prepare(`INSERT INTO inspiration_imports(post_id,user_id,note_id,entry)
   SELECT id,user_id,?,? FROM inspiration_posts WHERE id=? AND user_id=? AND changes()=1`).bind(id.startsWith('short:')?null:id,bundle.entry,post,user),
  db.prepare(`UPDATE note_hd_receipts SET state='ready',payload=NULL,updated_at=? WHERE operation=? AND user_id=? AND state='saving'
   AND EXISTS(SELECT 1 FROM inspiration_imports WHERE post_id=? AND user_id=?)`).bind(now,operation,user,post,user),
  ...(bundle.writeToken?[db.prepare(`UPDATE note_hd_pool SET snapshot=?,files=?,expires_at=?
    WHERE token=? AND note_id=? AND EXISTS(SELECT 1 FROM note_hd_receipts WHERE operation=? AND state='ready')
    AND EXISTS(SELECT 1 FROM note_parse_policy WHERE shared=1)`)
   .bind(snapshot,ids.length,now+ttlHours*3600000,bundle.writeToken,id,operation)]:[]),
  db.prepare(`INSERT INTO note_text_versions(post_id,user_id,version,rule,origin,original,result,created_at)
   SELECT id,user_id,version,?,?,?,?,? FROM inspiration_posts WHERE id=? AND user_id=? AND created_at=?`)
   .bind(rule,bundle.origin||'历史回执',JSON.stringify(bundle.original||fields(bundle.record.data)),snapshot,now,post,user,now),
  countNote(env,row.shared_hit?'shared':'fresh',1,operation),countNote(env,'points',row.amount,operation)
 ])
 if(!saved.meta.changes)throw new AuthError(409,'HD_NOT_SAVED','会话或图片状态已变化，请重新登录后继续转存')
}
function missing(row:Receipt){
 const failed=new Set<number>()
 for(const t of JSON.parse(row.transfer_trace||'[]'))if(t.stage==='saved')failed.delete(t.index);else failed.add(t.index)
 return [...failed]
}
function transferError(row:Receipt){
 const slots=missing(row)
 const status=row.transfer_due?'系统将自动补下载，完成后请再次解析保存。':'请再次解析补存缺失图片。'
 return new AuthError(502,'HD_TRANSFER',`高清原图已保存 ${row.transfer_done??0}/${row.transfer_total??0} 张。${slots.length?'第 '+slots.join('、')+' 张未下载。':''}本次未扣分，${status}不会重复请求高清服务。`)
}
function transient(t:ImageTrace){
 return ['dns','network','body'].includes(t.stage??'')||t.stage==='http'&&([408,424,425,429].includes(t.http??0)||(t.http??0)>=500)
}
// Each round finishes the remaining slots in source order. No provider client is reachable here.
async function transferFiles(env:Env,row:Receipt,bundle:Bundle,progress?:()=>Promise<void>,background=false){
 const timeout=await waitMs(env,'noteImage'),start=Date.now()
 const ids:string[]=[],traces:ImageTrace[]=JSON.parse(row.transfer_trace||'[]')
 const failed=new Map<number,{error:unknown;trace:ImageTrace}>()
 let slots=bundle.urls.map((_,i)=>i)
 for(let round=0;round<(background?1:3)&&slots.length;round++){
  if(round){
   if(Date.now()-start>20000)break
   await new Promise(resolve=>setTimeout(resolve,round===1?2000:5000))
  }
  for(const i of slots){
   await progress?.()
   const trace:ImageTrace={index:i+1,attempt:round+1}
   try{
    ids[i]=await storeImage(env,row,bundle.urls[i],i,bundle,trace,background?Math.min(timeout,10000):timeout,round>0||background)
    failed.delete(i)
   }catch(error){
    trace.error=error instanceof AuthError?error.code:'HD_STORAGE'
    failed.set(i,{error,trace})
   }
   if(trace.stage!=='saved'||trace.host)traces.push(trace)
   const changed=await env.DB.prepare(`UPDATE note_hd_receipts SET transfer_trace=?,transfer_total=?,transfer_done=?,updated_at=?
    WHERE operation=? AND user_id=? AND state=? AND transfer_lease=?`)
    .bind(JSON.stringify(traces.slice(-40)),bundle.urls.length,ids.filter(Boolean).length,Date.now(),row.operation,row.user_id,background?'retry_files':'saving',background?row.transfer_lease!:0).run()
   if(!changed.meta.changes)throw pending()
  }
  slots=Array.from(failed).filter(([,v])=>transient(v.trace)).map(([i])=>i)
 }
 if(failed.size)throw Array.from(failed.values())[0].error
 return ids
}
// A refunded receipt can prefetch files, never charge or publish on behalf of another account.
export async function prefetchHd(env:Env,post:string,manual=false){
 const now=Date.now(),lease=now+150000
 const row=await env.DB.prepare(`UPDATE note_hd_receipts SET transfer_lease=?,transfer_attempts=transfer_attempts+1
  WHERE post_id=? AND state='retry_files' AND payload IS NOT NULL AND transfer_lease<=? AND created_at>?
  AND (?=1 OR (transfer_due<=? AND transfer_attempts<3)) AND transfer_attempts<8 RETURNING *`)
  .bind(lease,post,now,now-7*86400000,Number(manual),now).first<Receipt>()
 if(!row)return false
 let code:string|null=null
 try{await transferFiles(env,row,JSON.parse(row.payload!),undefined,true)}
 catch(e){code=e instanceof AuthError?e.code:'HD_STORAGE'}
 await env.DB.prepare(`UPDATE note_hd_receipts SET transfer_lease=0,transfer_due=?,error_code=?,updated_at=?
 WHERE operation=? AND transfer_lease=? AND state='retry_files'`).bind(code&&row.transfer_attempts!<3?Date.now()+300000:null,code,Date.now(),row.operation,lease).run()
 return true
}
export async function hdProgress(env:Env,user:string,text:string){
 let url:URL
 try{url=noteUrl(extractInput({shareText:text}).url)}catch{return null}
 const id=isShort(url)?await env.DB.prepare('SELECT note_id FROM note_hd_aliases WHERE user_id=? AND link_hash=?').bind(user,await aliasOf(env,url)).first<string>('note_id'):noteId(url.href)
 if(!id)return null
 const row=await env.DB.prepare('SELECT post_id,state,transfer_done,transfer_total,transfer_lease,transfer_due,transfer_trace,amount FROM note_hd_receipts WHERE user_id=? AND note_id=?').bind(user,id).first<Receipt>()
 return row?{post:row.post_id,state:row.state,done:row.transfer_done,total:row.transfer_total,lease:row.transfer_lease,due:row.transfer_due,amount:row.amount,missing:missing(row)}:null
}
export async function followHd(env:Env,s:ActiveSession,post:string,limit:number,fetchMissing:boolean){
 const get=()=>env.DB.prepare('SELECT * FROM note_hd_receipts WHERE user_id=? AND post_id=?').bind(s.user.id,post).first<Receipt>()
 let row=await get()
 if(!row||!Number.isSafeInteger(limit)||row.amount>limit)throw unavailable()
 if(row.state==='ready')return {result:await cached(env,row,true)}
 if(row.state==='retry_files'&&fetchMissing&&row.transfer_due&&row.transfer_due<=Date.now()){
  await prefetchHd(env,post)
  row=await get()
 }
 if(!row)throw unavailable()
 if(row.state==='retry_files'&&row.transfer_done&&row.transfer_done===row.transfer_total&&!row.transfer_lease&&row.amount<=limit)
  return {result:await resumeOwnedHd(env,s,post,row.amount)}
 return {state:row.state,due:row.transfer_due,lease:row.transfer_lease}
}
export async function resumeOwnedHd(env:Env,s:ActiveSession,post:string,expected:number){
 const previous=await env.DB.prepare("SELECT * FROM note_hd_receipts WHERE user_id=? AND post_id=? AND state='retry_files' AND payload IS NOT NULL").bind(s.user.id,post).first<Receipt>()
 if(!previous||previous.amount!==expected||previous.created_at<Date.now()-7*86400000)throw unavailable()
 const policy=await notePolicy(env)
 if(previous.shared_hit&&Math.min(policy.sharedPrice??expected,expected)!==expected)throw unavailable()
 const row=await claim(env,s,previous.note_id,expected,previous,undefined,{policy})
 try{
  const bundle:Bundle=JSON.parse(row.payload!)
  const ids=await transferFiles(env,row,bundle)
  await publish(env,s,row,bundle,ids,policy.ttlHours)
 }catch(e){
  await refund(env,row,e instanceof AuthError?e.code:'HD_STORAGE')
  throw transferError(await receipt(env,row.user_id,row.note_id)??row)
 }
 return cached(env,row,false)
}
export async function importHd(env:Env,s:Pick<ActiveSession,'user'|'sessionId'>,input:Record<string,unknown>,authorize:()=>Promise<void>,progress?:(operation?:string)=>Promise<void>){
 const source=extractInput({shareText:input.shareText})
 let link:URL
 try{link=noteUrl(source.url)}catch{throw new AuthError(400,'INVALID_EXTRACTION','请输入一条小红书笔记链接')}
 const user=s.user.id,db=env.DB
 const category=input.entry==='capture'&&typeof input.category==='string'?input.category:undefined
 if(category&&!await db.prepare('SELECT 1 FROM inspiration_categories WHERE id=? AND enabled=1').bind(category).first())
  throw new AuthError(400,'HD_CATEGORY','该分类已停用，请重新选择')
 const alias=isShort(link)?await aliasOf(env,link):undefined
 const policy=await notePolicy(env)
 const known=alias?await db.prepare('SELECT note_id FROM note_hd_aliases WHERE user_id=? AND link_hash=?').bind(user,alias).first<string>('note_id'):noteId(link.href)
 let previous=known?await receipt(env,user,known):null
 let canonical=known||(policy.shared&&alias?await lookupAlias(env,alias):null)
 if(canonical&&!previous)previous=await receipt(env,user,canonical)
 let pool=policy.shared&&canonical&&!previous?await pooled(env,canonical):null
 let page:PublicNoteResult|undefined
 // Public HTML is only an optional source of cache identity and missing metadata.
 // Even when a later redirect is rejected, retain a previously validated note ID.
 if(!pool&&(!previous||previous.state==='blocked')){
  let observed=''
  page=await extractPublicNote(source,Math.min(3500,await waitMs(env,'note')),value=>{observed=value})
  if(known&&!known.startsWith('short:')&&observed&&known!==observed)throw invalid()
  canonical=known||observed||canonical
  if(canonical&&!previous)previous=await receipt(env,user,canonical)
 }
 const id=canonical||(alias&&shortKey(alias))
 if(!id)throw invalid()
 if(!id.startsWith('short:')&&(!previous||previous.state==='blocked')){
  const original=await db.prepare("SELECT note_id FROM note_hd_aliases WHERE user_id=? AND link_hash=?")
   .bind(user,'canonical:'+id).first<string>('note_id')
  if(original){
   const paid=await receipt(env,user,original)
   if(paid?.state==='ready')previous=paid
  }
 }
 if(previous){
  if(alias&&!known)await db.prepare('INSERT OR IGNORE INTO note_hd_aliases(user_id,link_hash,note_id) VALUES(?,?,?)').bind(user,alias,previous.note_id).run()
  if(previous.state==='requesting'||previous.state==='saving'){
   const remaining=previous.updated_at+(await hdTimeouts(env))[previous.state]-Date.now()
   if(remaining>0)throw pending(Math.ceil(remaining/1000))
   await refund(env,previous,'INTERRUPTED')
   // A concurrent upload may have advanced. Only reuse this account's current receipt.
   previous=await receipt(env,user,id)
   if(!previous)throw pending()
  }
  if(previous.state==='ready'){
   const result=await cached(env,previous,true)
   const {record}=result
   if(category&&category!==record.data.category){
    await authorize()
    result.record=await new BusinessRepository(db,user).update('inspiration-posts',record.id,
     {name:record.name,kind:record.kind,data:{...record.data,category}},record.version)
   }
   await countNote(env,'personal').run()
   return result
  }
  if(previous.state==='blocked'){
   if(previous.error_code==='FILE_EXPIRED'&&input.confirmNewCharge!==true)throw new AuthError(409,'HD_EXPIRED_CONFIRM','上次下载地址已过期，重新解析将再次调用高清服务。')
   const seconds=retryDelay(previous,Date.now(),policy.cooldown*1000)
   if(seconds)throw locked(seconds)
  }else if((previous.transfer_lease??0)>Date.now())throw pending(10)
  else if(previous.state!=='retry_files'||!previous.payload)throw pending()
 }
 if(!policy.hd)throw new AuthError(409,'HD_PAUSED','高清原图解析已暂停')
 if(policy.shared&&page){
  const writes=webSnapshot(env,id,page,alias)
  if(writes.length)await db.batch(writes)
 }
 if(policy.shared&&!pool&&previous?.state!=='retry_files')pool=await pooled(env,id)
 let client:HttpRedFoxClient|undefined
 if(!pool&&(!previous||previous.state==='blocked')){
  if(page?.warnings.some(w=>w.includes('视频笔记')))throw new AuthError(422,'HD_VIDEO','高清图片解析不支持视频笔记，未调用高清接口。')
  const key=(await redfoxRuntime(env)).env.REDFOX_API_KEY
  if(!key?.trim()||!env.MEDIA)throw new AuthError(503,'HD_UNCONFIGURED','高清解析服务尚未配置，请选择标准解析或联系管理员')
  client=new HttpRedFoxClient({slot:ms=>redfoxSlot(env,'hd',ms,user),apiKey:key,timeoutMs:await waitMs(env,'noteHd')})
 }
 await authorize()
 const reserve=()=>claim(env,s,id,Number(input.expectedPoints),previous??undefined,alias,{policy,pool:pool?.token})
 let row:Receipt
 try{row=await reserve()}catch(error){
  if(!(error instanceof AuthError)||error.code!=='HD_PENDING'||!policy.shared||pool||previous||await receipt(env,user,id))throw error
  // A different owner may still be publishing. Wait only for a ready public copy.
  // Never send a second paid request on a timeout, cancellation or lost race.
  for(const ms of [100,300,700,1500,2500,3500,4500]){
   if(!await db.prepare("SELECT 1 FROM note_hd_receipts WHERE note_id=? AND state IN ('requesting','saving')").bind(id).first())break
   await new Promise(resolve=>setTimeout(resolve,ms))
  }
  pool=await pooled(env,id)
  if(!pool)throw error
  await authorize()
  row=await reserve()
 }
 let bundle:Bundle
 try{
  await progress?.(row.operation)
  if(row.payload)bundle=JSON.parse(row.payload)
  else{
   if(pool)bundle=fromPool(pool,id,link,category,input.entry)
   else{
    await countNote(env,'supplier').run()
    const media=await client!.getNoteMedia(link.href)
    bundle=supplierBundle(media,link,id,page,input,category)
    if(policy.shared)bundle.writeToken=crypto.randomUUID()
   }
   const saved=await db.prepare(`UPDATE note_hd_receipts SET state='saving',payload=?,updated_at=? WHERE operation=? AND user_id=? AND state='requesting'`)
    .bind(JSON.stringify(bundle),Date.now(),row.operation,user).run()
   if(!saved.meta.changes)throw pending()
  }
  if(bundle.writeToken){
   await db.prepare('INSERT OR IGNORE INTO note_hd_pool(token,note_id,expires_at) VALUES(?,?,?)')
    .bind(bundle.writeToken,id,Date.now()+86400000).run()
  }
  if(category)bundle.record.data.category=category
  const ids=await transferFiles(env,row,bundle,progress)
  await progress?.()
  await publish(env,s,row,bundle,ids,policy.ttlHours)
 }catch(error){
  const code=error instanceof RedFoxError||error instanceof AuthError?error.code:'HD_STORAGE'
  await refund(env,row,code)
  await countNote(env,'hd/'+code).run()
  const failed=await receipt(env,user,id)
  if(failed?.operation!==row.operation||failed.state==='ready')throw pending()
  if(failed.state==='blocked'){
   const reason=error instanceof RedFoxError||code==='HD_INCOMPLETE'&&error instanceof AuthError?error.message:'高清解析中断。'
   throw locked(retryDelay(failed,Date.now(),policy.cooldown*1000),reason+' 可稍后重试或先使用标准解析。',code==='HD_INCOMPLETE'?422:502,code)
  }
  throw transferError(failed)
 }
 return {...await cached(env,row,false),warnings:bundle.warnings}
}

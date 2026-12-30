import type {AuthService,ActiveSession} from '../auth/service'
import {AuthError} from '../auth/errors'
import {importHd} from '../notes/hd'
import {standardNote,countStandardResult} from '../notes/note-cache'
import {extractInput} from '../notes/service'
import {importSourceImage} from '../notes/image-import'
import {cleanNote} from '../../src/shared/note-text'
import {BusinessRepository} from '../business/repository'
import {parseRecord} from '../business/schema'
import {captureIdleMs,heartbeat} from './capture-timeout'
import type {Job} from './queue'

interface Entry {ordinal:number;url:string;post_id:string|null;next_image:number}
type Actor=Pick<ActiveSession,'user'|'sessionId'>
async function standard(auth:AuthService,actor:Actor,job:Job,note:Entry,category:string,check:()=>Promise<void>){
 const env=auth.env,repo=new BusinessRepository(env.DB,job.user_id)
 let record=note.post_id?await repo.get('inspiration-posts',note.post_id):null
 if(!record){
  await auth.throttle('public-note-extract',job.user_id,30,3600000)
  const source=await standardNote(env,extractInput({shareText:note.url}))
  if(!source.sourceUrl||source.contentSource!=='public-page'||!['success','partial'].includes(source.status)||!(source.title.trim()||source.body.trim()))throw new AuthError(422,'NO_NOTE','暂时无法读取公开笔记，请核对链接')
  const cleaned=cleanNote(source.body,source.topics)
  await check()
  await countStandardResult(env,job.user_id,source)
  record=await repo.create('inspiration-posts',parseRecord('inspiration-posts',{
   name:Array.from(source.title.trim()||'小红书参考').slice(0,100).join(''),kind:'xiaohongshu',
   data:{title:source.title,author:source.author,body:cleaned.body,topics:cleaned.topics.slice(0,20),sourceUrl:source.sourceUrl,imageUrls:source.images.slice(0,10),assetIds:[],category,favorite:false}
  }),'capture')
  await env.DB.prepare('UPDATE studio_job_notes SET post_id=?,name=? WHERE job_id=? AND ordinal=?').bind(record.id,record.name,job.id,note.ordinal).run()
 }
 if(record.deletedAt)throw new AuthError(409,'REMOVED','请先恢复回收站中的笔记')
 const urls=record.data.imageUrls as string[]|undefined
 for(let i=note.next_image;i<(urls?.length??0);i++){
  await auth.throttle('source-image-import',job.user_id,60,3600000)
  const saved=await importSourceImage(env,job.user_id,actor.sessionId,record.id,{expectedVersion:record.version,sourceIndex:i},check)
  await check()
  record=saved.record
  await env.DB.prepare('UPDATE studio_job_notes SET next_image=? WHERE job_id=? AND ordinal=?').bind(i+1,job.id,note.ordinal).run()
 }
 return {record,charged:0,cached:false}
}
export async function captureStep(auth:AuthService,actor:Actor,job:Job,check:()=>Promise<void>){
 const env=auth.env,db=env.DB,{hd,category,expectedPoints}=JSON.parse(job.payload)
 const note=await db.prepare("SELECT * FROM studio_job_notes WHERE job_id=? AND state='waiting' ORDER BY ordinal LIMIT 1").bind(job.id).first<Entry>()
 const ms=await captureIdleMs(env,!!hd)
 const progress=(operation?:string)=>heartbeat(env,job,ms,operation)
 const verify=async()=>{await check();await progress()}
 let pause=''
 if(note){
  try{
   if(!await db.prepare('SELECT 1 FROM inspiration_categories WHERE id=? AND enabled=1').bind(category).first())throw new AuthError(400,'HD_CATEGORY','此分类已停用')
   if(hd)await auth.throttle('hd-note-extract',job.user_id,90,3600000)
   await progress()
   await (env.CAPTURE_QUEUE??env.VIDEO_QUEUE)?.send({jobId:'capture-watch-'+job.id+':'+job.claim},{delaySeconds:ms/1000})
   const result=hd?await importHd(env,actor,{shareText:note.url,entry:'capture',category,expectedPoints},verify,progress):await standard(auth,actor,job,note,category,verify)
   await db.prepare(`UPDATE studio_job_notes SET state='done',name=?,url='',post_id=?,charged=?,cached=?,error=NULL WHERE job_id=? AND ordinal=? AND state='waiting' AND EXISTS(SELECT 1 FROM studio_jobs WHERE id=? AND claim=?)`)
    .bind(result.record.name,result.record.id,result.charged,Number(result.cached),job.id,note.ordinal,job.id,job.claim).run()
  }catch(e){
   const err=e instanceof AuthError?e:new AuthError(503,'UNKNOWN','结果待核对，请稍后重试',120)
   await db.prepare("UPDATE studio_job_notes SET state='failed',error=?,retry_at=? WHERE job_id=? AND ordinal=? AND state='waiting' AND EXISTS(SELECT 1 FROM studio_jobs WHERE id=? AND claim=?)")
    .bind(err.message,Date.now()+(err.retryAfter??0)*1000,job.id,note.ordinal,job.id,job.claim).run()
   if(![400,404,422].includes(err.status)||err.code==='HD_CATEGORY')pause=err.message
  }
 }
 const stats=await db.prepare("SELECT SUM(state='done') done,SUM(state='failed') failed FROM studio_job_notes WHERE job_id=?").bind(job.id).first<{done:number;failed:number}>()
 const {done,failed}=stats!,left=job.total-done-failed
 return {done,failed,state:left?(pause?'paused':'running'):(failed?'failed':'done'),error:pause||null,label:left?(pause?'解析已暂停':'正在解析第 '+(done+failed+1)+' 篇'):failed?'部分笔记未完成':'已存入我导入的笔记'}
}

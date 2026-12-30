import type {Env} from '../../src/worker/env'
import {validateVideo,type ModelOptions} from '../../shared/custom-api'
import {AuthError} from '../auth/errors'
import {sealDelivery,openDelivery} from '../providers/crypto'
import {acquire} from '../providers/concurrency'
import {ImageDispatch} from '../providers/image-dispatch'
import {requireModelNetwork} from '../providers/budget'
import {cnyMicros} from '../videos/receipt'
import {submit,status,download,type VideoResponse,type VideoRequest} from '../videos/adapter'
import {releaseDue} from '../points/holds'
import {invalid} from './canvas-video'

export type VideoPayload={seconds:number;resolution:number;ratio:string;firstLast?:boolean;images:string[];videos:string[];audios:string[]}
type RecordInfo={id:string;user:string;version:number;model:string;options:ModelOptions}
type Row={model_id:string;credential_version:number;billing_request:string|null;status:string}
// Private per-operation state. Signed result URLs and provider controls never
// enter the browser, exported workflow, prompt snapshot or task log.
const key=(r:Pick<RecordInfo,'id'|'user'>)=>'canvas-requests/'+encodeURIComponent(r.user)+'/'+r.id
export async function discardStagedVideo(env:Env,user:string,id:string){
 const path=key({id,user})
 await Promise.all([path+'.mp4',path+'.meta'].map(name=>env.MEDIA.delete(name))).catch(()=>console.warn('CANVAS_STAGING_RETAINED',id))
}
async function stage(env:Env,r:RecordInfo,v:VideoResponse){
 const path=key(r)
 if(v.bytes){
  if(String.fromCharCode(...v.bytes.subarray(4,8))!=='ftyp')invalid('视频数据不完整，请核对原任务')
  await env.MEDIA.put(path+'.mp4',v.bytes)
 }
 const now=Date.now(),failed=v.state==='failed'
 const amount=cnyMicros(v.usage)
 const saved={options:r.options,task:v.id,state:v.state,url:v.url,progress:v.progress,
  next:v.state==='pending'&&r.options.pollSeconds?Date.now()+r.options.pollSeconds*1000:0}
 await env.MEDIA.put(path+'.meta',await sealDelivery(env,r.user,r.id,'canvas-video',JSON.stringify(saved)))
 await env.DB.prepare(`UPDATE provider_runs SET billing_request=?,provider_request_id=?,updated_at=?,
 charge_cny_micros=coalesce(?,charge_cny_micros),charge_basis=CASE WHEN ? IS NULL THEN charge_basis ELSE 'receipt' END,
 status=CASE WHEN ? THEN 'failed' ELSE status END,error_code=CASE WHEN ? THEN 'VIDEO_FAILED' ELSE NULL END,
 completed_at=CASE WHEN ? THEN ? ELSE completed_at END
 WHERE id=? AND user_id=? AND feature='commerce' AND capability='video'`)
 .bind(v.id,v.id,now,amount,amount,+failed,+failed,+failed,now,r.id,r.user).run()
 return saved
}
export async function submitCanvasVideo(env:Env,r:RecordInfo,x:VideoPayload,prompt:string,operation:string,reserve:()=>Promise<void>){
 const {user,id,options:o,version,model}=r
 const issue=validateVideo(o,{images:x.images.length,videoReference:!!x.videos.length,audioReference:!!x.audios.length,
  firstLast:x.firstLast,quality:String(x.resolution),ratio:x.ratio,seconds:x.seconds})
 if(issue||x.firstLast&&x.images.length!==2)invalid(issue||'首尾帧需要两张图片')
 const [w,h]=x.ratio.split(':').map(Number)
 const scale=x.resolution/Math.min(w,h)
 const input:VideoRequest={...x,prompt,operation,...(o.protocol==='video-openai'?{size:Math.round(w*scale)+'x'+Math.round(h*scale)}:{})}
 const gate=new ImageDispatch(env,user,id)
 try{
  const result=await submit(env,user,version,model,o,input,undefined,async()=>{
   await acquire(env,'openai','video',user,id,30000,undefined,model,version)
   await gate.lock()
   await reserve()
   gate.sent=true
   await gate.release()
  })
  await stage(env,r,result)
  return Response.json({task:id})
 }finally{await gate.release()}
}
export async function readCanvasVideo(env:Env,user:string,action:'status'|'download',id:string){
 const row=await env.DB.prepare("SELECT model_id,credential_version,billing_request,status FROM provider_runs WHERE id=? AND user_id=? AND feature='commerce' AND capability='video'").bind(id,user).first<Row>()
 if(!row)throw new AuthError(404,'CANVAS_MISSING','原视频任务不存在')
 if(row.status==='failed')return Response.json({status:'failed'})
 const path=key({id,user})
 const getFile=async()=>env.MEDIA.get(path+'.mp4')
 const file=action==='download'?await getFile():await env.MEDIA.head(path+'.mp4')
 if(!file){
  requireModelNetwork(env)
  const state=await env.MEDIA.get(path+'.meta')
  if(!state)throw new AuthError(409,'CANVAS_UNKNOWN','视频提交状态待核对，未重发')
  let data=JSON.parse(await openDelivery(env,user,id,'canvas-video',await state.arrayBuffer())) as Awaited<ReturnType<typeof stage>>
  if(!data.task||row.billing_request&&row.billing_request!==data.task)throw new AuthError(409,'CANVAS_UNKNOWN','请核对原视频任务编号')
  const {credential_version:version,model_id:model}=row
  const {options}=data
  const record={id,user,model,version,options}
  if(data.state==='pending'&&data.next>Date.now())return Response.json({status:'pending',progress:data.progress})
  if(data.state==='pending'){
   const result=await status(env,user,version,model,options,data.task)
   data=await stage(env,record,result)
  }
  if(data.state!=='completed'||action==='status')return Response.json({status:data.state,progress:data.progress})
  if(!await env.MEDIA.head(path+'.mp4')){
   try{
    const bytes=await download(env,user,version,model,options,{id:data.task,url:data.url})
    await stage(env,record,{id:data.task,state:'completed',bytes})
   }catch(error){
    // An expired temporary link can be refreshed by querying the same ID only.
    if(data.url&&!data.task.startsWith('sync-'))await stage(env,record,{id:data.task,state:'pending'})
    throw error
   }
  }
 }
 if(action==='status')return Response.json({status:'completed'})
 const media=file&&'body' in file?file:await getFile()
 if(!media)throw new AuthError(409,'CANVAS_VIDEO_DOWNLOAD','未取回原片，请重试下载')
 const now=Date.now()
 await env.DB.prepare("UPDATE provider_runs SET status='succeeded',output_count=1,completed_at=coalesce(completed_at,?),updated_at=?,latency_ms=coalesce(latency_ms,?-created_at),error_code=NULL WHERE id=? AND user_id=?").bind(now,now,now,id,user).run()
 await releaseDue(env,id).catch(()=>{})
 return new Response(media.body as unknown as BodyInit,{headers:{'Content-Type':'video/mp4'}})
}

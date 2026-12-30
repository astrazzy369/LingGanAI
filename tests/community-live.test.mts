import {test,type TestContext} from 'node:test'
import assert from 'node:assert/strict'
import {spawnSync} from 'node:child_process'
import {once} from 'node:events'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {readFileSync,mkdtempSync,rmSync} from 'node:fs'
import {fixture} from './fixture.mts'
import {randomToken} from '../server/auth/crypto'
import {seedSkills} from '../scripts/community-skills.mjs'
import {defaultOptions,type ModelOptions} from '../shared/custom-api'
import {defaultLiveSettings} from '../src/shared/live-settings'
import {VideoService} from '../server/videos/service'
import {handleVideos} from '../server/videos/http'
import {prepareVideoRequest} from '../server/videos/adapter'
import {processJob} from '../server/jobs/runner'
import {processVideoMessage} from '../server/videos/queue'
import {createMediaServer} from '../media/server.ts'

async function setup(t:TestContext,options:ModelOptions=defaultOptions('video')){
 const {account,db,env}=fixture()
 t.after(()=>db.close())
 seedSkills(db)
 const user='live-tester',a=await account(user),key=randomToken(),modelId='my-video-01'
 const create=async (modelId:string,key:string,baseUrl:string,options:ModelOptions)=>{
  const {credential:c}=await a.call('/openai/credentials','POST',{name:modelId,key,baseUrl,mediaHosts:['files.example.com'],idempotencyKey:randomToken()})
  await a.call('/openai/models/manual','PUT',{credentialId:c.id,credentialVersion:c.version,modelId,options,makeDefault:true})
  return (await a.repo.mappings()).find(m=>m.modelId===modelId&&m.credentialVersion===c.version)!
 }
 const mapping=await create(modelId,key,'https://video.example.com/gateway/v1',options)
 assert.ok(mapping?.usable)
 const video=new VideoService(env,user,a.sid)
 const media=new Map<string,any>(),messages:string[]=[]
 const reference=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR4nGNgYAAAAAMAASsJTYQAAAAASUVORK5CYII=','base64')
 env.MEDIA={
  put:async (k,data,meta)=>{if(media.has(k)&&meta?.onlyIf)return null
   const bytes=new Uint8Array(data)
   const entry={key:k,size:bytes.length,uploaded:new Date(),customMetadata:meta?.customMetadata??{},arrayBuffer:async()=>bytes.slice().buffer}
   media.set(k,entry);return entry
  },head:async k=>media.get(k),get:async k=>media.has(k)?{...media.get(k),body:new Response(await media.get(k).arrayBuffer()).body}:undefined,delete:async k=>media.delete(k)
 } as any
 env.VIDEO_QUEUE={send:async ({jobId})=>{messages.push(jobId)}} as any
 env.MEDIA_PROCESSOR={fetch:async ()=>Response.json({ok:true,version:1})} as any
 env.MEDIA_PROCESSOR_TOKEN=randomToken()
 for(const id of ['photo1','photo2']){
  const expires=Date.now()+3600000
  db.prepare("INSERT INTO asset_groups(id,user_id,group_type,created_at,updated_at,expires_at) VALUES(?,?,'generated_image',1,1,?)").run(id,user,expires)
  db.prepare("INSERT INTO assets(id,user_id,asset_group_id,asset_type,object_key,filename,content_type,file_size,status,upload_token_hash,upload_expires_at,created_at,updated_at,expires_at) VALUES(?,?,?,'generated_image',?,'photo.png','image/png',?,'active','',0,1,1,?)").run(id,user,id,id,reference.length,expires)
  await env.MEDIA.put(id,reference)
 }
 const body={background:true,sourceAssetId:'photo1',settings:{...defaultLiveSettings(),quality:'480'},modelId,credentialVersion:mapping.credentialVersion,mappingVersion:mapping.version,idempotencyKey:randomToken()}
 async function runTicket(id:string){
  const ticket=db.prepare('SELECT id FROM studio_jobs WHERE result_id=?').get(id)
  assert.ok(ticket)
  await processJob(env,String(ticket.id))
 }
 async function step(id:string){
  db.prepare("UPDATE video_jobs SET next_poll_at=0 WHERE id=?").run(id)
  await processVideoMessage(env,id)
  return video.get(id)
 }
 return {db,env,user,a,key,body,video,create,step,runTicket,messages,media}
}

async function localMedia(t:TestContext,env:Awaited<ReturnType<typeof setup>>['env']){
 const dir=mkdtempSync(join(tmpdir(),'linggan-live-')),name=join(dir,'clip.mp4')
 t.after(()=>rmSync(dir,{recursive:true,force:true}))
 const clip=spawnSync('ffmpeg',['-hide_banner','-loglevel','error','-nostdin','-f','lavfi','-i','testsrc2=size=480x640:rate=24:duration=5','-c:v','libx264','-threads','2','-pix_fmt','yuv420p',name],{windowsHide:true})
 assert.equal(clip.status,0,clip.stderr?.toString())
 const bytes=readFileSync(name)
 const local=globalThis.fetch,server=createMediaServer({token:env.MEDIA_PROCESSOR_TOKEN})
 server.listen(0,'127.0.0.1')
 await once(server,'listening')
 t.after(()=>server.close())
 const base='http://127.0.0.1:'+server.address().port
 env.MEDIA_PROCESSOR={fetch:async (req:Request)=>local(new Request(base+new URL(req.url).pathname,req))} as any
 return bytes
}

test('Live 同步 MP4 直接出片，原片缓存恢复、静音和本地定长剪辑均不重复提交',async t=>{
 const {db,env,a,body,video,step,runTicket}=await setup(t,{...defaultOptions('video'),seconds:[3],protocol:'video-openai'})
 const bytes=await localMedia(t,env)
 let count=0
 t.mock.method(globalThis,'fetch',async (input:any,init:any)=>{
  assert.equal(init.method,'POST');count++
  assert.ok(init.body instanceof FormData)
  assert.equal(init.body.get('seconds'),'3')
  assert.equal(init.body.get('size'),'480x640')
  return new Response(bytes,{headers:{'Content-Type':'video/mp4'}})
 })
 const original={...body,settings:{...body.settings,seconds:3,ratio:'3:4'}}
 const task=await video.create(original)
 await runTicket(task.id)
 const sent=await step(task.id)
 assert.equal(sent.status,'polling',String(sent.errorCode))
 assert.ok(sent.providerId?.startsWith('sync-'))
 // Simulate a crash between staging the MP4 and recording its receipt.
 db.prepare("UPDATE video_jobs SET status='submitting',provider_id=NULL,provider_state=NULL,lease_until=0 WHERE id=?").run(task.id)
 const finished=await step(task.id)
 assert.equal(finished.status,'succeeded',String(finished.errorCode))
 assert.equal(finished.output?.video?.duration,3)
 assert.equal(finished.input.editBeforeDelivery,false)
 assert.equal((await video.create(original)).id,task.id)
 assert.equal((await step(task.id)).status,'succeeded')
 assert.equal((await a.call('/budget')).used,1)
 assert.equal(count,1)
})

test('Live 单图、批量转实况，离线模拟异步受理、超时查询、下载恢复、真实剪辑及不重复计次',async t=>{
 const {env,db,a,key,body,video,step,runTicket}=await setup(t,{...defaultOptions('video'),idField:'data.id',statusField:'data.state',resultField:'data.movie',promptStyle:'h3'})
 const bytes=await localMedia(t,env)
 let submissions=0,queries=0,downloads=0
 t.mock.method(globalThis,'fetch',async (input:any,init:any)=>{
  const target=String(input),headers=new Headers(init.headers)
  if(target.startsWith('https://files.example.com/')){
   assert.equal(headers.has('authorization'),false)
   if(++downloads===1)throw Error('interrupted download')
   return new Response(bytes,{headers:{'Content-Type':'video/mp4'}})
  }
  assert.equal(headers.get('authorization'),'Bearer '+key)
  if(init.method==='POST'){
   const b=JSON.parse(init.body)
   assert.equal(target,'https://video.example.com/gateway/v1/videos')
   assert.match(b.prompt,/integrated_multimodal_description/)
   assert.doesNotMatch(b.prompt,/\p{Script=Han}/u)
   assert.equal(b.seconds,5)
   assert.match(b.image,/^data:image\/png;base64,/)
   return Response.json({data:{id:'remote-'+(++submissions),state:'queued'}})
  }
  assert.equal(target,'https://video.example.com/gateway/v1/videos/remote-1')
  if(++queries===1)throw Error('status timeout')
  return Response.json({data:{id:'remote-1',state:'completed',movie:'https://files.example.com/item.mp4?token=signed'},usage:{amount:'0.72',currency:'CNY'}})
 })
 const batch={...body,sourceAssetIds:['photo1','photo2'],settings:{...body.settings,quantity:2}}
 const req=await handleVideos(a.request('video-jobs','POST',batch),env,'local')
 const first=(await req!.json()).data
 assert.equal(first.batch.length,2)
 assert.equal((await video.create(batch)).id,first.id)
 await assert.rejects(video.create({...batch,sourceAssetIds:['photo2','photo1']}),{code:'IDEMPOTENCY_CONFLICT'})
 await runTicket(first.id)
 assert.equal((await step(first.batch[1].id)).status,'queued')
 const sent=await step(first.id)
 assert.equal(sent.status,'polling',String(sent.errorCode))
 assert.equal(sent.providerId,'remote-1')
 assert.equal((await step(first.id)).status,'polling')
 assert.equal((await step(first.id)).status,'polling')
 const fetched=await step(first.id)
 assert.equal(fetched.status,'succeeded',String(fetched.errorCode))
 assert.ok(fetched.editSource)
 assert.equal(JSON.stringify(fetched).includes('signed'),false)
 assert.equal(db.prepare('SELECT charge_cny_micros FROM provider_runs WHERE id=?').get(first.id)?.charge_cny_micros,720000)
 const edited=await video.compose(first.id,{startMs:0,endMs:2000,speed:1})
 assert.equal(edited.output.video.duration,2)
 assert.equal((await video.compose(first.id,{startMs:0,endMs:2000,speed:1})).output.assetId,edited.output.assetId)
 assert.equal((await step(first.id)).status,'succeeded')
 assert.deepEqual([submissions,queries,downloads],[1,2,2])
 assert.equal((await a.call('/budget')).used,1)
 assert.equal((await step(first.batch[1].id)).providerId,'remote-2')
 assert.equal(submissions,2)
})

test('Live 能力、账号、离线开关、未知提交和正式请求前的拦截',async t=>{
 const {a,env,body,video,step,runTicket}=await setup(t)
 let calls=0
 t.mock.method(globalThis,'fetch',async()=>{calls++;throw Error('unknown transport')})
 await assert.rejects(video.create({...body,settings:{...body.settings,seconds:6}}),{code:'VIDEO_INPUT_INVALID'})
 await assert.rejects(video.create({...body,settings:{...body.settings,generationMode:'advanced'}}),{code:'LIVE_VISION_REQUIRED'})
 env.COMMUNITY_OFFLINE='1'
 await assert.rejects(video.create(body),{code:'COMMUNITY_OFFLINE'})
 env.COMMUNITY_OFFLINE='0'
 assert.equal(calls,0)
 const task=await video.create(body)
 await runTicket(task.id)
 assert.equal((await step(task.id)).status,'unknown_provider_state')
 await video.dispatch(task.id)
 await step(task.id)
 assert.equal(calls,1)
 assert.equal((await a.call('/budget')).used,1)
})

test('Live 高级生成只用一次独立识图调用，多个同图备选共享规划',async t=>{
 const {db,key,a,body,video,step,create,runTicket}=await setup(t)
 const visionKey=randomToken()
 const vis=await create('my-vision',visionKey,'https://text.example.com/t/v1',defaultOptions('text'))
 let text=0,images=0
 t.mock.method(globalThis,'fetch',async(input:any,init:any)=>{
  const headers=new Headers(init.headers)
  if(String(input)==='https://text.example.com/t/v1/chat/completions'){
   assert.equal(headers.get('authorization'),'Bearer '+visionKey);text++
   return Response.json({choices:[{finish_reason:'stop',message:{content:'{"motion":"手指缓慢移动"}'}}]})
  }
  assert.equal(headers.get('authorization'),'Bearer '+key)
  assert.match(JSON.parse(init.body).prompt,/手指缓慢移动/)
  images++
  return Response.json({id:'remote-'+images,status:'failed'})
 })
 const task=await video.create({...body,vision:{modelId:vis.modelId,credentialVersion:vis.credentialVersion,version:vis.version},settings:{...body.settings,quantity:2,generationMode:'advanced'}})
 await runTicket(task.id)
 for(const item of task.batch)await step(item.id)
 assert.deepEqual([text,images],[1,2],JSON.stringify(db.prepare('SELECT id,status,error_code FROM provider_runs').all()))
 assert.equal((await a.call('/budget')).used,3)
})

test('视频协议映射、multipart 和不兼容参数',()=>{
 const input={prompt:'demo',images:['data:image/png;base64,YWJj'],seconds:5,resolution:720,ratio:'9:16',size:'720x1280'}
 const form=prepareVideoRequest('demo',{...defaultOptions('video'),protocol:'video-openai'},input)
 assert.ok(form.body instanceof FormData)
 assert.equal(form.body.get('input_reference')?.size,3)
 const req=prepareVideoRequest('demo',{...defaultOptions('video'),fields:{seconds:'duration'},imageEncoding:'base64'},input)
 assert.equal(JSON.parse(String(req.body)).duration,5)
 assert.equal(JSON.parse(String(req.body)).image,'YWJj')
 assert.throws(()=>prepareVideoRequest('demo',defaultOptions('video'),{...input,videos:['data:video/mp4;base64,YWJj']}),{code:'VIDEO_INPUT_INVALID'})
})


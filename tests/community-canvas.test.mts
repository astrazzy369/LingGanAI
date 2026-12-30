import test from 'node:test'
import assert from 'node:assert/strict'
import {fixture} from './fixture.mts'
import {randomToken} from '../server/auth/crypto'
import {defaultOptions} from '../shared/custom-api'
import {seedSkills} from '../scripts/community-skills.mjs'
import {makeDoc} from '../scripts/community-examples.mjs'
import {convertBoard} from '../server/commerce/gallery-board.mjs'
import {workspace} from '../server/commerce/runtime/index.mjs'
import {catalog} from '../server/commerce/billing'
import {matchTemplateRoutes,nodeRouteIssue} from '../commerce-lab/model-routing.mjs'
import {isJob,evaluate} from '../commerce-lab/fusion.mjs'
import {canvasDelivery} from '../commerce-lab/ai/delivery.mjs'
import {readCanvasVideo} from '../server/commerce/video-provider'
import {userLimits} from '../server/providers/scheduling'
import sharp from 'sharp'
import {videoJobs} from '../server/commerce/runtime/video.mjs'
import {database,storage} from '../server/commerce/runtime/storage.mjs'
import {bindings,VideoPending} from '../server/commerce/runtime/models.mjs'
import {movements,transitions} from '../commerce-lab/core.mjs'
test('canvas image handoff polls only the accepted image ID after interruption',async t=>{
 const {service,calls,db,alice}=await setup(t,'async')
 const img={...node('mix'),mode:'free',quality:'standard',ratio:'3:4'}
 const b=await service().post('api/boards',{name:'async',nodes:[img]}) as any
 const args={id:b.id,revision:b.revision,target:img.id}
 const plan=await service().post('api/compose',args) as any
 const ref:any={}
 await service(ref).post('api/compose',{...args,allowCloud:1,confirm:plan.token})
 const first=await service(ref).advance(0,false)
 assert.equal(first.state,'running',first.label)
 assert.equal(db.prepare('SELECT task_id FROM community_image_tasks').get()?.task_id,'image-original')
 const restart=structuredClone(ref)
 const finish=await service(restart).advance(0,false)
 assert.equal(finish.state,'done',finish.label)
 assert.deepEqual(calls,['photo/v1/paint','photo/v1/check/image-original','photo/v1/check/image-original'])
 assert.equal(db.prepare("SELECT charge_cny_micros FROM provider_runs WHERE status='succeeded'").get()?.charge_cny_micros,251000)
 assert.equal((await alice.call('/budget')).used,1)
})
test('canvas video without an accepted ID remains under review and is not re-posted',async t=>{
 const {service,calls,db,bucket,image}=await setup(t,'unknown')
 await bucket.put('commerce/alice/frame.jpg',image)
 db.prepare("INSERT INTO commerce_assets VALUES('frame.jpg','alice')").run()
 const photo={...node('photo'),file:'frame.jpg'}
 const video={...node('video'),inputs:[photo.id],model:'offline',ratio:'3:4',seconds:5,resolution:'480p'}
 const b=await service().post('api/boards',{name:'unknown',nodes:[photo,video]}) as any
 const args={id:b.id,revision:b.revision,target:video.id}
 const q=await service().post('api/compose',args) as any
 const ref:any={}
 await service(ref).post('api/compose',{...args,confirm:q.token,allowCloud:1})
 assert.equal((await service(ref).advance(0,false)).state,'failed')
 assert.equal(db.prepare('SELECT status FROM provider_runs').get()?.status,'unknown_provider_state')
 const retry:any={}
 await service(retry).post('api/compose',{...args,resume:true})
 assert.equal((await service(retry).advance(0,false)).state,'failed')
 assert.deepEqual(calls,['motion/v1/videos'])
})
test('timeline previews do not submit, duplicate clips share a single accepted source and restart reuses the task ID',async t=>{
 const {calls,db,env,context,bucket,image,alice}=await setup(t)
 await bucket.put('commerce/alice/frame.jpg',image)
 const p={id:crypto.randomUUID(),config:{name:'sample',sku:'123',sources:['frame.jpg'],counts:[0]},slots:{'movie-1':{current:0,versions:[{refs:{}}]}}}
 const ai={model:context.models.choices.video.route,seconds:5,resolution:'480p',offset:0,take:1,direction:'Hold the product still'}
 const clip={photo:1,seconds:3,move:movements[0],transition:transitions[0],caption:'',ai}
 const edit={clips:[clip,structuredClone(clip)],coverIndex:0}
 const timeline=()=>videoJobs(database(env.DB),storage(env,'alice'),bindings(env,context).video)
 await assert.rejects(timeline().preview('alice',p,'movie-1',edit),/预览/)
 const plan=await timeline().quote('alice',p,{scope:'edit',list:['movie-1'],edit})
 assert.equal(plan.video.count,1)
 assert.deepEqual(calls,[])
 const run={id:crypto.randomUUID(),plan}
 await assert.rejects(timeline().execute('alice',p,'movie-1',run),VideoPending)
 db.prepare("UPDATE commerce_video_steps SET task=NULL").run()
 const result=await timeline().execute('alice',p,'movie-1',structuredClone(run))
 assert.equal(result[0],result[1])
 assert.deepEqual(await timeline().preview('alice',p,'movie-1',edit),result)
 assert.equal((await alice.call('/budget')).used,1)
 assert.deepEqual(calls,['motion/v1/videos','motion/v1/videos/example-task','motion/v1/videos/example-task','motion/v1/videos/example-task/content'])
})
function memoryMedia(){
 const data=new Map()
 return {
  async put(k:string,body:Uint8Array|string){data.set(k,Buffer.from(body))},
  async get(k:string){
   if(!data.has(k))return null
   const b=data.get(k)
   return {size:b.length,body:new Response(b).body,arrayBuffer:async()=>new Uint8Array(b).buffer,json:async()=>JSON.parse(b.toString())}
  },
  async head(k:string){return data.has(k)?{size:data.get(k).length}:null},
  async delete(k:string){data.delete(k)}
 }
}
async function setup(t:any,mode='normal'){
 const {env,db,account}=fixture()
 t.after(()=>db.close())
 seedSkills(db)
 const alice=await account('alice','admin')
 const keys:Record<string,string>={}
 const calls:string[]=[]
 const image=await sharp({create:{width:256,height:256,channels:3,background:'red'}}).jpeg().toBuffer()
 const clip=Buffer.alloc(150);clip.write('ftyp',4)
 const bucket=memoryMedia()
 Object.assign(env,{MEDIA:bucket,MEDIA_PROCESSOR_TOKEN:'fixture',MEDIA_PROCESSOR:{fetch:async(r:Request)=>{
  if(r.url.endsWith('/process/commerce')){
   const data=Buffer.from(await r.arrayBuffer())
   const info=JSON.parse(data.subarray(4,4+data.readUInt32BE()).toString())
   assert.equal(info.op,'jpeg')
   return new Response(Buffer.concat([Buffer.from([0,0,0,2,123,125]),image]))
  }
  return new Response()
 }}})
 let poll=0
 t.mock.method(globalThis,'fetch',async(input:string,init:any)=>{
  const url=new URL(input),host=url.hostname.split('.')[0]
  assert.equal(new Headers(init.headers).get('Authorization'),'Bearer '+keys[host])
  calls.push(host+url.pathname)
  if(url.pathname.endsWith('chat/completions'))return Response.json({choices:[{message:{content:'白底静物，杯子直立。'},finish_reason:'stop'}]})
  if(url.pathname.endsWith('/paint'))return Response.json({id:'image-original',status:'queued'})
  if(url.pathname.endsWith('/check/image-original'))return ++poll===1?new Response(null,{status:504}):
   Response.json({status:'completed',data:[{b64_json:image.toString('base64')}],usage:{amount:0.251,currency:'CNY'}})
  if(url.pathname.endsWith('images/generations'))return Response.json({data:[{b64_json:image.toString('base64')}]})
  if(url.pathname.endsWith('videos')){
   if(mode==='unknown')throw new Error('simulated lost reply')
   assert.match(JSON.parse(init.body).image,/^data:image\/jpeg/)
   return Response.json({id:'example-task',status:'processing'})
  }
  if(url.pathname.endsWith('/example-task'))return Response.json({id:'example-task',status:++poll===1?'processing':'completed',usage:{amount:0.123,currency:'CNY'}})
  if(url.pathname.endsWith('/example-task/content'))return new Response(clip)
  throw Error('unrecognized fixture route')
 })
 for(const [host,group] of [['first','text'],['second','text'],['photo','images'],['motion','video']] as const){
  keys[host]=randomToken()
  const {credential}=await alice.call('/openai/credentials','POST',{name:host,key:keys[host],baseUrl:'https://'+host+'.example.com/v1',idempotencyKey:randomToken()})
  await alice.call('/openai/models/manual','PUT',{credentialId:credential.id,credentialVersion:credential.version,modelId:group+'-canvas',name:'my '+host,options:mode==='async'&&group==='images'?{...defaultOptions(group),protocol:'async-image',submitPath:'/paint',statusPath:'/check/{id}',pollSeconds:1}:defaultOptions(group)})
 }
 const actor={user:'alice',session:alice.sid,live:true}
 const {summary}=await catalog(env,actor,true)
 const context={...actor,models:summary,limits:await userLimits(env,'alice')}
 const service=(ref:any={})=>workspace(env,context,ref)
 return {alice,context,service,calls,keys,db,env,summary,bucket,image}
}
const node=(type:string)=>({id:crypto.randomUUID(),label:type,type,x:0,y:0,prompt:'拍一张产品展示图',inputs:[],links:[]})
test('canvas three-stage chain uses independent endpoints, isolates same-name credentials, resumes by original operation and never rebills polling',async t=>{
 const {env,db,alice,service,calls,keys,summary}=await setup(t)
 const choices=summary.alternatives
 assert.equal(choices.text.length,2)
 assert.equal(choices.text[0].model,choices.text[1].model)
 assert.notEqual(choices.text[0].route,choices.text[1].route)
 for(const secret of Object.values(keys))assert.ok(!JSON.stringify(summary).includes(secret))
 const text={...node('ai'),route:choices.text[1].route}
 const photo={...node('mix'),mode:'free',quality:'standard',ratio:'3:4',links:[text.id]}
 const video={...node('video'),inputs:[photo.id],model:'offline',ratio:'3:4',resolution:'480p',seconds:5}
 const b=await service().post('api/boards',{name:'test',nodes:[text,photo,video]}) as any
 const request={id:b.id,revision:b.revision,targets:[video.id]}
 const plan=await service().post('api/pipeline',request) as any
 assert.equal(plan.count,3)
 const ref:any={}
 await service(ref).post('api/pipeline',{...request,confirm:plan.token,allowCloud:3})
 const advance=async(done:number)=>{
  const next=structuredClone(ref)
  const result=await service(next).advance(done,false)
  Object.assign(ref,next)
  assert.notEqual(result.state,'failed',result.label)
  return result
 }
 assert.equal((await advance(0)).done,1)
 assert.equal((await advance(1)).done,2)
 const waiting=await advance(2)
 assert.equal(waiting.state,'running')
 assert.equal(waiting.done,2)
 // Simulate a lost job checkpoint after successful provider acceptance.
 const reconstructed={pipeline:b.id,revision:b.revision,targets:ref.targets}
 const result=await service(reconstructed).advance(2,false)
 assert.equal(result.state,'done',result.label)
 assert.deepEqual(calls,['second/v1/chat/completions','photo/v1/images/generations','motion/v1/videos','motion/v1/videos/example-task','motion/v1/videos/example-task','motion/v1/videos/example-task/content'])
 const finished=await service().get('api/boards/'+b.id,new Request('http://canvas.local')) as any
 assert.equal(finished.results.length,3)
 assert.ok(canvasDelivery(finished).results.every((r:any)=>r.current&&r.status==='complete'))
 const row=db.prepare("SELECT id,status,charge_cny_micros FROM provider_runs WHERE capability='video'").get()!
 assert.equal(row.status,'succeeded')
 assert.equal(row.charge_cny_micros,123000)
 assert.equal((await alice.call('/budget')).used,3)
 await assert.rejects(readCanvasVideo(env,'bob','status',row.id as string),{code:'CANVAS_MISSING'})
 await service().post('api/hub',{action:'save',board:b.id,kind:'flow',revision:b.revision,title:'Test flow',category:'Test'})
 const exported=db.prepare("SELECT body FROM commerce_playbooks WHERE owner='alice'").get()!.body as string
 for(const value of [text.route,...Object.values(keys),'example.com'])assert.ok(!exported.includes(value))
})
test('canvas rejects incompatible plans before any generation and resolves personal routes on all community examples',async t=>{
 const {service,calls,summary}=await setup(t)
 const text=node('ai')
 const video={...node('video'),model:'offline',ratio:'3:4',seconds:10,resolution:'1080p',links:[text.id]}
 const b=await service().post('api/boards',{name:'incompatible',nodes:[text,video]}) as any
 await assert.rejects(service().post('api/pipeline',{id:b.id,revision:b.revision}),/需要参考图/)
 const single=await service().post('api/compose',{id:b.id,revision:b.revision,target:text.id}) as any
 assert.equal(single.count,1)
 const files=Array.from({length:12},()=>randomToken()+'.png')
 let videoNodes=0
 for(let i=0;i<12;i++){
  const {board}=convertBoard({title:'test',doc:makeDoc(i,files)})
  assert.ok(matchTemplateRoutes(board.nodes,summary))
  const values=evaluate(board.nodes)
  for(const n of board.nodes.filter((n:any)=>isJob(n.type))){
   assert.ok(n.route)
   assert.equal(nodeRouteIssue(summary,n,values[n.id].spec),'')
   if(n.type==='video')videoNodes++
  }
 }
 assert.equal(videoNodes,3)
 assert.deepEqual(calls,[])
})

test('authenticated canvas API verifies quote, deduplicates double click and runs a video through the durable studio queue',async t=>{
 const {env,alice,bucket,image,calls,db}=await setup(t)
 const queue:string[]=[]
 Object.assign(env,{VIDEO_QUEUE:{send:async({jobId}:{jobId:string})=>queue.push(jobId)}})
 await bucket.put('commerce/alice/frame.jpg',image)
 db.prepare("INSERT INTO commerce_assets VALUES('frame.jpg','alice')").run()
 const {commerceHttp}=await import('../server/commerce/http')
 const {processJob}=await import('../server/jobs/runner')
 const api=async(path:string,body?:any,profile='')=>{
  const r=await commerceHttp(alice.request('commerce/api/'+path,body?'POST':'GET',body,{'X-Commerce-Quote':profile,'X-Studio-Account':'alice'}),env)
  return r.json() as Promise<any>
 }
 const init=await api('init')
 const profile=init.pricing.profile
 assert.ok(init.videoBound)
 const photo={...node('photo'),file:'frame.jpg'}
 const video={...node('video'),inputs:[photo.id],model:'offline',ratio:'3:4',seconds:5,resolution:'480p'}
 const b=await api('boards',{name:'signed',nodes:[photo,video]})
 const args={id:b.id,revision:b.revision,target:video.id}
 await assert.rejects(api('compose',args,'stale'),{code:'CANVAS_QUOTE_CHANGED'})
 const plan=await api('compose',args,profile)
 const dispatch=()=>api('compose',{...args,allowCloud:1,confirm:plan.token},profile)
 const job=await dispatch()
 assert.ok(job.queueId)
 assert.equal((await dispatch()).queueId,job.queueId)
 assert.deepEqual(queue,['studio-'+job.queueId])
 assert.deepEqual(calls,[])
 for(let i=0;i<3;i++)await processJob(env,job.queueId)
 const end=db.prepare('SELECT state,label,done FROM studio_jobs WHERE id=?').get(job.queueId)!
 assert.equal(end.state,'done',String(end.label))
 assert.equal(end.done,1)
 const result=await api('boards/'+b.id)
 assert.equal(result.results[0].status,'complete')
 assert.equal(calls.filter(x=>x.endsWith('videos')).length,1)
 assert.equal((await alice.call('/budget')).used,1)
})

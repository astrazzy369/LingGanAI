import {test} from 'node:test'
import assert from 'node:assert/strict'
import {fixture} from './fixture.mts'
import {randomToken} from '../server/auth/crypto'
import {seedSkills} from '../scripts/community-skills.mjs'
import {defaultOptions} from '../shared/custom-api'
import {endpointFor,endpointConfig} from '../server/providers/endpoint'
import {ImageBatchService} from '../server/image-batches/service'
import {generationClient} from '../server/providers/channels'
import {ProviderRuns} from '../server/providers/runs'
import {upgradeModels} from '../scripts/upgrade-models.mjs'
import {PNG} from 'pngjs'
import {external} from '../scripts/start.mjs'
import {createServer} from 'node:http'
import {once} from 'node:events'

function mockAssets(env:any){
 const files=new Map<string,Buffer>()
 env.MEDIA={
  put:async(k:string,v:any)=>{const bytes=Buffer.from(await new Response(v).arrayBuffer());files.set(k,bytes);return {key:k,size:bytes.length}},
  get:async(k:string)=>{const b=files.get(k);return b?{body:new Response(b).body,arrayBuffer:()=>Promise.resolve(new Uint8Array(b).buffer),size:b.length}:null},
  head:async(k:string)=>files.has(k)?{size:files.get(k)!.length}:null,
  delete:async(k:string|string[])=>{for(const v of [k].flat())files.delete(v)}
 }
 return files
}
const picture=PNG.sync.write(new PNG({width:96,height:96,fill:true}))
const copy={choices:[{message:{content:JSON.stringify({title:'窗边的一碗苹果',body:'今天切开一个苹果，入口很爽脆。',tags:['水果','日常']})},finish_reason:'stop'}],usage:{prompt_tokens:50,completion_tokens:32,total_tokens:82,amount:'0.0012',currency:'CNY'}}
async function setup(t:any){
 const f=fixture(),{env,db,account}=f
 t.after(()=>db.close())
 seedSkills(db)
 const files=mockAssets(env)
 const who=await account('alice')
 async function add(group:'text'|'images'|'video',id:string,extra:any={}){
  const key=randomToken(),baseUrl='https://'+group+'.example.com/gateway/v1'
  const {credential:c}=await who.call('/openai/credentials','POST',{name:group,key,baseUrl:baseUrl+'/',auth:'x-api-key',mediaHosts:['cdn.example.com'],idempotencyKey:randomToken()})
  const body={credentialId:c.id,credentialVersion:c.version,modelId:id,options:{...defaultOptions(group),...extra},name:'我的'+group,makeDefault:true,enabled:true}
  await who.call('/openai/models/manual','PUT',body)
  return {key,baseUrl,body}
 }
 return {...f,who,files,add}
}

test('manual BYOK, same model ID across 3 endpoints, private config, discovery, reorder, disable, delete, migration',async t=>{
 const {who,env,db,account,add}=await setup(t),model='local/shared:v1'
 const a=await add('text',model),b=await add('images',model),c=await add('video',model)
 const state=await who.call()
 assert.equal(state.mappings.length,5)
 assert.ok(state.mappings.every((m:any)=>m.usable&&m.modelId===model&&m.options.purposes.includes(m.purpose)))
 assert.equal(state.credentials.find((m:any)=>m.id===c.body.credentialId).baseUrl,c.baseUrl)
 for(const item of [a,b,c])assert.equal(JSON.stringify(state).includes(item.key),false)
 const other=await account('bob')
 await assert.rejects(other.call('/openai/models/manual','PUT',a.body))
 assert.equal((await other.call()).mappings.length,0)
 const fetch=t.mock.method(globalThis,'fetch',async(input:any,init:any)=>{
  assert.equal(input,a.baseUrl+'/models')
  assert.equal(new Headers(init.headers).get('x-api-key'),a.key)
  return Response.json({data:[{id:model},{id:'gpt-standby'}]})
 })
 await who.call('/openai/models/refresh','POST',{credentialId:a.body.credentialId})
 assert.equal(fetch.mock.callCount(),1)
 assert.equal((await who.call('/openai/models')).items.find((m:any)=>m.id===model).options.protocol,'chat')
 const save=(body:any)=>who.call('/openai/models/manual','PUT',body)
 await save({...a.body,modelId:'second',makeDefault:false})
 assert.equal((await who.call()).mappings.find((m:any)=>m.purpose==='text').modelId,model)
 await save({...a.body,modelId:'second'})
 assert.equal((await who.call()).mappings.find((m:any)=>m.purpose==='text').modelId,'second')
 await save({...a.body,modelId:'second',enabled:false})
 assert.equal((await who.call()).mappings.find((m:any)=>m.purpose==='text').modelId,model)
 await assert.rejects(who.call('/openai/model-bindings','PUT',{group:'video',models:[a.body],expectedVersions:{video:1}}))
 await who.call('/openai/models/manual','DELETE',{modelId:model,credentialId:b.body.credentialId,credentialVersion:2})
 assert.equal((await who.call()).mappings.length,3)
 assert.equal((await endpointFor(env,'alice',2,model)).config.baseUrl,b.baseUrl)
 db.exec('INSERT INTO community_installation VALUES(1,0),(2,0); DROP TABLE community_image_tasks;')
 upgradeModels(db);upgradeModels(db)
 assert.equal(db.prepare('SELECT max(version) v FROM community_installation').get()!.v,3)
 assert.equal(await who.repo.secret(await who.repo.credential(3)),c.key)
})

test('isolated custom model routes, data URI images, receipt, async resume by ID, safe media download',async t=>{
 const {env,db,add,who,run}=await setup(t)
 const a=await add('text','my-text',{submitPath:'/complete'})
 const b=await add('images','my-image',{protocol:'async-image',idField:'job.code',submitPath:'/paint',statusPath:'/check/{id}',resultField:'result.picture',pollSeconds:1})
 let posts=0,gets=0
 t.mock.method(globalThis,'fetch',async(input:any,init:any)=>{
  const h=new Headers(init.headers)
  assert.equal(init.redirect,'manual')
  if(input===a.baseUrl+'/complete'){assert.equal(h.get('x-api-key'),a.key);return Response.json(copy)}
  if(input===b.baseUrl+'/paint'){
   posts++;assert.equal(h.get('x-api-key'),b.key)
   assert.equal(JSON.parse(init.body).image,'data:image/png;base64,'+picture.toString('base64'))
   return Response.json({job:{code:'job_7'}})
  }
  if(input===b.baseUrl+'/check/job_7'){gets++;assert.equal(init.method,'GET');return Response.json({status:'completed',result:{picture:'https://cdn.example.com/picture.png'}})}
  assert.equal(input,'https://cdn.example.com/picture.png')
  assert.equal(h.has('x-api-key')||h.has('authorization'),false)
  return new Response(picture,{headers:{'content-type':'image/png'}})
 })
 const text=new ProviderRuns(env,'alice',who.sid)
 const probe={kind:'probe' as const,capability:'text' as const,credentialVersion:1,modelId:'my-text',idempotencyKey:randomToken()}
 const first=await text.execute(probe)
 assert.equal(first.status,'succeeded',first.errorCode??'text')
 assert.equal((await text.execute(probe)).id,first.id)
 assert.equal((await who.call('/history')).items[0].micros,1200)
 run('paint','alice','my-image','openai','image_edit','images',2)
 const client=generationClient('openai',env,'alice','paint',b.key,fetch,[b.key],async()=>{},15000,5000)
 const img=await client.image('my-image','测试',{bytes:picture,contentType:'image/png'})
 assert.equal(img.data.data[0].b64_json,picture.toString('base64'))
 assert.equal(db.prepare('SELECT task_id FROM community_image_tasks').get()!.task_id,'job_7')
 const {fetchRecovered}=await import('../server/image-batches/recovery.ts')
 const prior={id:'paint',task:'job_7'} as any
 const recovered=await fetchRecovered(env,'alice',prior,client,fetch,[b.key],async()=>{},4000)
 assert.equal(recovered.data.data[0].b64_json,picture.toString('base64'))
 assert.equal(posts,1);assert.equal(gets,2)
 const ep=await endpointFor(env,'alice',2,'my-image')
 await assert.rejects(ep.media('https://other.example.com/1.png'))
 await assert.rejects(ep.request('//other.example.com'))
})

test('only explicit loopback destinations can reach local services, offline and private DNS remain blocked',async t=>{
 const {who,env}=await setup(t)
 for(const addr of ['http://example.com','https://localhost:10000','https://169.254.169.254','https://127.0.0.1','https://[::1]','https://secret@example.com','https://api.example.com/?token=secret']){
  assert.throws(()=>endpointConfig(env,{baseUrl:addr}))
 }
 assert.equal((await external(new Request('https://demo.example.com/'),'',async()=>[{address:'127.0.0.1',family:4}])).status,403)
 const mock=createServer((req,res)=>{res.writeHead(200,{'content-type':'application/json'});res.end(JSON.stringify({path:req.url,auth:req.headers.authorization??null}))})
 mock.listen(0,'127.0.0.1');await once(mock,'listening');t.after(()=>mock.close())
 const origin='http://127.0.0.1:'+((mock.address() as any).port)
 env.COMMUNITY_LOCAL_API_ORIGINS=origin
 await who.call('/openai/credentials','POST',{name:'local',auth:'none',key:'',baseUrl:origin+'/v1',idempotencyKey:randomToken()})
 const ep=await endpointFor(env,'alice',1,'alpha',(url,init)=>external(new Request(url,init),origin) as any)
 const response=await ep.request('/models')
 assert.deepEqual(await response.json(),{path:'/v1/models',auth:null})
 env.COMMUNITY_OFFLINE='1'
 await assert.rejects(ep.request('/models'),{code:'COMMUNITY_OFFLINE'})
})

for(const standard of [true,false])for(const kind of ['images','full-note'] as const)test(kind+(standard?' standard':' advanced')+' creation uses separate pinned model credentials, one image POST and no extra text',async t=>{
 const {env,db,add,who}=await setup(t)
 const a=await add('text','my-text'),b=await add('images','my-image')
 const task=crypto.randomUUID(),now=Date.now()
 const data={imageMode:'free',identityFeatures:['圆形','果皮','带梗'],imageRatio:'1:1',imageCount:1,imageCategory:'水果',requirements:'桌面上放着一只苹果',sourceNote:'今天的水果分享，这个苹果很清脆。',assetIds:[]}
 db.prepare('INSERT INTO tasks(id,user_id,name,kind,data_json,created_at,updated_at) VALUES(?,?,?,?,?,?,?)').run(task,'alice','offline',kind,JSON.stringify(data),now,now)
 db.prepare('INSERT INTO note_drafts(id,user_id,data_json,created_at,updated_at) VALUES(?,?,?,?,?)').run(task,'alice',JSON.stringify(data),now,now)
 let texts=0,imgs=0
 t.mock.method(globalThis,'fetch',async(input:any,init:any)=>{
  const key=new Headers(init.headers).get('x-api-key')
  if(input===a.baseUrl+'/chat/completions'){texts++;assert.equal(key,a.key);return Response.json(!standard&&(kind==='images'||texts>1)?{choices:[{message:{content:JSON.stringify({shots:[{prompt:'桌面上放着一个苹果，保留果梗和红色纹路。'}]})},finish_reason:'stop'}]}:copy)}
  assert.equal(input,b.baseUrl+'/images/generations');assert.equal(key,b.key);imgs++
  return Response.json({data:[{b64_json:picture.toString('base64')}]})
 })
 const svc=new ImageBatchService(env,'alice',who.sid,kind)
 const pin=(m:any)=>({modelId:m.body.modelId,credentialVersion:m.body.credentialVersion,mappingVersion:1})
 const models={...(kind==='images'&&standard?{}:{text:pin(a)}),image_generation:pin(b)}
 const input={taskId:task,expectedVersion:1,credentialVersion:2,idempotencyKey:randomToken(),models,standard}
 let batch=await svc.create(input)
 const initial=batch.id
 for(let i=0;i<5;i++){
  const item=batch.items.find(m=>m.status==='pending')
  if(!item)break
  batch=await svc.execute(initial,item.id)
 }
 assert.equal(batch.status,'completed',JSON.stringify(db.prepare('SELECT capability,status,error_code FROM provider_runs').all())+JSON.stringify(batch.items).slice(0,250))
 assert.equal((await svc.create(input)).id,initial)
 assert.equal(imgs,1)
 assert.equal(texts,Number(kind==='full-note')+Number(!standard))
})

test('incompatible ratio rejects entire full-note before any text or image call',async t=>{
 const {env,db,add,who}=await setup(t)
 const a=await add('text','editor'),b=await add('images','square',{ratios:['1:1']})
 const id=crypto.randomUUID(),now=Date.now(),json=JSON.stringify({imageMode:'free',identityFeatures:['圆形','果皮','带梗'],imageRatio:'3:4',imageCount:1,imageCategory:'水果',requirements:'写一篇苹果笔记',sourceNote:'今天的水果分享，这个苹果很清脆。',assetIds:[]})
 db.prepare("INSERT INTO tasks(id,user_id,name,kind,data_json,created_at,updated_at) VALUES(?,?,?,'full-note',?,?,?)").run(id,'alice','offline',json,now,now)
 db.prepare('INSERT INTO note_drafts(id,user_id,data_json,created_at,updated_at) VALUES(?,?,?,?,?)').run(id,'alice',json,now,now)
 const calls=t.mock.method(globalThis,'fetch',async()=>{throw Error('unexpected network request')})
 const pin=(m:any)=>({modelId:m.body.modelId,credentialVersion:m.body.credentialVersion,mappingVersion:1})
 await assert.rejects(new ImageBatchService(env,'alice',who.sid,'full-note').create({taskId:id,expectedVersion:1,credentialVersion:2,idempotencyKey:randomToken(),models:{text:pin(a),image_generation:pin(b)},standard:true}),{code:'UNSUPPORTED_CAPABILITY'})
 assert.equal(calls.mock.callCount(),0)
 assert.equal(db.prepare('SELECT count(*) n FROM provider_runs').get()!.n,0)
})

for(const protocol of ['images','chat-image'])test(protocol+' delivers the original full-resolution reference bytes and receives a structured output',async t=>{
 const {env,add,run}=await setup(t)
 const source=PNG.sync.write(new PNG({width:1086,height:1448,fill:true}))
 const b=await add('images','my-image',{protocol,maxImages:1})
 const url='data:image/png;base64,'+source.toString('base64'),b64=picture.toString('base64')
 const send=t.mock.method(globalThis,'fetch',async(input:any,init:any)=>{
  assert.equal(new Headers(init.headers).get('x-api-key'),b.key)
  if(protocol==='images'){
   assert.equal(input,b.baseUrl+'/images/edits')
   assert.ok(init.body instanceof FormData)
   assert.equal(init.body.get('model'),'my-image')
   assert.deepEqual(Buffer.from(await (init.body.get('image') as File).arrayBuffer()),source)
   return Response.json({data:[{b64_json:b64}]})
  }
  assert.equal(input,b.baseUrl+'/chat/completions')
  const req=JSON.parse(init.body)
  assert.equal(req.messages.length,1)
  assert.equal(req.messages[0].content[1].image_url.url,url)
  return Response.json({choices:[{message:{images:[{image_url:{url:'data:image/png;base64,'+b64}}]}}]})
 })
 run('edit','alice','my-image','openai','image_edit','images',1)
 const client=generationClient('openai',env,'alice','edit',b.key,fetch,[b.key],async()=>{},15000,5000)
 const img=await client.image('my-image','检查保色',{bytes:source,contentType:'image/png'})
 assert.equal(img.data.data[0].b64_json,b64)
 assert.equal(send.mock.callCount(),1)
})

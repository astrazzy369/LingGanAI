import {vendorBases,vendorNames} from '../shared/model-billing'
import {handleVideos} from '../server/videos/http'
import {upgradeModels} from '../scripts/upgrade-models.mjs'
import {seedSkills} from '../scripts/community-skills.mjs'
import {recoverPhotoJob,sweepPhotoJobs} from '../server/jobs/photo-reconcile'
import {ImageBatchService} from '../server/image-batches/service'
import {ProviderRuns} from '../server/providers/runs'
import {claim,refund} from '../server/notes/hd-billing'
import {washPrice,publishAndCharge} from '../server/photo-wash/points'
import {test} from 'node:test'
import assert from 'node:assert/strict'
import {DatabaseSync} from 'node:sqlite'
import {readFileSync} from 'node:fs'
import {digest,randomToken} from '../server/auth/crypto'
import {sessionCookie} from '../server/auth/http'
import {handleProviders} from '../server/providers/http'
import {ProviderRepository} from '../server/providers/repository'
import {reserveDaily} from '../server/points/daily-safety'
import {handlePoints} from '../server/points/http'
import {book,checkPersonalModel} from '../server/points/model-billing'
import {galleryHttp} from '../server/commerce/gallery'
import {skillMarket} from '../server/commerce/skill-market'
import {modules} from '../shared/module-access'
import {catalog} from '../server/commerce/billing'
import {contentPlans} from '../server/business/content-plans'
import type {Env} from '../src/worker/env'

import {fixture} from './fixture.mts'

test('personal credentials and model selection work for users and admins without shared keys or credits',async t=>{
 const {db,env,account,run}=fixture()
 t.after(()=>db.close())
 const alice=await account('alice'),owner=await account('owner','admin')
 const secret=randomToken(),other=randomToken(),create={name:'my-key',key:secret,idempotencyKey:randomToken()}
 const endpoint='/openai/credentials'
 await assert.rejects(alice.call(endpoint,'POST',create,{'X-CSRF-Token':''}),{code:'CSRF_REJECTED'})
 await assert.rejects(alice.call(endpoint,'POST',create,{Origin:'https://invalid.invalid'}),{code:'ORIGIN_REJECTED'})
 const a=await alice.call(endpoint,'POST',create),id=a.credential.id
 assert.equal(a.credential.last4,secret.slice(-4))
 assert.ok(!JSON.stringify(a).includes(secret))
 assert.equal((await alice.call(endpoint,'POST',create)).credential.id,id)
 await assert.rejects(alice.call(endpoint,'POST',{...create,key:other}),{code:'IDEMPOTENCY_CONFLICT'})
 const b=await owner.call(endpoint,'POST',{...create,key:other})
 assert.notEqual(b.credential.id,id)
 assert.equal((await owner.call()).credentials.length,1)
 await assert.rejects(owner.call('?credentialId='+id),{code:'NOT_FOUND'})
 await assert.rejects(owner.call('/openai/credential','DELETE',{credentialId:id,expectedVersion:1}),{code:'NOT_FOUND'})
 await assert.rejects(alice.repo.credential(1000000001),{code:'NOT_FOUND'})
 const row=await alice.repo.credential()
 assert.notEqual(row.ciphertext,secret)
 assert.equal(await alice.repo.secret(row),secret)
 await assert.rejects(owner.repo.secret(row),{code:'NOT_FOUND'})
 assert.equal(await owner.repo.secret(await owner.repo.credential()),other)
 const models={text:'gpt-test',vision:'gpt-test',image_generation:'gpt-image-test',image_edit:'gpt-image-test'}
 let listings=0
 t.mock.method(globalThis,'fetch',async (input:any,init:any)=>{
  assert.equal(String(input),'https://api.openai.com/v1/models')
  assert.equal(new Headers(init.headers).get('authorization'),'Bearer '+secret)
  listings++
  return Response.json({data:[...new Set(Object.values(models))].map(id=>({id}))})
 })
 await alice.call('/openai/models/refresh','POST',{credentialId:id})
 assert.equal(listings,1)
 for(const [purpose,modelId] of Object.entries(models)){
  await alice.call('/openai/model-bindings','PUT',{purpose,models:[{modelId,credentialVersion:1}],expectedVersion:0})
  run('run-'+purpose,'alice',modelId,'openai',purpose,'images')
  await checkPersonalModel(env,'alice','run-'+purpose)
  await assert.rejects(checkPersonalModel(env,'owner','run-'+purpose),{code:'CALL_NO_LONGER_VALID'})
 }
 assert.equal((await owner.call()).mappings.length,0)
 const bindings=(await alice.call()).mappings
 assert.equal(bindings.length,4)
 assert.ok(bindings.every((m:any)=>m.credentialId===id&&m.usable&&m.hold===0&&m.listHold===0))
 const canvas=await catalog(env,{user:'alice',session:alice.sid,live:true})
 assert.equal(canvas.summary.charging,false)
 assert.equal(canvas.routes.get('image_edit')?.model,models.image_edit)
 assert.equal(canvas.routes.get('text')?.model,models.text)
 const plan=await contentPlans(alice.request('content-plans/quote'),env,'plan-quote')
 assert.equal((await plan.json()).data.image,1)
 db.prepare('INSERT INTO image_guard_state VALUES(?,?,1,1,?,0)').run('openai',models.image_edit,'paused')
 await assert.rejects(checkPersonalModel(env,'alice','run-image_edit'),{code:'IMAGE_MODEL_PAUSED'})
 await alice.call('/openai/credential','PUT',{expectedVersion:1,key:randomToken(),credentialId:id})
 assert.equal((await alice.call()).mappings.length,0)
 await assert.rejects(checkPersonalModel(env,'alice','run-text'),{code:'CALL_NO_LONGER_VALID'})
 await alice.call('/openai/credential','DELETE',{expectedVersion:2,credentialId:id})
 assert.equal((await alice.call()).credentials.length,0)
 assert.equal((await owner.call()).credentials.length,1)
})

test('daily API attempt limit is isolated, atomic and resets on Beijing calendar boundary',async t=>{
 const {db,env,account}=fixture()
 t.after(()=>db.close())
 const a=await account('one'),b=await account('two')
 const budget=(dailyLimit:number)=>a.call('/budget','PUT',{dailyLimit})
 assert.deepEqual(await a.call('/budget'),{dailyLimit:20,used:0,remaining:20})
 for(const limit of [-1,0.5,10001])await assert.rejects(budget(limit),{code:'INVALID_BUDGET'})
 await assert.rejects(a.call('/budget','PUT',{dailyLimit:9,userId:'two'}))
 await budget(2)
 const attempt=()=>reserveDaily(env,'one',{model_calls:1,output_tokens:20})
 const results=await Promise.allSettled([attempt(),attempt(),attempt(),attempt()])
 assert.equal(results.filter(r=>r.status==='fulfilled').length,2)
 assert.equal(db.prepare("SELECT sum(amount) n FROM daily_safety_usage WHERE metric='output_tokens'").get()?.n,40)
 assert.deepEqual(await a.call('/budget'),{dailyLimit:2,used:2,remaining:0})
 assert.deepEqual(await b.call('/budget'),{dailyLimit:20,used:0,remaining:20})
 await budget(0)
 await assert.rejects(attempt(),{code:'DAILY_SAFETY_LIMIT'})
 db.exec("UPDATE daily_safety_usage SET day='2000-12-31'")
 await assert.rejects(attempt(),{code:'DAILY_SAFETY_LIMIT'})
 await budget(1)
 await attempt()
 db.exec("UPDATE sessions SET revoked_at=1 WHERE user_id='one'")
 await assert.rejects(budget(2),{code:'AUTH_REQUIRED'})
})

test('verified supplier receipt is recorded once without points, including a delayed response',async t=>{
 const {db,env,account,run}=fixture()
 t.after(()=>db.close())
 await account('one')
 run('abc','one','test','openai','image_generation','images')
 db.exec("UPDATE provider_runs SET status='succeeded',charge_cny_micros=12345,billing_request='mock-receipt'")
 const receipt={id:'abc',user_id:'one',provider:'openai' as const,external:'mock-receipt',micros:12345}
 assert.equal(await book(env,{...receipt,micros:0}),false)
 assert.equal(await book(env,receipt),true)
 assert.equal(await book(env,receipt),false)
 assert.deepEqual({...db.prepare('SELECT micros,points,state FROM model_receipts').get()},{micros:12345,points:null,state:'record'})
 for(const table of ['point_ledger','model_holds'])assert.equal(db.prepare('SELECT count(*) n FROM '+table).get()?.n,0)
})

test('only account-scoped read-only creation diagnostics survive the credit route split',async t=>{
 const {db,env,account,run}=fixture()
 t.after(()=>db.close())
 const member=await account('member'),admin=await account('owner','admin')
 const check=(r:Request)=>handlePoints(r,env,'test')
 const policy=await check(member.request('points/costs'))
 assert.equal(policy?.status,200)
 assert.ok((await policy!.json()).data.every((rule:{amount:number})=>rule.amount===0))
 for(const path of ['points/costs','admin/points/model-tariff','points/redeem','points/store-order']){
  await assert.rejects(check(admin.request(path,'POST',{enabled:1})),{code:'NOT_FOUND'})
 }
 await assert.rejects(check(member.request('points/store')),{code:'NOT_FOUND'})
 await assert.rejects(check(member.request('admin/points/note-quality')),{code:'FORBIDDEN'})
 assert.equal((await check(admin.request('admin/points/note-quality')))?.status,200)
 run('private','member','test','openai','image_generation','images')
 db.exec("UPDATE provider_runs SET creation_kind='images' WHERE id='private'")
 for(const path of ['prompt-trace','trace-asset']){
  await assert.rejects(check(admin.request('admin/points/'+path+'?run=private')),{code:'TRACE_UNAVAILABLE'})
 }
})

test('gallery and shared skills grant permanent free, isolated access even with legacy prices',async t=>{
 const {db,env,account}=fixture()
 t.after(()=>db.close())
 const member=await account('creator'),other=await account('other'),admin=await account('owner','admin')
 const id='f'.repeat(32),cover='a'.repeat(64)+'.png'
 db.prepare("INSERT INTO gallery_files VALUES(?,1,'image')").run(cover)
 const node={k:'text',txt:'Example',t:'Text',content:'example',x:0,y:0,w:350,h:250,settings:{},mi:-1,original:-1}
 const item={id,title:'Sample',category:'Example',description:'Local',cover,price:120,status:'live',revision:0,rank:0,featured:0,
  doc:{media:[cover],nodes:[node],edges:[],notes:[]}}
 const send=async (r:Request)=>(await (await galleryHttp(r,env,'test')).json()).data
 await send(admin.request('admin/gallery','POST',{action:'save',item}))
 assert.equal(db.prepare('SELECT price FROM gallery_templates').get()?.price,0)
 db.exec('UPDATE gallery_templates SET price=99')
 const list=await send(member.request('gallery'))
 assert.equal(list[0].price,0)
 const grant=(price:number,revision=1)=>send(member.request('gallery','POST',{id,action:'unlock',price,revision}))
 await assert.rejects(grant(99),{status:409})
 await assert.rejects(grant(0,0),{status:409})
 await Promise.all([grant(0),grant(0)])
 db.exec('UPDATE gallery_templates SET revision=2')
 assert.equal((await send(member.request('gallery')))[0].unlocked,1)
 assert.equal((await send(other.request('gallery')))[0].unlocked,0)
 const board=await send(member.request('gallery','POST',{id,action:'copy',revision:2}))
 assert.ok(board.id)
 assert.equal(db.prepare('SELECT owner FROM commerce_boards').get()?.owner,'creator')
 const skill='a'.repeat(32)
 db.prepare("INSERT INTO commerce_playbooks(id,owner,kind,shared) VALUES(?,'owner','skill',1)").run(skill)
 db.prepare("UPDATE system_settings SET value_json=? WHERE key='membership_catalog'").run(JSON.stringify({models:{},gallery:{},skills:{[skill]:{price:88}}}))
 const service={get:async()=>({items:[{id:skill,kind:'skill',title:'Example',category:'test',nodes:[node]}]})}
 const hub=(body?:Record<string,unknown>)=>skillMarket(member.request('commerce/api/hub'),env,service as any,{id:'creator',role:'user'},modules,body) as Promise<any>
 const read=async()=>(await hub()).items.find((x:any)=>x.id===skill)
 const saved=await read()
 assert.equal(saved.price,0)
 assert.ok(saved.needsUnlock)
 await hub({id:skill,action:'unlock',price:0,revision:saved.revision})
 assert.equal((await read()).needsUnlock,false)
 for(const table of ['gallery_access','skill_access']){
  assert.deepEqual({...db.prepare('SELECT owner,price FROM '+table).get()},{owner:'creator',price:0})
  assert.equal(db.prepare('SELECT count(*) n FROM '+table).get()?.n,1)
 }
 assert.equal(db.prepare('SELECT count(*) n FROM point_ledger').get()?.n,0)
})

test('offline text probe uses the calling account key once, replay and a capped request never reach transport',async t=>{
 const {db,env,account}=fixture()
 t.after(()=>db.close())
 seedSkills(db)
 const who=await account('writer'),key=randomToken()
 const credential=await who.call('/openai/credentials','POST',{name:'local',key,idempotencyKey:randomToken()})
 const modelId='gpt-test'
 await who.call('/budget','PUT',{dailyLimit:1})
 let calls=0
 t.mock.method(globalThis,'fetch',async (input:any,init:any)=>{
  if(String(input)==='https://api.openai.com/v1/models')return Response.json({data:[{id:modelId}]})
  calls++
  assert.equal(String(input),'https://api.openai.com/v1/chat/completions')
  assert.equal(new Headers(init.headers).get('authorization'),'Bearer '+key)
  const content=JSON.stringify({title:'离线测试',body:'本次只验证本地调用，请勿外发。',tags:['离线']})
  return Response.json({choices:[{message:{content},finish_reason:'stop'}],usage:{prompt_tokens:50,completion_tokens:32,total_tokens:82}})
 })
 await who.call('/openai/models/refresh','POST',{credentialId:credential.credential.id})
 const service=new ProviderRuns(env,'writer',who.sid)
 const request={kind:'probe' as const,capability:'text' as const,modelId,credentialVersion:1,idempotencyKey:randomToken()}
 const first=await service.execute(request)
 assert.equal(first.status,'succeeded',first.errorCode??'status')
 assert.equal((await service.execute(request)).id,first.id)
 const denied=await service.execute({...request,idempotencyKey:randomToken()})
 assert.equal(denied.errorCode,'DAILY_SAFETY_LIMIT')
 assert.equal(calls,1)
 assert.deepEqual(await who.call('/budget'),{dailyLimit:1,used:1,remaining:0})
 assert.equal(db.prepare('SELECT count(*) n FROM point_ledger').get()?.n,0)
})

test('HD note claim retains deduplication and RedFox quota, wash publication stays local',async t=>{
 const {db,env,account}=fixture()
 t.after(()=>db.close())
 const user='notes',who=await account(user)
 const session={sessionId:who.sid,user:{id:user}} as any
 const id='0123456789abcdef01234567'
 const row=await claim(env,session,id,0)
 assert.equal(row.amount,0)
 assert.equal(row.state,'requesting')
 await assert.rejects(claim(env,session,id,0),{code:'HD_PENDING'})
 await refund(env,row,'INTERRUPTED')
 assert.equal(db.prepare("SELECT state FROM note_hd_receipts").get()?.state,'blocked')
 assert.equal(db.prepare("SELECT sum(amount) n FROM daily_safety_usage WHERE metric='redfox_calls'").get()?.n,1)
 assert.equal(await washPrice(env,user,0),0)
 const saved=await publishAndCharge(env,user,'test-wash',0,()=>env.DB.prepare("UPDATE users SET updated_at=2 WHERE id=? AND updated_at=1").bind(user))
 assert.equal(saved.meta.changes,1)
 assert.equal(db.prepare('SELECT count(*) n FROM point_ledger').get()?.n,0)
})

test('an offline or unconfigured runtime never attempts discovery, generation or budget reservation',async t=>{
 const {db,env,account,run}=fixture()
 t.after(()=>db.close())
 const who=await account('offline')
 await who.call('/openai/credentials','POST',{name:'offline',key:randomToken(),idempotencyKey:randomToken()})
 run('s1','offline','test','openai','text','copywriting')
 const guard=t.mock.method(globalThis,'fetch',()=>{throw Error('unexpected provider request')})
 for(const value of [undefined,'1','false']){
  Object.assign(env,{COMMUNITY_OFFLINE:value})
  await assert.rejects(who.call('/openai/models/refresh','POST',{}),{code:'COMMUNITY_OFFLINE'})
  await assert.rejects(checkPersonalModel(env,'offline','s1'),{code:'COMMUNITY_OFFLINE'})
 }
 assert.equal((await who.call()).credential.status,'pending')
 assert.equal((await who.call('/budget')).used,0)
 assert.equal(guard.mock.callCount(),0)
})

// Reproduce a crash across one batch. A missing response alone is never permission to resend.
for(const kind of ['images','full-note'] as const)test(kind+' recovery preserves success and only requeues definite pre-dispatch failure once',async t=>{
 const {db,env,account,run}=fixture()
 t.after(()=>db.close())
 const guard=t.mock.method(globalThis,'fetch',()=>{throw Error('unexpected provider request')})
 const user='recover',who=await account(user)
 const now=Date.now(),task='task',batch='batch'
 db.prepare('INSERT INTO tasks(id,user_id,name,kind,created_at,updated_at) VALUES(?,?,?,?,?,?)')
  .run(task,user,'offline',kind,now,now)
 db.prepare(`INSERT INTO image_batches(id,user_id,task_id,task_version,credential_version,request_hash,input_fingerprint,input_json,models_json,reserved_calls,created_at,updated_at,expires_at,task_kind)
  VALUES(?,?,?,1,1,'h','f','{"independent":1}','{}',6,?,?,?,?)`).run(batch,user,task,now,now,now+600000,kind)
 db.prepare(`INSERT INTO studio_jobs(id,user_id,session_id,kind,task_id,request_key,result_id,state,claim,lease_until,total,created_at,updated_at)
  VALUES('job',?,?,?,?,?,?,'running','lost-lease',0,6,?,?)`).run(user,who.sid,kind,task,kind+'-request',batch,now,now)
 for(const [index,id] of ['done','unknown','fenced','unsent','attempt','missing'].entries()){
  run(id,user,'gpt-image-test','openai','image_edit','images')
  const status=id==='done'?'succeeded':id==='unknown'?'unknown_provider_state':'submitted'
  db.prepare(`INSERT INTO image_batch_items(id,batch_id,user_id,ordinal,group_index,stage,status,request_key,claim_id,provider_run_id,started_at)
   VALUES(?,?,?,?,?,'image',?,?,?,?,1)`).run('item-'+id,batch,user,index+1,index,id==='done'?'succeeded':'running','request-'+id,id,id)
  db.prepare(`UPDATE provider_runs SET creation_batch_id=?,creation_item_id=?,creation_kind='images',status=?,result_json=?,output_count=?,deadline_at=1 WHERE id=?`)
   .run(batch,'item-'+id,status,id==='done'?'{"assetId":"preserved"}':null,Number(id==='done'),id)
  const event=(phase:string)=>db.prepare('INSERT INTO image_item_events(item_id,batch_id,at,phase,detail) VALUES(?,?,?,?,?)')
   .run('item-'+id,batch,now,phase,id)
  if(id!=='missing')event('发送前登记')
  if(id==='fenced')event('进入外部请求')
  if(id==='attempt')db.prepare(`INSERT INTO model_call_attempts(run_id,attempt,operation,reason,policy_version,started_at,outcome)
   VALUES(?,1,'image','initial',1,?,'dispatching')`).run(id,now)
 }
 const job=db.prepare("SELECT * FROM studio_jobs WHERE id='job'").get() as any
 if(kind==='images')assert.equal(await recoverPhotoJob(env,job,'interrupted'),true)
 else await sweepPhotoJobs(env,true)
 assert.equal(await recoverPhotoJob(env,job,'replayed'),false)
 await sweepPhotoJobs(env,true)
 const service=new ImageBatchService(env,user,who.sid,kind)
 for(let pass=0;pass<2;pass++){
  const state=await service.get(batch)
  assert.deepEqual(state.summary,{total:6,succeeded:1,failed:0,unknown:4,pending:1,running:0})
  assert.equal(state.items[0].run?.result?.assetId,'preserved')
  const pending=state.items.find(i=>i.status==='pending')!
  assert.equal(pending.id,'item-unsent')
  assert.equal(pending.retryCount,1)
  assert.equal(pending.run,null)
  assert.equal(pending.attempts[0].errorCode,'MODEL_NOT_SENT')
  for(const item of state.items.filter(i=>i.status==='unknown_provider_state')){
   assert.equal(item.retryCount,0)
   assert.equal(item.run?.id,item.id.slice(5))
  }
 }
 assert.equal(db.prepare("SELECT count(*) n FROM image_item_events WHERE phase='恢复未发送步骤'").get()?.n,1)
 assert.equal(db.prepare('SELECT count(*) n FROM provider_runs').get()?.n,6)
 assert.equal(db.prepare('SELECT count(*) n FROM model_call_attempts').get()?.n,1)
 assert.equal(db.prepare('SELECT count(*) n FROM point_ledger').get()?.n,0)
 assert.equal((await who.call('/budget')).used,0)
 assert.equal(guard.mock.callCount(),0)
})

test('unregistered routes cannot store secrets, bind video or submit unconfigured tasks',async t=>{
 const {db,env,account}=fixture()
 t.after(()=>db.close())
 const a=await account('operator'),guard=t.mock.method(globalThis,'fetch',async()=>{throw Error('external request')})
 assert.deepEqual(vendorNames,{openai:'OpenAI 官方'})
 assert.deepEqual(vendorBases,{openai:'https://api.openai.com/v1'})
 const create={name:'fixture',key:randomToken(),idempotencyKey:randomToken()}
 await assert.rejects(a.call('/unknown/credentials','POST',create),{code:'NOT_FOUND'})
 await assert.rejects(a.repo.createKey(create.name,create.key,create.idempotencyKey,'unknown' as never),{code:'INVALID_PROVIDER'})
 assert.equal((await a.call()).credentials.length,0)
 const model={modelId:'test-video',credentialVersion:1}
 for(const data of [{group:'video',models:[model],expectedVersions:{video:0}},{purpose:'video',models:[model],expectedVersion:0}]){
  await assert.rejects(a.call('/openai/model-bindings','PUT',data),{code:'UNSUPPORTED_CAPABILITY'})
 }
 await assert.rejects(a.call('/openai/model-mapping','PUT',{purpose:'video',...model,expectedVersion:0}),{code:'UNSUPPORTED_CAPABILITY'})
 for(const route of ['video-jobs','video-jobs/probes','video-jobs/estimate']){
  await assert.rejects(handleVideos(a.request(route,'POST',{}),env,'check'),(e:any)=>[400,403,409].includes(e.status)&&!!e.code)
 }
 for(const table of ['provider_credentials','provider_runs','video_jobs','point_ledger'])assert.equal(db.prepare('SELECT count(*) n FROM '+table).get()?.n,0)
 assert.equal(guard.mock.callCount(),0)
})

test('storage upgrade withdraws stale routes, preserves the official key and never reuses a revision',async t=>{
 const {db,account}=fixture()
 t.after(()=>db.close())
 const a=await account('kept')
 const key=randomToken()
 const make=(name:string,secret:string)=>a.call('/openai/credentials','POST',{name,key:secret,idempotencyKey:randomToken()})
 await make('old',randomToken())
 await make('current',key)
 await make('unavailable',randomToken())
 seedSkills(db)
 db.exec(`INSERT INTO community_installation VALUES(1,0);
  PRAGMA ignore_check_constraints=ON;
  UPDATE provider_credentials SET provider='retired-test' WHERE version IN (1,3);
  INSERT INTO provider_models(id,user_id,provider,model_id,display_name,credential_version,source,created_at,updated_at)
   SELECT id,user_id,provider,'model-'||version,'Test',version,'api',1,1 FROM provider_credentials;
  INSERT INTO provider_model_mappings(user_id,purpose,model_id,credential_version,created_at,updated_at)
   SELECT user_id,'text',model_id,credential_version,1,1 FROM provider_models;
  PRAGMA ignore_check_constraints=OFF;`)
 upgradeModels(db)
 upgradeModels(db)
 const repo=a.repo
 const retained=await repo.credential()
 assert.equal(retained.version,2)
 assert.equal(await repo.secret(retained),key)
 await assert.rejects(repo.credential(3),{code:'CREDENTIAL_CHANGED'})
 assert.equal(db.prepare("SELECT COUNT(*) n FROM provider_credentials WHERE provider!='openai' AND ciphertext IS NOT NULL").get()?.n,0)
 for(const table of ['generation_keys','generation_models','generation_mappings'])assert.equal(db.prepare('SELECT count(*) n FROM '+table).get()?.n,1)
 assert.equal((await make('new',randomToken())).credential.version,4)
 assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(),[])
})

import assert from 'node:assert/strict'
import {randomBytes,randomUUID} from 'node:crypto'
import {readFile} from 'node:fs/promises'
import {dirname} from 'node:path'
import {mkdir,realpath,rm} from 'node:fs/promises'
import {local} from './initialize.mjs'
import {snapshot} from './storage.mjs'
import {serve} from './start.mjs'
import {hashPassword} from '../server/auth/password.ts'
import {convertBoard} from '../server/commerce/gallery-board.mjs'
import {unseal} from '../shared/gallery-preview.ts'
import sharp from 'sharp'
const name='.data-verify-'+randomBytes(8).toString('hex'),port=19254
const admin={email:'admin@example.test',password:randomBytes(14).toString('hex').slice(0,19),admin:true}
const member={email:'artist@example.test',password:randomBytes(9).toString('hex')}
const verify=local(name),backup=local('.local/'+name+'-backup'),copy=local('.local/'+name+'-copy')
await mkdir(verify,{mode:0o700})
let app=await serve({name,port})
const origin=app.origin
const run=(path,body,auth={})=>fetch(origin+path,{method:body?'POST':'GET',headers:{Origin:origin,'Content-Type':'application/json',...auth},body:body?JSON.stringify(body):undefined,redirect:'manual'})
async function api(path,body,auth){
 const r=await run('/api/v1/'+path,body,auth)
 const j=await r.json()
 if(!r.ok)throw Error(path+' failed '+r.status+' '+JSON.stringify(j.error||j.message||j.code))
 return j.ok?j.data:j
}
async function login(user){
 const r=await run('/api/v1/auth/login',user)
 const j=await r.json()
 if(!r.ok)throw Error('login '+r.status+' '+JSON.stringify(j.error))
 assert.equal(j.data.user.modules.length,36)
 return {Cookie:r.headers.get('set-cookie').split(';')[0],'X-CSRF-Token':j.data.csrfToken}
}
const sql=(query,...args)=>app.db.prepare(query).bind(...args)
const count=t=>app.db.prepare('SELECT count(*) n FROM '+t).first('n')
try{
 assert.equal((await run('/')).status,200)
 const archive=await run('/community-source.zip')
 assert.equal(archive.status,200)
 assert.ok(Buffer.from(await archive.arrayBuffer()).equals(await readFile(local('dist/community-source.zip'))))
 assert.equal((await run('/api/v1/admin/membership',null,{})).ok,false)
 assert.equal((await run('/.data/instance.json')).status,404)
 assert.equal((await run('/_executor/scan',{})).status,404)
 assert.deepEqual(await (await run('/api/community/state')).json(),{initialized:false,offline:true})
 const body={...admin,token:app.setup}
 assert.equal((await run('/api/community/setup',{...body,token:'wrong'})).status,403)
 assert.equal((await run('/api/community/setup',body,{Origin:'https://wrong.invalid'})).status,403)
 assert.equal((await run('/api/community/setup',body)).status,200)
 assert.equal((await run('/api/community/setup',body)).status,409)
 const a=await login(admin)
 await sql("INSERT INTO users(id,email,password_hash,email_verified_at,created_at,updated_at,member_plan) VALUES(?,?,?,?,?,?,'basic')",randomUUID(),member.email,await hashPassword(member.password),Date.now(),Date.now(),Date.now()).run()
 const u=await login(member)
 console.log('OK 初始化、口令防重、来源限制、管理与普通账号登录、36 个模块')
 assert.equal((await run('/api/v1/admin/gallery',null,u)).status,403)
 assert.equal((await run('/api/v1/admin/image-lab',null,a)).status,404)
 assert.equal((await run('/api/v1/providers',null,{})).status,401)
 for(const auth of [a,u]){
  const key=randomBytes(32).toString('hex')
  const v=await api('providers/openai/credentials',{name:'local-test',key,idempotencyKey:randomUUID()},auth)
  assert.equal(v.credential.last4,key.slice(-4))
  const list=await api('providers',null,auth)
  assert.equal(list.credentials.length,1)
  assert.ok(!JSON.stringify(list).includes(key))
  assert.notEqual(await sql('SELECT ciphertext FROM provider_credentials WHERE id=?',v.credential.id).first('ciphertext'),key)
 }
 assert.equal(await count('provider_credentials'),2)
 console.log('OK 两账号各用各的模拟密钥，无共享绑定')
 const items=await api('gallery',null,u)
 assert.equal(items.length,12)
 assert.deepEqual(items.slice(0,5).map(t=>t.category),['珠宝饰品','服装穿搭','珠宝饰品','服装穿搭','服装穿搭'])
 assert.equal(new Set(items.map(t=>t.cover)).size,12)
 let board
 for(const item of items){
  assert.equal(item.price,0)
  for(let repeat=0;repeat<2;repeat++){
   const unlocked=await api('gallery',{id:item.id,price:0,revision:item.revision,action:'unlock'},u)
   assert.equal(unlocked.charged,0)
  }
  const detail=await api('gallery?id='+item.id,null,u)
  assert.deepEqual(detail.issues,[])
  assert.equal(convertBoard(detail).blocked.length,0)
  const img=await run('/api/v1/gallery?file='+item.cover+'&rendition=thumb',null,u)
  assert.equal(img.status,200)
  const ticket=await img.json()
  const enc=await run('/assets/gallery-v1/'+ticket.id+'.bin')
  assert.equal(enc.status,200)
  const meta=await sharp(await unseal(ticket,await enc.arrayBuffer())).metadata()
  assert.equal(meta.width,320)
  const copy=await api('gallery',{action:'copy',id:item.id,revision:item.revision},u)
  assert.ok(copy.id)
  assert.match(item.cover,/^[a-f0-9]{64}\.webp$/)
  const source=await sql("SELECT json_extract(doc,'$.nodes[0].file') f FROM commerce_boards WHERE id=?",copy.id).first('f')
  const input=await run('/api/v1/commerce/file/'+source,null,u)
  assert.equal(input.status,200)
  const info=await sharp(await input.arrayBuffer()).metadata()
  assert.equal(info.format,'png')
  assert.ok(info.width>=1000&&info.height>info.width)
  board??=copy.id
 }
 const revision=await sql("SELECT json_extract(doc,'$.revision') r FROM commerce_boards WHERE id=?",board).first('r')
 const added=await api('gallery',{action:'append',target:board,boardRevision:revision,id:items[2].id,revision:items[2].revision},u)
 assert.ok(added.added.length>0)
 assert.equal(await count('gallery_access'),12)
 assert.equal(await count('gallery_copies'),13)
 assert.equal(await count('inspiration_templates'),4)
 console.log('OK 12 份画廊模板逐个解锁、预览解密、新建、追加，4 份灵感模板')
 assert.equal((await run('/app/commerce/editor',null,u)).status,200)
 const skills=await api('commerce/api/hub',null,u)
 assert.equal(skills.items.filter(i=>i.kind==='skill'&&i.builtin).length,6)
 for(const s of skills.items.filter(i=>i.builtin)){
  await api('commerce/api/hub',{action:'unlock',id:s.id,price:0,revision:s.revision},u)
  const sample=await api('commerce/api/hub',{action:'use',id:s.id},u)
  assert.ok(sample.nodes[0].text)
 }
 for(const [t,n] of Object.entries({prompt_templates:43,skill_versions:45,canvas_skill_versions:14}))assert.equal(await count(t),n)
 await app.tick('recover')
 await app.tick('maintain')
 assert.equal(app.blocked(),0)
 console.log('OK 画布服务、六张基础技能卡、创作与画布 Skill 双库和恢复巡检')
 await app.close()
 const files=await snapshot(verify,backup)
 assert.equal(await snapshot(backup,copy,true),files)
 console.log('OK 独立备份、恢复副本和逐文件校验')
 app=await serve({name,port})
 assert.equal(app.setup,'')
 assert.equal((await run('/api/community/setup',body)).status,409)
 const again=await login(member)
 assert.equal((await api('providers',null,again)).credentials.length,1)
 assert.equal((await api('gallery',null,again)).filter(t=>t.unlocked).length,12)
 assert.equal(await count('skill_access'),6)
 assert.equal(await count('commerce_boards'),12)
 assert.equal(await count('provider_runs'),0)
 assert.equal(await count('point_ledger'),0)
 assert.equal(app.blocked(),0)
 console.log('OK 重启无覆盖，零供应商任务、零积分流水、无外部请求')
}finally{
 await app.close()
 const root=await realpath(local('.'))
 for(const path of [verify,backup,copy]){
  const actual=await realpath(path).catch(()=>null)
  if(actual===path&&[root,local('.local')].includes(dirname(path))&&/^[.]data-verify-[a-f0-9]{16}(-backup|-copy)?$/.test(path.split(/[\\/]/).at(-1)))
   await rm(actual,{recursive:true})
 }
}

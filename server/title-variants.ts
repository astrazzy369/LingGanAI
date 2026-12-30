import type {Env} from '../src/worker/env'
import {directions,titleKey,validVariant} from '../shared/title-variants'
import {createAuth,requireSession,validateOrigin,assertCurrentSession} from './auth/http'
import {validSessionSql} from './auth/repository'
import {AuthError} from './auth/errors'
import {digest} from './auth/crypto'
import {BusinessRepository} from './business/repository'
import {keys,string,version} from './business/schema'
import {readJson} from './http/body'
import {json} from './http/response'
import {creationContext} from './notes/creation-context'
import {ProviderRuns} from './providers/runs'
import {selectedTitle} from './hot-titles'

const invalid=(msg='请核对标题裂变参数')=>new AuthError(400,'INVALID_VARIANT',msg)
const missing=()=>new AuthError(404,'NOT_FOUND','未找到标题记录')
const conflict=()=>new AuthError(409,'VARIANT_CONFLICT','标题或草稿已变动，请刷新后再操作')
const feature='title-variants'
const columns=`SELECT p.id,p.creation_task_id AS taskId,p.status,p.created_at AS createdAt,
 p.creation_input_json AS input,COALESCE(e.version,1) AS version,
 COALESCE(e.titles_json,json_extract(p.result_json,'$.titles'),'[]') AS titles
 FROM provider_runs p LEFT JOIN title_variant_edits e ON p.id=e.run_id AND p.user_id=e.user_id
 WHERE p.user_id=? AND p.feature='title-variants' AND p.creation_task_id IS NOT NULL`
interface Batch {id:string;taskId:string;status:string;createdAt:number;input:string;version:number;titles:string}
function present(row:Batch){
 const input=JSON.parse(row.input)
 return {id:row.id,taskId:row.taskId,status:row.status,createdAt:row.createdAt,version:row.version,
  reference:input.reference,sourceId:input.sourceId,direction:input.direction,keywords:input.keywords,
  categoryId:input.categoryId,baseId:input.baseId,titles:JSON.parse(row.titles) as string[]}
}
function key(raw:unknown){
 const value=string(raw,100,true)
 if(!/^[A-Za-z0-9_-]{16,100}$/.test(value))throw invalid()
 return 'variants_'+value
}
export async function titleVariants(request:Request,env:Env,requestId:string){
 const url=new URL(request.url),path=/^\/api\/v1\/hot-titles\/variants(?:\/(favorites|requests|[a-f0-9-]{36}))?(?:\/([\w-]+))?$/.exec(url.pathname)
 if(!path)return null
 const [,action,id]=path,method=request.method,auth=createAuth(request,env)
 const session=await requireSession(request,auth),user=session.user.id,db=env.DB
 const respond=async(data:unknown)=>{await assertCurrentSession(auth,session);return json(requestId,200,data)}
 const guard=()=>[session.sessionId,user,Date.now()] as const
 const {runs,batch,prior}=variantContext(env,user,session.sessionId)
 if(method==='GET'){
  if(action==='requests'&&id){
   const found=await prior(key(id))
   if(!found)throw missing()
   await runs.get(found.id)
   return respond(await batch(found.id))
  }
  if(id)throw missing()
  const offset=Number(url.searchParams.get('offset')??0)
  if(!Number.isSafeInteger(offset)||offset<0||offset>100000)throw invalid()
  if(action==='favorites'){
   const from=`FROM title_variant_favorites f JOIN inspiration_categories c ON c.id=f.category_id
    WHERE f.user_id=? AND c.enabled=1 AND instr(lower(f.title),lower(?))>0 AND (?='' OR f.category_id=?)`
   const args=[user,(url.searchParams.get('q')??'').slice(0,240),url.searchParams.get('category')??'',url.searchParams.get('category')??'']
   const [rows,count]=await db.batch([
    db.prepare(`SELECT f.id,f.title,f.category_id AS categoryId,c.name AS category,1 AS favorite,1 AS privateTitle ${from} ORDER BY f.created_at DESC,f.id LIMIT 24 OFFSET ?`).bind(...args,offset),
    db.prepare('SELECT COUNT(*) AS total '+from).bind(...args)
   ])
   return respond({items:rows.results,total:(count.results[0] as {total:number}).total,size:24})
  }
  if(action)return respond(await batch(action))
  const taskId=string(url.searchParams.get('taskId'),100,true)
  const rows=await db.prepare(columns+" AND p.creation_task_id=? AND p.status='succeeded' ORDER BY p.created_at DESC,p.id DESC LIMIT 21 OFFSET ?").bind(user,taskId,offset).all<Batch>()
  const items=rows.results.slice(0,20).map(present)
  const liked=await db.prepare('SELECT title FROM title_variant_favorites WHERE user_id=? AND title IN (SELECT value FROM json_each(?))')
    .bind(user,JSON.stringify(items.flatMap(i=>i.titles))).all<{title:string}>()
  return respond({items,liked:liked.results.map(r=>r.title),more:rows.results.length>20})
 }
 validateOrigin(request,env)
 if(action==='favorites'&&id&&method==='DELETE'){
  await db.prepare('DELETE FROM title_variant_favorites WHERE user_id=? AND id=? AND '+validSessionSql()).bind(user,id,...guard()).run()
  return respond({removed:true})
 }
 const body=await readJson(request)
 if(action&&!id&&(method==='PATCH'||method==='PUT')){
  keys(body,['index','version',method==='PATCH'?'title':'favorite'])
  const item=await batch(action),index=Number(body.index)
  if(item.status!=='succeeded'||!Number.isInteger(body.index)||!item.titles[index])throw invalid()
  if(version(body.version)!==item.version)throw conflict()
  if(method==='PATCH'){
   const title=string(body.title,120,true)
   if(!validVariant(title)||item.titles.some((t,i)=>i!==index&&titleKey(title)===titleKey(t)))throw invalid('标题需为 1～20 个可见字符，且不能与同批标题重复')
   item.titles[index]=title
   const result=await db.prepare(`INSERT INTO title_variant_edits(run_id,user_id,titles_json,version)
    SELECT ?,?,?,2 WHERE ${validSessionSql()} AND EXISTS(SELECT 1 FROM provider_runs WHERE user_id=? AND id=?)
    ON CONFLICT(run_id) DO UPDATE SET titles_json=excluded.titles_json,version=version+1 WHERE user_id=? AND version=?`)
    .bind(action,user,JSON.stringify(item.titles),...guard(),user,action,user,item.version).run()
   if(!result.meta.changes)throw conflict()
   return respond(await batch(action))
  }
  if(typeof body.favorite!=='boolean')throw invalid()
  const text=item.titles[index]!
  if(body.favorite)await db.prepare(`INSERT INTO title_variant_favorites(id,user_id,title,category_id,created_at)
   SELECT ?,?,?,?,? WHERE ${validSessionSql()} ON CONFLICT(user_id,title) DO NOTHING`)
   .bind(crypto.randomUUID(),user,text,item.categoryId,Date.now(),...guard()).run()
  else await db.prepare('DELETE FROM title_variant_favorites WHERE user_id=? AND title=? AND '+validSessionSql()).bind(user,text,...guard()).run()
  return respond({favorite:body.favorite})
 }
 if(action||id||method!=='POST')throw missing()
 return respond(await generateVariants(auth,user,session.sessionId,body))
}
function variantContext(env:Env,user:string,sessionId:string){
 const db=env.DB
 const runs=new ProviderRuns(env,user,sessionId)
 const batch=async(run:string)=>{
  const row=await db.prepare(columns+' AND p.id=?').bind(user,run).first<Batch>()
  if(!row)throw missing()
  return present(row)
 }
 const prior=async(token:string)=>db.prepare("SELECT id,creation_input_json AS input FROM provider_runs WHERE user_id=? AND feature=? AND idempotency_key=? AND creation_task_id IS NOT NULL")
  .bind(user,feature,await digest(env.SESSION_PEPPER,'provider-idempotency',token)).first<{id:string;input:string}>()
 return {runs,batch,prior}
}
export async function generateVariants(auth:import('./auth/service').AuthService,user:string,sessionId:string,body:Record<string,unknown>){
 const env=auth.env,db=env.DB,{runs,batch,prior}=variantContext(env,user,sessionId)
 keys(body,['taskId','expectedVersion','modelId','mappingVersion','credentialVersion','idempotencyKey','baseId','baseVersion','index'])
 const token=key(body.idempotencyKey),taskId=string(body.taskId,100,true)
 const modelId=string(body.modelId,200,true),mappingVersion=version(body.mappingVersion),credentialVersion=version(body.credentialVersion)
 const expected=version(body.expectedVersion)
 const signature=JSON.stringify([taskId,expected,modelId,mappingVersion,credentialVersion,body.baseId,body.baseVersion,body.index])
 const found=await prior(token)
 if(found){
  if(JSON.parse(found.input).signature!==signature)throw conflict()
  return batch(found.id)
 }
 const task=await new BusinessRepository(db,user).get('tasks',taskId)
 if(task.kind!=='topics'||task.deletedAt||task.version!==expected)throw conflict()
 const d=task.data,source=await selectedTitle(env,d.hotTitleId,d.hotTitle,user)
 const direction=String(d.variantDirection??'智能推荐'),count=String(d.variantCount??'5')
 if(!directions.includes(direction)||!['3','5','10'].includes(count))throw invalid('请选择裂变方向和生成数量')
 const {productFacts}=await creationContext(env,user,{productId:d.productId,productSku:d.productSku})
 const base=body.baseId?await batch(string(body.baseId,100,true)):null
 const retry=body.index!==undefined
 if(base&&(base.taskId!==taskId||base.version!==version(body.baseVersion)||base.sourceId!==d.hotTitleId||base.reference!==source.title||base.status!=='succeeded'))throw conflict()
 if(retry&&(!base||!Number.isInteger(body.index)||!base.titles[Number(body.index)]))throw invalid()
 const variables={reference:source.title,category:source.category,productFacts,direction,quantity:retry?'1':count,previous:base?.titles.join('\n')??'',
  instruction:retry?'单条重做，替换第'+(Number(body.index)+1)+'条，只输出一条新标题。':'一次输出整批不同的标题。'}
 await auth.throttle('provider-calls',user,30,3600000)
 const run=await runs.execute({kind:'text',capability:'text',feature,variables,credentialVersion,modelId,idempotencyKey:token,
  creation:{kind:'copywriting',taskKind:'topics',taskId,taskVersion:expected,mappingVersion,input:{...variables,signature,sourceId:String(d.hotTitleId),categoryId:source.categoryId,baseId:base?.id??'',...(retry?{replaceAt:String(body.index)}:{})}}})
 return batch(run.id)
}

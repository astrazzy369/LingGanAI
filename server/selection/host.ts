import {redfoxSlot} from '../providers/concurrency'
import {waitMs} from '../providers/runtime'
import type {Env} from '../../src/worker/env'
import {createAuth,requireSession,validateOrigin} from '../auth/http'
import {validSessionSql} from '../auth/repository'
import {AuthError} from '../auth/errors'
import {readJson} from '../http/body'
import {json} from '../http/response'
import {BusinessRepository} from '../business/repository'
import {createSelectionModule} from '../../src/worker/integration/xhs-selection'
import {isSelectionRequest} from '../../src/worker/routes/xhs-selection'
import {HttpRedFoxClient} from '../integrations/redfox/http-client'
import {RedFoxError} from '../integrations/redfox/errors'
import {readHotspots} from '../services/xhs-selection/hotspot-snapshot'
import {redfoxRuntime} from './settings'
import {queryHotspotWorks} from '../services/xhs-selection/hotspot-work-receipt'
import {productCategoryPath} from '../../src/shared/shot-settings'
import {hotspotSubjects} from '../../shared/xhs-hotspots'

export const selectionQueueNames={ranking:'linggan-selection-ranking-local',comments:'linggan-selection-comments-local'}
export function selectionModule(resolveSession:Parameters<typeof createSelectionModule>[0]['resolveSession']=async()=>null,env?:Env){
 return createSelectionModule({resolveSession,queueNames:{ranking:env?.XHS_RANKING_QUEUE_NAME??selectionQueueNames.ranking,comments:env?.XHS_COMMENTS_QUEUE_NAME??selectionQueueNames.comments}})
}
import {reserveDaily} from '../points/daily-safety'
import {chargeSelection} from '../points/costs'
export async function handleSelectionHost(request:Request,env:Env,requestId:string):Promise<Response|null>{
 if(!isSelectionRequest(request))return null
 const auth=createAuth(request,env)
 const session=await requireSession(request,auth,new URL(request.url).pathname.startsWith('/api/v1/admin/'))
 if(!['GET','HEAD'].includes(request.method))validateOrigin(request,env)
 return chargeSelection(env,session,request,()=>selectionResponse(request,env,requestId))
}
async function selectionResponse(request:Request,env:Env,requestId:string):Promise<Response|null>{
 if(!isSelectionRequest(request))return null
 const admin=new URL(request.url).pathname.startsWith('/api/v1/admin/xhs-selection')
 const auth=createAuth(request,env)
 const session=await requireSession(request,auth,admin)
 if(!['GET','HEAD'].includes(request.method))validateOrigin(request,env)
 const path=new URL(request.url).pathname
 const works=path==='/api/v1/xhs-selection/hotspots/works'
 if(works||path==='/api/v1/xhs-selection/hotspots'){
  if(request.method!=='POST')throw new AuthError(405,'METHOD_NOT_ALLOWED','请从热点页面发起查询')
  const {hotId,keyword='',subject='',snapshot,sort=works?'likeNum':'updateTime',page=1}=await readJson(request,2048)
  if(typeof page!=='number'||!Number.isSafeInteger(page)||page<1)throw new AuthError(400,'INVALID_INPUT','请检查查询页码')
  const supplier=async()=>{
   const {env:runtime}=await redfoxRuntime(env)
   if(!runtime.REDFOX_API_KEY?.trim())throw new AuthError(503,'REDFOX_KEY_MISSING','服务端尚未配置 RedFox Key')
   await auth.throttle('radar-hotspots',session.user.id,12,60000)
   return new HttpRedFoxClient({slot:ms=>redfoxSlot(env,'radar',ms,session.user.id),timeoutMs:await waitMs(env,'radar'),apiKey:runtime.REDFOX_API_KEY,beforeRequest:()=>reserveDaily(env,session.user.id,{redfox_calls:1})})
  }
  try{
   if(works){
    if(typeof hotId!=='string'||!/^[a-zA-Z0-9_-]{1,128}$/.test(hotId)||(sort!=='likeNum'&&sort!=='publishTime'))throw new AuthError(400,'INVALID_INPUT','请检查热点和作品排序方式')
    const query={hotId,sort,page} as const
    return json(requestId,200,await queryHotspotWorks(env.DB,query,async()=>(await supplier()).getHotspotWorks(query)))
   }
   if(typeof keyword!=='string'||keyword.length>100||(sort!=='hotView'&&sort!=='updateTime'))throw new AuthError(400,'INVALID_INPUT','请检查关键词和排序方式')
   if(typeof subject!=='string'||subject!==''&&!hotspotSubjects.includes(subject)||page>Math.floor(Number.MAX_SAFE_INTEGER/20))throw new AuthError(400,'INVALID_INPUT','请检查热点分类和页码')
   if(snapshot!==undefined&&(typeof snapshot!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(snapshot)))throw new AuthError(400,'INVALID_INPUT','热点数据日期无效')
   return json(requestId,200,await readHotspots(env.DB,{keyword,sort,page,subject,snapshot}))
  }catch(error){
   if(error instanceof RedFoxError)return json(requestId,502,null,error.code,error.message)
   throw error
  }
 }
 const imported=/^\/api\/v1\/xhs-selection\/candidates\/([^/]+)\/import-product$/.exec(new URL(request.url).pathname)
 if(imported){
  if(request.method!=='POST')throw new AuthError(405,'METHOD_NOT_ALLOWED','不支持此请求方式')
  const input=await readJson(request,1024);if(Object.keys(input).length)throw new AuthError(400,'INVALID_INPUT','导入无需附加字段')
  const candidate=await env.DB.prepare('SELECT * FROM xhs_product_candidates WHERE id=? AND user_id=?').bind(imported[1],session.user.id).first<Record<string,any>>()
  if(!candidate)throw new AuthError(404,'NOT_FOUND','候选商品不存在或不可访问')
  const productId='radar-'+candidate.id,now=Date.now()
  const data={category:productCategoryPath(candidate.category,candidate.product_name),sellingPoints:candidate.note?'选品研究记录（待核实）：'+candidate.note:'',material:'',spec:candidate.price_range?'研究价格区间（待核实）：'+candidate.price_range:'',scenes:'',assetIds:[]}
  await env.DB.batch([
   env.DB.prepare(`INSERT INTO products(id,user_id,name,kind,data_json,version,created_at,updated_at) SELECT ?,?,?,'product',?,1,?,? WHERE EXISTS(SELECT 1 FROM xhs_product_candidates WHERE id=? AND user_id=?) AND ${validSessionSql()} ON CONFLICT(id) DO NOTHING`).bind(productId,session.user.id,candidate.product_name,JSON.stringify(data),now,now,candidate.id,session.user.id,session.sessionId,session.user.id,now),
   env.DB.prepare(`INSERT INTO xhs_product_imports(candidate_id,user_id,product_id,created_at) SELECT ?,?,?,? WHERE EXISTS(SELECT 1 FROM products WHERE id=? AND user_id=?) AND EXISTS(SELECT 1 FROM xhs_product_candidates WHERE id=? AND user_id=?) AND ${validSessionSql()} ON CONFLICT(candidate_id) DO NOTHING`).bind(candidate.id,session.user.id,productId,now,productId,session.user.id,candidate.id,session.user.id,session.sessionId,session.user.id,now)
  ])
  const mapping=await env.DB.prepare('SELECT product_id FROM xhs_product_imports WHERE candidate_id=? AND user_id=?').bind(candidate.id,session.user.id).first<{product_id:string}>()
  if(!mapping)throw new AuthError(409,'IMPORT_CONFLICT','资料未导入，请刷新后重试')
  const product=await new BusinessRepository(env.DB,session.user.id,session.sessionId).get('products',mapping.product_id)
  if(product.deletedAt)throw new AuthError(409,'PRODUCT_DELETED','已导入的产品档案在回收站，请先恢复；不会覆盖或重复创建')
  return json(requestId,200,product)
 }
 // The host also permits its configured Vite development origin. The module's
 // standalone same-origin guard receives a canonical Origin only after host CSRF/origin validation.
 let moduleRequest=request
 if(!['GET','HEAD'].includes(request.method)&&request.headers.get('Origin')!==new URL(request.url).origin){const headers=new Headers(request.headers);headers.set('Origin',new URL(request.url).origin);moduleRequest=new Request(request,{headers})}
 // No dev identity or tooling token is accepted as a Studio session.
 // Stored reports must remain readable when the collector has no credentials.
 const report=request.method==='GET' && /^\/api\/v1\/xhs-selection\/(summary|rankings|trends|saved-notes|candidates|comment-notes)$/.test(path)
 const runtime=report?env:(await redfoxRuntime(env)).env
 return selectionModule(async()=>({userId:session.user.id,role:session.user.role}),env).fetch(moduleRequest,{...runtime,XHS_DATA_MODE:'live',DEV_AUTH_ENABLED:'false'},requestId)
}

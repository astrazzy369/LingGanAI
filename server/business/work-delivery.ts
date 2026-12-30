import {qualityIssues,fonts,blankPublication,blankShot,chinaDay,type Shot,type Publication,type Lettering,type DeliveryDraft,type DeliveryReport} from '../../shared/work-delivery'
import type {Env} from '../../src/worker/env'
import {accessFor,createAuth,requireSession,validateOrigin} from '../auth/http'
import {validSessionSql} from '../auth/repository'
import {AuthError} from '../auth/errors'
import {scope} from '../admin/analytics-queries'
import {json} from '../http/response'
import {readJson} from '../http/body'
import {keys,string,version} from './schema'

const invalid=(message='请核对选片、图层及发布资料')=>new AuthError(400,'INVALID_DELIVERY',message)
const conflict=()=>new AuthError(409,'VERSION_CONFLICT','作品或定稿已在其他页面修改，请保留当前内容并重新打开。')
function dict(v:unknown,names:string[]){
 if(!v||Array.isArray(v)||typeof v!=='object')throw invalid()
 const d=v as Record<string,unknown>
 keys(d,names)
 return d
}
function number(n:unknown,min:number,max:number){
 if(typeof n!=='number'||!Number.isFinite(n)||n<min||n>max)throw invalid()
 return n
}
function flag(v:unknown){if(typeof v!=='boolean')throw invalid();return v}
function position(v:unknown){return number(v,0,100)}
function point(v:unknown){
 const obj=dict(v,['x','y'])
 return {x:position(obj.x),y:position(obj.y)}
}
function layer(v:unknown):Lettering{
 const l=dict(v,['text','x','y','size','font','bold','shadow','outline','color'])
 const color=string(l.color,7),font=string(l.font,10) as Lettering['font']
 if(!/^#[a-fA-F0-9]{6}$/.test(color)||!fonts.includes(font))throw invalid()
 return {text:string(l.text,120,true),x:position(l.x),y:position(l.y),size:number(l.size,2,18),font,color,bold:flag(l.bold),shadow:flag(l.shadow),outline:flag(l.outline)}
}
function review(input:unknown,ids:string[]):Shot[]{
 if(!Array.isArray(input)||input.length!==ids.length||ids.length>10)throw invalid()
 const others=new Set(ids)
 return input.map(item=>{
  const r=dict(item,['id','keep','issue','marker','layers'])
  const id=string(r.id,100,true),issue=string(r.issue,15) as Shot['issue']
  if(!others.delete(id)||!Array.isArray(r.layers)||r.layers.length>8||issue&&!qualityIssues.includes(issue))throw invalid()
  return {id,keep:flag(r.keep),issue,marker:r.marker===null?null:point(r.marker),layers:r.layers.map(layer)}
 })
}
function day(v:unknown){
 if(v==='')return ''
 if(typeof v!=='string'||!/^(?:20|21)\d\d-\d\d-\d\d$/.test(v)||!Number.isFinite(Date.parse(v))||new Date(v).toISOString().slice(0,10)!==v)throw invalid('日期无效')
 return v
}
function agenda(input:unknown):Publication{
 const row=dict(input,['planDay','publishedDay','link','metrics'])
 const planDay=day(row.planDay),publishedDay=day(row.publishedDay)
 if(publishedDay>chinaDay())throw invalid('实际发布日期不能晚于今天')
 const link=string(row.link,1500)
 if(link){
  let url:URL
  try{url=new URL(link)}catch{throw invalid('请填写完整的公开发布链接')}
  if(url.protocol!=='https:'||url.username||url.password)throw invalid('发布链接仅支持 HTTPS')
 }
 const metrics=blankPublication().metrics,map=dict(row.metrics,Object.keys(metrics))
 for(const name of Object.keys(metrics) as (keyof typeof metrics)[]){
  const n=map[name]
  if(n!==null){if(!Number.isSafeInteger(n))throw invalid('回填数量需要填写非负整数');metrics[name]=number(n,0,1e9)}
 }
 if(!publishedDay&&(link||Object.values(metrics).some(n=>n!==null)))throw invalid('回填链接或效果前，请选择实际发布日期')
 return {planDay,publishedDay,link,metrics}
}
type DB=Env['DB']
type Row={checksums?:string;version:number;kind:string;ids:string;revision:number|null;work_version:number;review_json:string|null;finalized:number;plan_day:string|null;published_day:string|null;link:string|null;metrics_json:string|null}
async function load(db:DB,user:string,work:string,canEdit:boolean,canPlan:boolean,checkCopies:boolean){
 // Look up only the current work’s own files by primary key. Never expose digests.
 const matches=checkCopies&&canEdit?`(SELECT json_group_object(a.id,a.checksum_sha256)
  FROM json_each(w.data_json,'$.assetIds') i CROSS JOIN assets a WHERE a.id=i.value AND a.user_id=w.user_id
  AND a.status='active' AND length(a.checksum_sha256)=64) checksums,`:``
 const row=await db.prepare(`SELECT ${matches} w.version,w.kind,json_extract(w.data_json,'$.assetIds') ids,d.revision,d.work_version,d.review_json,d.finalized,d.plan_day,d.published_day,d.link,d.metrics_json
   FROM works w LEFT JOIN work_delivery d ON d.user_id=w.user_id AND d.work_id=w.id
   WHERE w.user_id=? AND w.id=? AND w.deleted_at IS NULL`).bind(user,work).first<Row>()
 if(!row)throw new AuthError(404,'NOT_FOUND','作品不存在或不可访问')
 const ids:string[]=row.kind==='live'?[]:JSON.parse(row.ids||'[]')
 const stale=!!row.revision&&row.work_version!==row.version
 const prev:Shot[]=canEdit&&row.review_json?JSON.parse(row.review_json):[]
 const shots=prev.filter(s=>ids.includes(s.id))
 if(canEdit)for(const id of ids)if(!shots.some(s=>s.id===id))shots.push(blankShot(id))
 const pub=canPlan?{planDay:row.plan_day??'',publishedDay:row.published_day??'',link:row.link??'',metrics:{...blankPublication().metrics,...JSON.parse(row.metrics_json??'{}')}}:undefined
 const draft:DeliveryDraft={workVersion:row.version,revision:row.revision??0,stale,shots,finalized:!!row.finalized&&!stale,publication:pub}
 if(row.checksums&&shots.length>1){
  const groups=new Map<string,string[]>()
  for(const [id,hash] of Object.entries<string>(JSON.parse(row.checksums))){
   if(!/^[a-f0-9]{64}$/i.test(hash))continue
   const k=hash.toLowerCase(),group=groups.get(k)??[]
   group.push(id);groups.set(k,group)
  }
  const repeated=Array.from(groups.values()).filter(g=>g.length>1)
  if(repeated.length)draft.identicalSources=repeated
 }
 return {draft,ids}
}
async function calendar(db:DB,user:string,params:URLSearchParams){
 const month=day(params.get('month')+'-01')
 const end=new Date(Date.parse(month)+32*86400000).toISOString().slice(0,7)+'-01'
 const offset=Number(params.get('offset')||0)
 if(!Number.isSafeInteger(offset)||offset<0||offset>100000)throw invalid()
 const rows=await db.prepare(`SELECT d.work_id id,w.name,coalesce(d.published_day,d.plan_day) day,w.generation_task_id taskId,
   (d.finalized=1 AND w.version=d.work_version) finalized,d.published_day IS NOT NULL published
   FROM work_delivery d JOIN works w ON w.id=d.work_id AND w.user_id=d.user_id AND w.deleted_at IS NULL
   WHERE d.user_id=? AND coalesce(d.published_day,d.plan_day)>=? AND coalesce(d.published_day,d.plan_day)<?
   ORDER BY coalesce(d.published_day,d.plan_day),d.work_id LIMIT 151 OFFSET ?`).bind(user,month,end,offset).all()
 return {items:rows.results.slice(0,150).map(row=>({...row,published:!!row.published,finalized:!!row.finalized})),nextOffset:rows.results.length>150?offset+150:null}
}
// Use direct work/run links, never search all historical result payloads for a matching image.
async function report(db:DB,user:string,admin:boolean,days:number):Promise<DeliveryReport>{
 if(!Number.isInteger(days)||days<1||days>90)throw invalid('请选择近 1 至 90 天')
 const filter=admin?"u.role='user' AND "+scope('exclude'):'d.user_id=?'
 const rows=await db.prepare(`WITH current AS (
   SELECT d.finalized,d.published_day IS NOT NULL published,d.review_json,d.user_id,w.generation_run_id,w.generation_batch_id
   FROM work_delivery d JOIN works w ON w.id=d.work_id AND w.user_id=d.user_id AND w.version=d.work_version AND w.deleted_at IS NULL
   ${admin?'JOIN users u ON u.id=d.user_id':''}
   WHERE d.updated_at>=? AND ${filter}
  ), marks AS (
   SELECT c.user_id,c.generation_run_id,c.generation_batch_id,json_extract(j.value,'$.id') asset,
      json_extract(j.value,'$.issue') issue,json_extract(j.value,'$.keep') keep,c.finalized
   FROM current c,json_each(c.review_json) j
  )
  SELECT 'totals' kind,'' label,'' provider,coalesce(sum(finalized),0) a,coalesce(sum(published),0) b FROM current
  UNION ALL SELECT 'marked','','',coalesce(sum(keep),0),coalesce(sum(1-keep),0) FROM marks WHERE finalized=1
  UNION ALL SELECT 'issue',issue,'',count(*),0 FROM marks WHERE issue<>'' GROUP BY issue
  ${admin?`UNION ALL SELECT 'model',p.model_id,p.provider,sum(m.keep),sum(1-m.keep)
   FROM marks m JOIN provider_runs p ON p.id=coalesce(m.generation_run_id,(
    SELECT i.provider_run_id FROM image_batch_items i JOIN provider_runs r ON r.id=i.provider_run_id AND r.user_id=i.user_id
    WHERE i.user_id=m.user_id AND i.batch_id=m.generation_batch_id AND i.stage='image' AND json_extract(r.result_json,'$.assetId')=m.asset LIMIT 1
   )) AND p.user_id=m.user_id AND json_extract(p.result_json,'$.assetId')=m.asset
   WHERE m.finalized=1 GROUP BY p.provider,p.model_id`:''}`).bind(Date.now()-days*86400000,...(admin?[]:[user])).all<{kind:string;label:string;provider:string;a:number;b:number}>()
 const total=rows.results.find(r=>r.kind==='totals')!,marked=rows.results.find(r=>r.kind==='marked')!
 return {days,finalized:total.a,published:total.b,adopted:marked.a,rejected:marked.b,
  issues:rows.results.filter(r=>r.kind==='issue').map(r=>({issue:r.label,count:r.a})).sort((a,b)=>b.count-a.count),
  models:rows.results.filter(r=>r.kind==='model').map(r=>({provider:r.provider,model:r.label,adopted:r.a,rejected:r.b})).sort((a,b)=>(b.adopted+b.rejected)-(a.adopted+a.rejected))}
}
export async function handleWorkDelivery(request:Request,env:Env,id:string){
 const url=new URL(request.url),q=url.searchParams,admin=url.pathname==='/api/v1/admin/work-delivery'
 const auth=createAuth(request,env),session=await requireSession(request,auth,admin),user=session.user.id
 const get=request.method==='GET'
 if(!get&&(admin||request.method!=='POST'))throw new AuthError(405,'METHOD_NOT_ALLOWED','不支持此请求方式')
 if(!get)validateOrigin(request,env)
 const allowed=await accessFor(auth,session.user)
 const edit=allowed.includes('workEdit'),plan=allowed.includes('workCalendar')
 const denied=()=>new AuthError(403,'MODULE_FORBIDDEN','当前账号没有使用权限')
 const db=env.DB
 if(admin||get&&q.has('report')){
  if(!admin&&!allowed.includes('workQuality'))throw denied()
  return json(id,200,await report(db,user,admin,Number(q.get('days')||30)))
 }
 if(get&&q.has('month')){
  if(!plan)throw denied()
  return json(id,200,await calendar(db,user,q))
 }
 if(!edit&&!plan)throw denied()
 const input=get?null:await readJson(request,65536)
 const work=string(input?input.work:q.get('work'),100,true)
 const {draft,ids}=await load(db,user,work,edit,plan,!input)
 if(!input)return json(id,200,draft)
 keys(input,['work','workVersion','revision','shots','finalized','publication'])
 if(input.revision!==draft.revision||version(input.workVersion)!==draft.workVersion)throw conflict()
 const setReview='shots' in input||'finalized' in input,setAgenda='publication' in input
 if(!setReview&&!setAgenda)throw invalid()
 if(setReview&&!edit||setAgenda&&!plan)throw denied()
 const cols:string[]=[],values:(string|number|null)[]=[]
 if(setReview){
  const shots=review(input.shots,ids),finalized=flag(input.finalized)
  if(finalized&&shots.length&&!shots.some(s=>s.keep))throw invalid('定稿至少要采用一张图片')
  cols.push('review_json','finalized');values.push(JSON.stringify(shots),Number(finalized))
 }
 if(setAgenda){
  const pub=agenda(input.publication)
  cols.push('plan_day','published_day','link','metrics_json');values.push(pub.planDay||null,pub.publishedDay||null,pub.link,JSON.stringify(pub.metrics))
 }
 if(setReview||draft.revision===0){cols.push('work_version');values.push(draft.workVersion)}
 const now=Date.now()
 cols.push('updated_at');values.push(now)
 // A second tab, a late response after sign-out or an intervening work edit cannot overwrite a saved revision.
 const guard=`EXISTS(SELECT 1 FROM works WHERE id=? AND user_id=? AND version=? AND deleted_at IS NULL) AND ${validSessionSql()}`
 const tail=[work,user,draft.workVersion,session.sessionId,user,now]
 const command=draft.revision
  ?db.prepare(`UPDATE work_delivery SET revision=revision+1,${cols.map(c=>c+'=?').join(',')}
    WHERE user_id=? AND work_id=? AND revision=? AND ${guard}`).bind(...values,user,work,draft.revision,...tail)
  :db.prepare(`INSERT INTO work_delivery(user_id,work_id,revision,${cols.join(',')})
    SELECT ?,?,1,${cols.map(()=>'?').join(',')} WHERE ${guard} ON CONFLICT(user_id,work_id) DO NOTHING`).bind(user,work,...values,...tail)
 const saved=await command.run()
 if(saved.meta.changes!==1)throw conflict()
 return json(id,200,{revision:draft.revision+1})
}

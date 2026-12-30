import type {Env} from '../src/worker/env'
import {createAuth,requireSession,validateOrigin,assertCurrentSession} from './auth/http'
import {validSessionSql} from './auth/repository'
import {AuthError} from './auth/errors'
import {keys} from './business/schema'
import {readJson} from './http/body'
import {json} from './http/response'

const invalid=(message='请核对标题和类目')=>new AuthError(400,'INVALID_TITLE',message)
const available='h.published=1 AND c.enabled=1'
const joined='hot_titles h JOIN inspiration_categories c ON c.id=h.category_id'
export async function selectedTitle(env:Env,id:unknown,text:unknown,userId:string){
 const row=await env.DB.prepare(`SELECT h.title,c.name AS category,c.id AS categoryId FROM ${joined} WHERE h.id=? AND ${available}
 UNION ALL SELECT f.title,c.name,c.id FROM title_variant_favorites f JOIN inspiration_categories c ON c.id=f.category_id
 WHERE f.id=? AND f.user_id=? AND c.enabled=1`).bind(String(id??''),String(id??''),userId).first<{title:string;category:string;categoryId:string}>()
 if(!row||row.title!==text)throw new AuthError(409,'TITLE_CHANGED','标题已调整或下架，请重新选择后生成')
 return row
}

export async function hotTitles(request:Request,env:Env,requestId:string){
 const url=new URL(request.url),path=/^\/api\/v1\/(admin\/)?hot-titles(?:\/([a-f0-9-]{36}))?$/.exec(url.pathname)
 if(!path)return null
 const admin=!!path[1],id=path[2],auth=createAuth(request,env),session=await requireSession(request,auth,admin)
 const user=session.user.id,db=env.DB,now=Date.now(),guard=[session.sessionId,user,now]
 const respond=async(data:unknown)=>{await assertCurrentSession(auth,session,admin);return json(requestId,200,data)}
 if(request.method==='GET'&&!id){
  const q=url.searchParams,search=(q.get('q')??'').trim(),category=q.get('category')||'',page=Number(q.get('page')??1)
  if(search.length>240||category.length>100||!Number.isSafeInteger(page)||page<1||page>100000)throw invalid('筛选条件不正确')
  const size=admin?30:24
  const favorite=q.get('favorites')==='1'&&!admin
  const where=[admin?'1':available, favorite?'mine.user_id IS NOT NULL':'1','(?=\'\' OR h.category_id=?)','instr(lower(h.title),lower(?))>0'].join(' AND ')
  const from=`FROM ${joined} LEFT JOIN hot_title_favorites mine ON mine.title_id=h.id AND mine.user_id=? WHERE ${where}`
  const args=[user,category,category,search]
  const order=q.get('sort')==='popular'?'favorites DESC,':admin&&q.get('sort')==='recent'?'lastFavorite DESC,':favorite?'mine.created_at DESC,':''
  const [cats,total,rows]=await db.batch([
   db.prepare(admin?`SELECT c.id,c.name,c.enabled,COUNT(DISTINCT f.user_id) AS people,COUNT(f.user_id) AS favorites,COUNT(DISTINCT h.id) AS titles
    FROM inspiration_categories c LEFT JOIN hot_titles h ON h.category_id=c.id LEFT JOIN hot_title_favorites f ON f.title_id=h.id GROUP BY c.id ORDER BY c.sort_order,c.name`:
    'SELECT id,name FROM inspiration_categories WHERE enabled=1 ORDER BY sort_order,name'),
   db.prepare('SELECT count(*) AS total '+from).bind(...args),
   db.prepare(`SELECT h.id,h.title,h.category_id AS categoryId,c.name AS category,mine.user_id IS NOT NULL AS favorite,
    (SELECT count(*) FROM hot_title_favorites f WHERE f.title_id=h.id) AS favorites
    ${admin?',h.version,h.published,c.enabled,(SELECT max(created_at) FROM hot_title_favorites f WHERE f.title_id=h.id) AS lastFavorite':''}
    ${from} ORDER BY ${order}h.created_at DESC,h.id LIMIT ? OFFSET ?`).bind(...args,size,(page-1)*size)
  ])
  const canMaintain=session.user.role==='admin'||!!await db.prepare('SELECT 1 FROM template_maintainers WHERE user_id=? AND enabled=1').bind(user).first()
  return respond({canMaintain,items:rows.results,categories:cats.results,total:(total.results[0] as {total:number}).total,size})
 }
 validateOrigin(request,env)
 const body=await readJson(request)
 if(!admin&&id&&request.method==='PUT'){
  keys(body,['favorite'])
  if(typeof body.favorite!=='boolean')throw invalid()
  if(body.favorite){
   const row=await db.prepare(`INSERT INTO hot_title_favorites(user_id,title_id,created_at)
    SELECT ?,h.id,? FROM ${joined} WHERE h.id=? AND ${available} AND ${validSessionSql()}
    ON CONFLICT(user_id,title_id) DO UPDATE SET created_at=hot_title_favorites.created_at RETURNING title_id`).bind(user,now,id,...guard).first()
   if(!row)throw new AuthError(404,'TITLE_UNAVAILABLE','该标题已下架，请刷新列表')
  }else await db.prepare(`DELETE FROM hot_title_favorites WHERE user_id=? AND title_id=? AND ${validSessionSql()}`).bind(user,id,...guard).run()
  return respond({favorite:body.favorite})
 }
 const maintenance=!admin&&!id&&request.method==='POST'
 if((!admin&&!maintenance)||!(id?request.method==='PUT':request.method==='POST'))throw new AuthError(405,'METHOD_NOT_ALLOWED','不支持此操作')
 const grant=maintenance?await db.prepare('SELECT version FROM template_maintainers WHERE user_id=? AND enabled=1').bind(user).first<number>('version'):null
 if(maintenance&&!grant)throw new AuthError(403,'FORBIDDEN','需要标题维护权限才能添加热门标题')
 if(maintenance&&body.published!==true)throw invalid()
 const batchImports=admin&&!id&&body.importBatch===true
 keys(body,maintenance?['titles','categoryId','published']:['titles','categoryId','published','expectedVersion',...(batchImports?['importBatch']:[])])
 const {titles,categoryId,published,expectedVersion}=body
 if(typeof categoryId!=='string'||typeof published!=='boolean'||!Array.isArray(titles)||titles.length<1||titles.length>50||
    id&&(titles.length!==1||typeof expectedVersion!=='number'||!Number.isSafeInteger(expectedVersion)))throw invalid()
 const normalized=titles.map(t=>{
  if(typeof t!=='string'||!t.trim()||Array.from(t.trim()).length>120||/[\r\n]/.test(t))throw invalid('每行一个标题，最多 120 字')
  return t.trim()
 })
 const categoryGuard='EXISTS(SELECT 1 FROM inspiration_categories WHERE id=? AND (enabled=1 OR ?=0))'
 const publishedInt=Number(published)
 const insertGuard=maintenance?validSessionSql()+' AND EXISTS(SELECT 1 FROM template_maintainers WHERE user_id=? AND enabled=1 AND version=?)':validSessionSql(true)
 const update=id?db.prepare(`UPDATE hot_titles SET title=?,category_id=?,published=?,updated_at=?,version=version+1
    WHERE id=? AND version=? AND ${categoryGuard} AND ${validSessionSql(true)}
    AND NOT EXISTS(SELECT 1 FROM hot_titles WHERE title=? AND id<>?)`)
   .bind(normalized[0],categoryId,publishedInt,now,id,expectedVersion,categoryId,publishedInt,...guard,normalized[0],id):
   db.prepare(`INSERT INTO hot_titles(id,title,category_id,published,created_by,created_at,updated_at)
    SELECT json_extract(value,'$.id'),json_extract(value,'$.text'),?,?,?,?,? FROM json_each(?)
    WHERE ${categoryGuard} AND ${insertGuard} ON CONFLICT(title) DO NOTHING${batchImports?' RETURNING title':''}`)
   .bind(categoryId,publishedInt,user,now,now,JSON.stringify(normalized.map(text=>({id:crypto.randomUUID(),text}))),categoryId,publishedInt,...guard,...(maintenance?[user,grant]:[]))
 const [saved]=await db.batch([update,db.prepare(`INSERT INTO admin_audit_logs(id,admin_user_id,action,target_id,metadata_json,created_at,expires_at)
   SELECT ?,?,'hot-titles.update',?,json_object('categoryId',?,'published',?,'count',changes()),?,? WHERE changes()>0`)
   .bind(crypto.randomUUID(),user,id??categoryId,categoryId,publishedInt,now,now+180*86400000)])
 if(batchImports){
  if(!saved.meta.changes&&!await db.prepare('SELECT 1 FROM inspiration_categories WHERE id=? AND enabled=1').bind(categoryId).first())throw invalid('类目已停用，请重新选择')
  return respond({saved:saved.meta.changes,inserted:saved.results.map(r=>(r as {title:string}).title)})
 }
 if(!saved.meta.changes)throw new AuthError(409,'TITLE_CONFLICT','标题重复、类目不可用或版本有变，请刷新后核对')
 return respond({saved:saved.meta.changes})
}

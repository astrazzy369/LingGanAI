import type {Env} from '../../src/worker/env'
import {AuthError} from '../auth/errors'
import type {ActiveSession} from '../auth/service'
import {validSessionSql} from '../auth/repository'
import {parseRecord} from '../business/schema'
import {noteId} from '../../src/shared/public-note'
import {countStandardResult} from './note-cache'
import {extractInput,extractPublicNote} from './service'
import {fields,issues,organize,rule} from './text'
type Row={id:string;version:number;data_json:string;origin:string|null;previous:string|null;original:string|null}
const columns=`SELECT p.id,p.version,p.data_json,
 (SELECT origin FROM note_text_versions v WHERE v.post_id=p.id AND v.user_id=p.user_id ORDER BY version DESC LIMIT 1) origin,
 (SELECT previous FROM note_text_versions v WHERE v.post_id=p.id AND v.user_id=p.user_id AND v.version=p.version) previous,
 (SELECT original FROM note_text_versions v WHERE v.post_id=p.id AND v.user_id=p.user_id AND original IS NOT NULL ORDER BY version LIMIT 1) original
 FROM inspiration_posts p JOIN inspiration_imports i ON i.post_id=p.id AND i.user_id=p.user_id
 WHERE p.kind='xiaohongshu' AND p.deleted_at IS NULL AND p.user_id=?`
function preview(r:Row){
 const current=fields(JSON.parse(r.data_json)),suggest=organize(current)
 const changed=JSON.stringify(current)!==JSON.stringify(suggest.data)
 return {id:r.id,version:r.version,origin:r.origin||'历史导入',rule,current,issues:issues(current),changed,
  proposed:suggest.data,inferred:suggest.inferred,previous:r.previous?JSON.parse(r.previous):null,
  original:r.original?JSON.parse(r.original):null}
}
export async function review(env:Env,user:string,offset:number,mixed=false){
 if(!Number.isSafeInteger(offset)||offset<0||offset>100000)throw new AuthError(400,'INVALID','页码不正确')
 const filter=mixed?` AND (instr(json_extract(p.data_json,'$.title'),'[话题]#') OR instr(json_extract(p.data_json,'$.body'),'[话题]#') OR instr(json_extract(p.data_json,'$.title'),char(10)))`:''
 const rows=await env.DB.prepare(columns+filter+' ORDER BY p.created_at DESC,p.id DESC LIMIT 11 OFFSET ?').bind(user,offset).all<Row>()
 return {items:rows.results.slice(0,10).map(preview),more:rows.results.length>10}
}
export async function repair(env:Env,s:ActiveSession,b:Record<string,unknown>){
 const user=s.user.id,id=String(b.id),db=env.DB
 const row=await db.prepare(columns+' AND p.id=?').bind(user,id).first<Row>()
 if(!row)throw new AuthError(404,'NOT_FOUND','找不到导入记录')
 const view=preview(row)
 if(b.action==='preview')return view
 const stale=()=>new AuthError(409,'STALE','记录已变更，请刷新后重新核对')
 if(row.version!==b.version)throw stale()
 const data=JSON.parse(row.data_json)
 if(b.action==='web'){
  const source=String(data.sourceUrl),key=noteId(source)
  const input=typeof b.share==='string'&&b.share.trim()?extractInput({shareText:b.share}):{url:source,shareText:''}
  const page=await extractPublicNote(input,5000)
  if((!key&&input.url!==source)||page.contentSource!=='public-page'||!page.sourceUrl||!noteId(page.sourceUrl)||(!!key&&noteId(page.sourceUrl)!==key)||page.warnings.some(x=>x.includes('摘要'))||!(page.body||page.author||page.title))
   throw new AuthError(422,'NO_TEXT','公开页未提供可核实的完整图文，已保留原文，可手动补充。')
  await countStandardResult(env,user,page)
  return {...view,proposed:organize(view.current,page).data,origin:'公开页面建议 · 保存前请核对'}
 }
 const revert=b.action==='revert',auto=b.action==='organize'
 if(!auto&&!revert&&b.action!=='edit')throw stale()
 const next=revert?view.previous:auto?view.proposed:b.data
 if(!next||typeof next.title!=='string'||typeof next.body!=='string'||typeof next.author!=='string'||!Array.isArray(next.topics))throw stale()
 const value=fields(next)
 if(!value.title&&!value.body&&!value.topics.length)throw new AuthError(400,'EMPTY','请保留笔记文字')
 const parsed=parseRecord('inspiration-posts',{kind:'xiaohongshu',name:Array.from(value.title||'小红书参考').slice(0,100).join(''),data:{...value,sourceUrl:data.sourceUrl}})
 if(JSON.stringify(view.current)===JSON.stringify(value))return view
 const now=Date.now()
 const [res]=await db.batch([
  db.prepare(`UPDATE inspiration_posts SET data_json=?,name=?,updated_at=?,version=version+1 WHERE id=? AND user_id=? AND deleted_at IS NULL AND version=? AND ${validSessionSql()}`)
   .bind(JSON.stringify({...data,...value}),parsed.name,now,id,user,row.version,s.sessionId,user,now),
  db.prepare(`INSERT INTO note_text_versions(post_id,user_id,version,rule,origin,previous,result,created_at) SELECT ?,?,?,?,?,?,?,? WHERE changes()=1`)
   .bind(id,user,row.version+1,rule,revert?'回退':auto?(view.inferred?'规则整理 · 推断分段':'规则整理'):'本人编辑',JSON.stringify(view.current),JSON.stringify(value),now)
 ])
 if(!res.meta.changes)throw stale()
 return {saved:true}
}

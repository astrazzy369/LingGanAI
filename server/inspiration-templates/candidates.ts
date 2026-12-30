import {enqueueDisplay} from '../assets/auto-preview'
import {AssetService} from '../assets/service'
import {digest} from '../auth/crypto'
import {AuthError} from '../auth/errors'
import {keys,string} from '../business/schema'
import {assertSession,copyPublicMedia,queueMediaCleanup} from './storage'
import {conflict,invalid,missing,integer} from './schema'
import type {InspirationTemplates} from './service'

interface Candidate {
 note_id:string; user_id:string; id:string; version:number; data_json:string
 available:number; favorites:number; latest:number; decision:string; is_public:number
}
interface Original {title?:string;body?:string;topics?:string[];assetIds?:string[]}
const pending="SELECT * FROM inspiration_candidates WHERE decision='pending'"
const stamp=(s:InspirationTemplates,row:Candidate)=>digest(s.env.SESSION_PEPPER,'candidate-review',JSON.stringify([row.note_id,row.id,row.version]))

export async function candidates(s:InspirationTemplates,url:URL){
 if(!s.admin)throw missing()
 const sort=url.searchParams.get('sort')??'favorites'
 if(!['favorites','latest'].includes(sort))throw invalid()
 const offset=integer(Number(url.searchParams.get('offset')??0),0,0,100000)
 const order=sort==='latest'?'latest DESC,note_id':'favorites DESC,latest DESC,note_id'
 const rows=await s.db.prepare(pending+' ORDER BY '+order+' LIMIT 13 OFFSET ?').bind(offset).all<Candidate>()
 const items=await Promise.all(rows.results.slice(0,12).map(async row=>{
  const data:Original=JSON.parse(row.data_json),revision=await stamp(s,row)
  // Never expose the member, private post identifier, tracking parameters or private asset URLs.
  return {noteId:row.note_id,revision,title:data.title??'',body:data.body??'',topics:data.topics??[],
   favorites:row.favorites,latest:row.latest,isPublic:false,
   images:row.available?(data.assetIds??[]).map((_,i)=>'/api/v1/admin/inspiration-templates/candidates/'+row.note_id+'/images/'+i+'?revision='+encodeURIComponent(revision)):[]}
 }))
 return {items,nextOffset:rows.results.length>12?offset+12:null}
}
async function current(s:InspirationTemplates,note:string,revision:string){
 if(!s.admin)throw missing()
 const row=await s.db.prepare(pending+' AND note_id=?').bind(note).first<Candidate>()
 if(!row||await stamp(s,row)!==revision)throw conflict()
 return row
}
export async function candidateImage(s:InspirationTemplates,note:string,index:number,revision:string){
 const row=await current(s,note,revision),data:Original=JSON.parse(row.data_json),id=data.assetIds?.[index]
 if(!row.available||!id)throw missing()
 const assets=new AssetService(s.env,row.user_id),file=await assets.row(id)
 if(!assets.public(file).available)throw missing()
 const object=await s.env.MEDIA.get(file.object_key)
 if(!object)throw missing()
 try{
  await current(s,note,revision)
  await assertSession(s.env,s.userId,s.sessionId,true)
 }catch(e){await object.body.cancel().catch(()=>{});throw e}
 return new Response(object.body as unknown as BodyInit,{headers:{'Content-Type':file.content_type,'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff','Content-Security-Policy':"default-src 'none'; sandbox"}})
}

export async function review(s:InspirationTemplates,note:string,input:Record<string,unknown>){
 keys(input,['decision','revision','name','categoryId'])
 if(input.decision!=='approve'&&input.decision!=='reject')throw invalid()
 const row=await current(s,note,string(input.revision,200,true)),now=Date.now()
 const db=s.db
 const stillPending="EXISTS("+pending+" AND note_id=? AND id=? AND version=?"
 const check=[note,row.id,row.version]
 if(input.decision==='reject'){
  const statement=db.prepare(`INSERT INTO inspiration_reviews(note_id,decision,reviewed_by,reviewed_at)
    SELECT ?,'rejected',?,? WHERE ${s.guard()} AND ${stillPending})`).bind(note,s.userId,now,...s.args(),...check)
  if((await s.audited(statement,'inspiration_candidate_rejected',note,{})).meta.changes!==1)throw conflict()
  return {isPublic:false}
 }
 const name=string(input.name,100,true),category=string(input.categoryId,100,true)
 const enabled='EXISTS(SELECT 1 FROM inspiration_categories WHERE id=? AND enabled=1)'
 if(!await db.prepare('SELECT 1 WHERE '+enabled).bind(category).first())throw invalid('请选择启用的风格分类')
 const data:Original=JSON.parse(row.data_json),ids=data.assetIds??[]
 if(!row.available||!ids.length)throw new AuthError(410,'ASSET_UNAVAILABLE','原图不完整或已过期，不能上架')
 const templateId=crypto.randomUUID()
 const media=await copyPublicMedia(s.env,row.user_id,templateId,ids)
 try{
  // Give the independent snapshot its own editing references, never member asset IDs.
  const refs=media.map(()=>crypto.randomUUID())
  const result=await db.batch([
   db.prepare(`INSERT INTO inspiration_templates(id,name,platform,category_id,source_asset_ids_json,media_json,status,title,body,topics_json,created_by,created_at,updated_at)
     SELECT ?,?,'xiaohongshu',?,?,?,'published',?,?,?,?,?,?
     WHERE ${s.guard()} AND ${enabled} AND ${stillPending} AND available=1)`)
     .bind(templateId,name,category,JSON.stringify(refs),JSON.stringify(media),data.title??'',data.body??'',JSON.stringify(data.topics??[]),s.userId,now,now,...s.args(),category,...check),
   db.prepare(`INSERT INTO inspiration_reviews(note_id,decision,template_id,reviewed_by,reviewed_at)
    SELECT ?,'approved',?,?,? WHERE changes()=1`).bind(note,templateId,s.userId,now),
   db.prepare(`INSERT INTO admin_audit_logs(id,admin_user_id,action,target_id,metadata_json,created_at,expires_at)
    SELECT ?,?,'inspiration_candidate_approved',?,?,?,? WHERE changes()=1`)
    .bind(crypto.randomUUID(),s.userId,templateId,JSON.stringify({category,imageCount:media.length}),now,now+180*86400000),
   db.prepare(`UPDATE inspiration_template_media SET status='active',updated_at=? WHERE template_id=? AND changes()=1`).bind(now,templateId)
  ])
  if(result[0].meta.changes!==1)throw conflict()
  await enqueueDisplay(s.env,'template',templateId)
  return {isPublic:true,templateId}
 }catch(error){await queueMediaCleanup(s.env,media);throw error}
}

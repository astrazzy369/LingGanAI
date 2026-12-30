import {processGallery} from './gallery-preview'
import {variants,unseal,mediaType,type Rendition,type Ticket} from '../../shared/gallery-preview'
import {market} from './market'
import {itemAccess} from '../../shared/market-access'
import type {Env} from '../../src/worker/env'
import {createAuth,requireSession,validateOrigin,accessFor} from '../auth/http'
import {AuthError} from '../auth/errors'
import {json} from '../http/response'
import {readJson} from '../http/body'
import {convertBoard} from './gallery-board.mjs'
import {isImage,problems,type GalleryDoc,type GalleryDetail} from '../../shared/gallery'

function check(ok:unknown,msg='画廊参数有误',status=400):asserts ok{
 if(!ok)throw new AuthError(status,'GALLERY_ERROR',msg)
}
const conflict='模板已更新，请重新查看后确认'
const stmt=(env:Env)=>(sql:string,...v:(string|number)[])=>env.DB.prepare(sql).bind(...v)
type Offer={version:number;modulesVersion:number;skill?:{builtin:boolean}}
// A grant records the first accepted revision per account. Older catalog prices
// are ignored even when importing an externally prepared gallery.
export async function unlock(env:Env,user:string,id:string,revision:number,offer:Offer){
 const skill=offer.skill,table=skill?'skill_access':'gallery_access',field=skill?'skill':'template'
 const run=stmt(env)
 const owns=()=>run(`SELECT 1 FROM ${table} WHERE owner=? AND ${field}=?`,user,id).first()
 if(await owns())return {charged:0}
 const current=skill?(skill.builtin?'SELECT 1 WHERE 1':"SELECT 1 FROM commerce_playbooks WHERE kind='skill' AND shared=1 AND id=?"):
  "SELECT 1 FROM gallery_templates WHERE id=? AND status='live' AND revision=?"
 const args=skill?(skill.builtin?[]:[id]):[id,revision]
 await run(`INSERT OR IGNORE INTO ${table}(owner,${field},price,created,revision)
  SELECT ?,?,0,?,? WHERE EXISTS(${current})
  AND COALESCE((SELECT version FROM system_settings WHERE key='membership_catalog'),0)=?
  AND COALESCE((SELECT version FROM system_settings WHERE key='membership_modules'),0)=?`,
  user,id,Date.now(),revision,...args,offer.version,offer.modulesVersion).run()
 check(await owns(),conflict,409)
 return {charged:0}
}

const assetPattern=/^[a-f0-9]{64}\.(png|jpg|webp|mp4|mp3)$/
const mime:Record<string,string>={png:'image/png',jpg:'image/jpeg',webp:'image/webp',mp4:'video/mp4',mp3:'audio/mpeg'}
async function serve(req:Request,env:Env,file:string,thumb:boolean,user:string,admin:boolean,visible:(id:string)=>boolean){
 const run=stmt(env)
 check(assetPattern.test(file)&&(!thumb||isImage(file)),'素材不存在',404)
 if(!admin)check((await run(`SELECT r.template FROM gallery_refs r JOIN gallery_templates t ON t.id=r.template
 WHERE r.file=? AND (t.status='live' OR EXISTS(SELECT 1 FROM gallery_access a WHERE a.owner=? AND a.template=r.template))
 UNION ALL SELECT c.template FROM gallery_copies c JOIN gallery_versions v ON c.template=v.template AND c.revision=v.revision
 WHERE c.owner=? AND EXISTS(SELECT 1 FROM json_each(v.snapshot,'$.doc.media') WHERE value=?)`,file,user,user,file).all<{template:string}>()).results.some(r=>visible(r.template)),'无权查看素材',403)
 const params=new URL(req.url).searchParams
 if(params.has('rendition')){
  const kind=params.get('rendition') as Rendition
  check(variants(file).includes(kind),'预览规格错误')
  const row=await run('SELECT variants FROM gallery_previews WHERE file=?',file).first<{variants:string}>()
  const ticket:Ticket|undefined=row&&JSON.parse(row.variants)[kind]
  check(ticket,'预览正在处理',503)
  if(!params.has('direct'))return Response.json(ticket,{headers:{'Cache-Control':'private,no-store'}})
  const obj=await env.MEDIA.get('gallery-preview/v1/'+ticket.id)
  check(obj,'预览不存在',404)
  return new Response(await unseal(ticket,await obj.arrayBuffer()),{headers:{'Content-Type':mediaType(kind),'Cache-Control':'private,no-store'}})
 }
 const key='gallery/'+file,preview=thumb?await env.MEDIA.head(key+'.thumb'):null
 const meta=preview||await env.MEDIA.head(key)
 check(meta,'素材不存在',404)
 const headers=new Headers({'Content-Type':preview?'image/webp':mime[file.split('.')[1]],'Cache-Control':'private, max-age=300','X-Content-Type-Options':'nosniff','Accept-Ranges':'bytes'})
 const range=/^bytes=(\d+)-(\d*)$/.exec(req.headers.get('Range')||'')
 const offset=Number(range?.[1]||0),end=Math.min(meta.size-1,Number(range?.[2]||meta.size-1)),length=end-offset+1
 if(length<=0)return new Response(null,{status:416,headers:{'Content-Range':'bytes */'+meta.size}})
 if(range)headers.set('Content-Range',`bytes ${offset}-${end}/${meta.size}`)
 headers.set('Content-Length',String(length))
 const obj=req.method==='HEAD'?null:await env.MEDIA.get(preview?key+'.thumb':key,range?{range:{offset,length}}:undefined)
 return new Response(obj?.body as unknown as BodyInit | undefined,{status:range?206:200,headers})
}
type Stored=GalleryDetail & {updated:number;editor:string}
function validDoc(doc:GalleryDoc){
 check(doc&&Array.isArray(doc.media)&&doc.media.length<=500&&doc.media.every(f=>typeof f==='string'&&assetPattern.test(f))&&new Set(doc.media).size===doc.media.length,'素材格式错误')
 check(Array.isArray(doc.nodes)&&doc.nodes.length>0&&doc.nodes.length<=500&&Array.isArray(doc.edges)&&doc.edges.length<=5000)
 for(const n of doc.nodes){
  check(n&&['image','text','audio','video'].includes(n.k)&&typeof n.txt==='string'&&typeof n.content==='string'&&n.settings&&typeof n.settings==='object'&&!Array.isArray(n.settings)&&typeof n.t==='string'&&[n.x,n.y].every(x=>Number.isFinite(x)&&Math.abs(x)<1000000))
  check(n.h3Script===undefined||n.k==='video'&&typeof n.h3Script==='string'&&n.h3Script.length<=16000,'H3 英文执行稿最多 16000 字')
  check(n.adaptation===undefined||typeof n.adaptation==='string'&&n.adaptation.length<=2000)
  check([n.reviewedText,n.placeholder,n.orderConflict].every(v=>v===undefined||typeof v==='boolean'))
  for(const i of [n.mi,n.original])check(i===-1||Number.isInteger(i)&&i>=0&&i<doc.media.length&&(n.k==='image'?isImage(doc.media[i]):n.k==='video'?doc.media[i].endsWith('.mp4'):n.k==='audio'&&doc.media[i].endsWith('.mp3')),'节点素材类型不匹配')
 }
 check(doc.edges.every(e=>Array.isArray(e)&&e.length===2&&e[0]!==e[1]&&e.every(i=>Number.isInteger(i)&&!!doc.nodes[i])),'连线无效')
 check(Array.isArray(doc.notes)&&doc.notes.every(n=>typeof n.text==='string'&&Number.isFinite(n.x)&&Number.isFinite(n.y)))
}
export async function saveGallery(env:Env,user:string,b:Stored){
 const run=stmt(env),now=Date.now(),id=b.id||crypto.randomUUID().replaceAll('-','')
 check(/^[a-f0-9]{32}$/.test(id)&&typeof b.title==='string'&&b.title.trim()&&b.title.length<=60&&typeof b.category==='string'&&b.category.trim()&&b.category.length<=32&&typeof b.description==='string'&&b.description.length<=2000,'请核对标题、分类和说明')
 check([b.featured,b.rank,b.revision].every(n=>Number.isSafeInteger(n)&&n>=0&&n<=1000000)&&['live','draft','hidden','archived'].includes(b.status),'排序或发布状态无效')
 validDoc(b.doc)
 check(b.doc.media.includes(b.cover)&&isImage(b.cover),'请指定图片封面')
 try{convertBoard(b)}catch{check(false,'工作流无法展开，请检查节点和连线')}
 const files=JSON.stringify(b.doc.media)
 check((await run('SELECT count(*) n FROM gallery_files WHERE file IN (SELECT value FROM json_each(?))',files).first<number>('n'))===b.doc.media.length,'素材未入库')
 const {title,category,description,cover,status,featured,rank,doc}=b
 const revision=b.revision+1
 const data={title,category,description,cover,price:0,status,featured,rank,doc:JSON.stringify(doc),updated:now,editor:user,revision}
 const cols=Object.keys(data)
 const write=b.revision?run('UPDATE gallery_templates SET '+cols.map(k=>k+'=?').join()+' WHERE id=? AND revision=?',...Object.values(data),id,b.revision):run('INSERT OR IGNORE INTO gallery_templates(id,'+cols.join()+') VALUES (?,'+cols.map(()=>'?').join()+')',id,...Object.values(data))
 const out=await env.DB.batch([write,run('INSERT INTO gallery_versions SELECT ?,?,?,?,? WHERE changes()=1',id,revision,JSON.stringify({...data,id,doc}),user,now),
  run('DELETE FROM gallery_refs WHERE template=? AND changes()=1',id),
  run('INSERT OR IGNORE INTO gallery_refs SELECT ?,value FROM json_each(?) WHERE EXISTS(SELECT 1 FROM gallery_templates WHERE id=? AND revision=? AND updated=? AND editor=?)',id,files,id,revision,now,user)])
 check(out[0].meta.changes,conflict,409)
 return {id,revision}
}
async function copyBoard(env:Env,user:string,t:Stored,adapt:boolean){
 const run=stmt(env),{board,assets,examples,issues,blocked,nodeIssues,hints}=convertBoard(t,adapt),now=Date.now()
 const files=JSON.stringify(assets)
 await env.DB.batch([
  run('INSERT INTO commerce_boards VALUES(?,?,?,?)',board.id,user,JSON.stringify(board),now),
  run("INSERT INTO commerce_assets SELECT json_extract(value,'$.ref'),? FROM json_each(?)",user,files),
  run("INSERT INTO gallery_inputs SELECT json_extract(value,'$.ref'),?,json_extract(value,'$.file') FROM json_each(?)",user,files),
  run('INSERT INTO gallery_copies VALUES(?,?,?,?,?,?)',board.id,user,t.id,t.revision,JSON.stringify({examples,issues,blocked,nodeIssues,hints}),now)
 ])
 return {id:board.id}
}
// Keep the first copy as the board's aggregate mapping. Every later import
// has its own immutable revision key for the existing snapshot and file APIs.
async function appendBoard(env:Env,user:string,t:Stored,adapt:boolean,target:unknown,revision:unknown){
 check(typeof target==='string'&&/^[a-f0-9-]{36}$/.test(target)&&typeof revision==='number'&&Number.isSafeInteger(revision),'请选择要添加的画布')
 const run=stmt(env)
 const row=await run(`SELECT b.doc,c.mapping,json_extract(v.snapshot,'$.title') title
   FROM commerce_boards b LEFT JOIN gallery_copies c ON c.board=b.id AND c.owner=b.owner
   LEFT JOIN gallery_versions v ON v.template=c.template AND v.revision=c.revision
   WHERE b.id=? AND b.owner=?`,target,user).first<{doc:string;mapping:string|null;title:string|null}>()
 check(row,'找不到目标画布',404)
 const current=JSON.parse(row.doc)
 const stale='画布已更新或正在运行，请重新打开画布后再添加'
 check(current.revision===revision,stale,409)
 const {board,assets,examples,issues,blocked,nodeIssues,hints}=convertBoard(t,adapt)
 check(current.nodes.length+board.nodes.length<=500,'超过单张画布 500 个节点的上限，请新建画布使用')
 const right=Math.max(...current.nodes.map((n:{x:number;panelSize?:{width:number}})=>n.x+Math.max(440,n.panelSize?.width||0)))
 const offset=current.nodes.length?right+120:0
 const top=current.nodes.length?Math.min(...current.nodes.map((n:{y:number})=>n.y)):0
 for(const n of board.nodes){
  n.x+=offset;n.y+=top
  check(Math.abs(n.x)<1000000&&Math.abs(n.y)<1000000,'画布边界空间不足，请新建画布使用')
 }
 current.nodes.push(...board.nodes)
 current.revision++
 const prior=row.mapping?JSON.parse(row.mapping):null
 const source=prior?target+':'+board.id:target
 const single={examples,issues,blocked,nodeIssues,hints}
 const sources=prior?.sources|| (prior?[{key:target,title:row.title||'原始模板'}]:[])
 sources.push({key:source,title:t.title})
 const mapping={...prior,sources,examples:{...prior?.examples,...examples},hints:{...prior?.hints,...hints},
  nodeIssues:{...prior?.nodeIssues,...nodeIssues},issues:[...(prior?.issues||[]),...issues],
  blocked:[...(prior?.blocked||[]),...blocked],firstIssues:prior?.firstIssues??prior?.issues??issues}
 const files=JSON.stringify(assets),now=Date.now()
 // Each statement depends on the preceding write. A lost revision race must
 // not leave a snapshot, orphaned HD input or a second copy of the branch.
 const result=await env.DB.batch([
  run(`UPDATE commerce_boards SET doc=?,updated=? WHERE id=? AND owner=? AND json_extract(doc,'$.revision')=?
   AND NOT EXISTS (SELECT 1 FROM commerce_pipelines WHERE board=? AND status IN ('running','stopping'))`,
   JSON.stringify(current),now,target,user,revision,target),
  run('INSERT INTO gallery_copies SELECT ?,?,?,?,?,? WHERE changes()=1',source,user,t.id,t.revision,JSON.stringify(prior?single:mapping),now),
  ...(prior?[run('UPDATE gallery_copies SET mapping=? WHERE board=? AND owner=? AND changes()=1',JSON.stringify(mapping),target,user)]:[]),
  run("INSERT INTO commerce_assets SELECT json_extract(value,'$.ref'),? FROM json_each(?) WHERE changes()>0",user,files),
  run("INSERT INTO gallery_inputs SELECT json_extract(value,'$.ref'),?,json_extract(value,'$.file') FROM json_each(?) WHERE changes()>0",user,files)
 ])
 check(result[0].meta.changes,stale,409)
 return {id:target,revision:current.revision,added:board.nodes.map((n:{id:string})=>n.id)}
}
export async function galleryHttp(req:Request,env:Env,requestId:string,defer?:(task:Promise<unknown>)=>void){
 const url=new URL(req.url),admin=url.pathname.startsWith('/api/v1/admin/'),auth=createAuth(req,env)
 const write=req.method==='POST'
 check(write||['HEAD','GET'].includes(req.method),'不支持此方式',405)
 if(write)validateOrigin(req,env)
 const session=await requireSession(req,auth,admin),user=session.user.id
 const modules=await accessFor(auth,session.user)
 check(admin?session.user.role==='admin':modules.includes('galleryBrowse'),'没有画廊浏览权限',403)
 const rules=await market(env)
 const access=(id:string)=>itemAccess('gallery',session.user,modules,admin?{}:rules.value.gallery[id],0,rules.policy)
 const display=(id:string,owns:boolean)=>{
  const a=access(id)
  return {price:a.price,lockedReason:owns?a.useReason:a.unlockReason}
 }
 const run=stmt(env),send=(data:unknown)=>json(requestId,200,data)
 const file=url.searchParams.get('file')
 if(!write&&file)return serve(req,env,file,url.searchParams.has('thumb'),user,admin,id=>access(id).browse)
 if(!write&&admin&&url.searchParams.has('processing')){
  const data=await run(`SELECT p.file,p.state,p.attempts,p.error,p.updated,f.bytes,
    (SELECT SUM(json_extract(value,'$.size')) FROM json_each(p.variants)) AS compressed
    FROM gallery_previews p JOIN gallery_files f USING(file) ORDER BY p.state='failed' DESC,p.updated DESC`).all()
  return send(data.results)
 }
 const wake=(key:string)=>defer?.(processGallery(env,key).catch(()=>console.warn('GALLERY_PREVIEW_DEFERRED')))
 if(write&&url.searchParams.has('upload')){
  check(admin,'仅限管理员',403)
  const body=await readJson(req,30*1024*1024)
  check(body.action==='upload'&&typeof body.data==='string'&&body.data.length<=27962028,'仅支持 20 MB 以内的文件')
  let binary=''
  try{binary=atob(body.data)}catch{check(false,'无效素材')}
  const bytes=new Uint8Array(binary.length)
  for(let i=0;i<bytes.length;i++)bytes[i]=binary.charCodeAt(i)
  const sig=Array.from(bytes.slice(0,12),x=>x.toString(16).padStart(2,'0')).join('')
  const ext=sig.startsWith('89504e470d0a1a0a')?'png':sig.startsWith('ffd8ff')?'jpg':sig.slice(8,16)==='66747970'?'mp4':/^(494433|fffb|fff3|fff2)/.test(sig)?'mp3':''
  check(ext,'仅支持 PNG、JPEG、MP4 或 MP3')
  const hash=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),x=>x.toString(16).padStart(2,'0')).join('')+'.'+ext
  await env.MEDIA.put('gallery/'+hash,bytes)
  await env.DB.batch([
   run('INSERT OR IGNORE INTO gallery_files VALUES(?,?,?)',hash,bytes.length,isImage(hash)?'image':ext==='mp4'?'video':'audio'),
   run('INSERT OR IGNORE INTO gallery_previews(file,updated) VALUES(?,?)',hash,Date.now())
  ])
  wake(hash)
  return send(hash)
 }
 if(!write&&!admin&&url.searchParams.has('targets')){
  check(modules.includes('canvas')||session.user.role==='admin','请先开通画布权限',403)
  return send((await run("SELECT id,json_extract(doc,'$.name') name,json_extract(doc,'$.revision') revision,json_array_length(doc,'$.nodes') count FROM commerce_boards WHERE owner=? ORDER BY updated DESC",user).all()).results)
 }
 const board=url.searchParams.get('board')
 if(!write&&board){
  const copy=await run('SELECT c.template,v.snapshot,c.mapping FROM gallery_copies c JOIN gallery_versions v ON c.template=v.template AND c.revision=v.revision WHERE c.board=? AND c.owner=?',board,user).first<{template:string;snapshot:string;mapping:string}>()
  check(copy,'没有该画布的模板快照',404)
  check(access(copy.template).use,'当前账号无法使用该模板',403)
  return send({...JSON.parse(copy.snapshot),price:0,editor:undefined,snapshot:true,unlocked:1,issues:JSON.parse(copy.mapping).firstIssues??JSON.parse(copy.mapping).issues})
 }
 const body=write?await readJson(req,1800000):{}
 if(write&&admin&&body.action==='retryPreview'){
  check(typeof body.file==='string'&&assetPattern.test(body.file))
  const change=await run("UPDATE gallery_previews SET state='pending',attempts=0,due=0,error='',updated=? WHERE file=? AND (state IN ('failed','pending') OR (state='running' AND due<=?))",Date.now(),body.file,Date.now()).run()
  if(change.meta.changes)wake(body.file)
  return send(!!change.meta.changes)
 }
 if(write&&admin&&body.action==='batch'){
  const {status,rows}=body
  check(typeof status==='string'&&['hidden','live','archived','draft'].includes(status)&&Array.isArray(rows)&&rows.length&&rows.length<=148)
  const now=Date.now()
  const writes=rows.flatMap(r=>{
   check(r&&typeof r.id==='string'&&Number.isSafeInteger(r.revision))
   return [run('UPDATE gallery_templates SET status=?,revision=revision+1,updated=?,editor=? WHERE id=? AND revision=?',status,now,user,r.id,r.revision),
    run("INSERT INTO gallery_versions SELECT template,revision+1,json_set(snapshot,'$.status',?,'$.revision',revision+1,'$.editor',?,'$.updated',?),?,? FROM gallery_versions WHERE template=? AND revision=? AND changes()=1",status,user,now,user,now,r.id,r.revision)]
  })
  const updated=await env.DB.batch(writes)
  return send(updated.filter((r,i)=>i%2===0&&r.meta.changes).length)
 }
 if(write&&admin&&body.action==='save')return send(await saveGallery(env,user,body.item as Stored))
 const id=String(body.id||url.searchParams.get('id')||'')
 if(!id&&!write){
  const data=await run(`SELECT t.id,title,category,cover,description,status,rank,featured,0 price,revision,
   json_array_length(doc,'$.nodes') count,
   (SELECT count(*) FROM gallery_refs r WHERE r.template=t.id AND r.file LIKE '%.mp4') videos,
   EXISTS(SELECT 1 FROM gallery_access a WHERE a.owner=? AND a.template=t.id) unlocked,
   EXISTS(SELECT 1 FROM gallery_likes l WHERE l.owner=? AND l.template=t.id) liked
   ${admin?`,(SELECT count(*) FROM gallery_access a WHERE a.template=t.id) opens,
   0 revenue,
   (SELECT count(*) FROM gallery_likes l WHERE l.template=t.id) likes,
   (SELECT count(*) FROM gallery_copies c WHERE c.template=t.id) uses`:''}
   FROM gallery_templates t ${admin?'':"WHERE status='live'"} ORDER BY rank DESC,updated DESC,id`,user,user).all<{id:string;price:number;unlocked:number}>()
  return send(admin?data.results:data.results.filter(t=>access(t.id).browse).map(t=>({...t,...display(t.id,!!t.unlocked)})))
 }
 check(/^[a-f0-9]{32}$/.test(id))
 if(admin&&!write&&url.searchParams.has('history'))return send((await run('SELECT revision,editor,created FROM gallery_versions WHERE template=? ORDER BY revision DESC',id).all()).results)
 if(admin&&!write&&url.searchParams.get('revision')){
  const old=await run('SELECT snapshot FROM gallery_versions WHERE template=? AND revision=?',id,Number(url.searchParams.get('revision'))).first<string>('snapshot')
  check(old,'记录不存在',404);return send({...JSON.parse(old),price:0})
 }
 const raw=await run('SELECT * FROM gallery_templates WHERE id=?',id).first<Stored & {doc:string}>()
 check(raw&&(admin||raw.status==='live'),'模板不存在或已下架',404)
 const rights=access(id)
 check(rights.browse,'当前账号不可浏览该模板',403)
 const owns=admin||!!await run('SELECT 1 FROM gallery_access WHERE owner=? AND template=?',user,id).first()
 const doc:GalleryDoc=JSON.parse(raw.doc)
 const item={...raw,doc}
 if(!write){
  const issues=doc.nodes.map((_,i)=>{const msg=problems(doc,i);return msg?(i+1)+' · '+msg:''}).filter(Boolean)
  const original=convertBoard(item)
  const hints=owns&&rights.use?Object.entries(original.hints).map(([id,h])=>(original.board.nodes.findIndex(n=>n.id===id)+1)+' · '+h):undefined
  const jobsIn=(adapt:boolean)=>(adapt?convertBoard(item,true):original).board.nodes.filter(n=>['mix','ai','vision','video'].includes(n.type)).length
  const jobs=jobsIn(false),adaptedJobs=issues.length?jobsIn(true):jobs
  if(!owns||!rights.use){
   doc.nodes=doc.nodes.map(({x,y,w,h,k,mi,original})=>({x,y,w,h,k,mi,original,txt:'',content:'',settings:{},t:({image:'图片',video:'视频',audio:'音频',text:'文本'})[k]}))
   doc.notes=[]
  }
  return send({...item,...display(id,owns),editor:admin?raw.editor:undefined,hints,issues,jobs,adaptedJobs,unlocked:Number(owns)})
 }
 check(!admin)
 if(body.action==='like'){
  if(body.value===true)await run('INSERT OR IGNORE INTO gallery_likes VALUES(?,?)',user,id).run()
  else await run('DELETE FROM gallery_likes WHERE owner=? AND template=?',user,id).run()
  return send(true)
 }
 if(body.action==='unlock'){
  check(rights.unlock,rights.unlockReason,403)
  if(owns)return send({charged:0})
  check(body.price===rights.price&&body.revision===raw.revision,conflict,409)
  return send(await unlock(env,user,id,raw.revision,{version:rules.version,modulesVersion:rules.modulesVersion}))
 }
 check(rights.use,rights.useReason,403)
 check((body.action==='copy'||body.action==='append')&&owns,'请先解锁模板',403)
 check(body.revision===raw.revision,conflict,409)
 if(body.action==='append')return send(await appendBoard(env,user,item,body.adapt===true,body.target,body.boardRevision))
 return send(await copyBoard(env,user,item,body.adapt===true))
}

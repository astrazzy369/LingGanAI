import {naturalAudio} from '../core.mjs'
import {boardInput} from '../board-input.mjs'
import {randomUUID} from 'node:crypto'
import {readFile,writeFile} from 'node:fs/promises'
import {join} from 'node:path'
import {createCanvas,loadImage} from '@napi-rs/canvas'
import {check,sizes} from '../core.mjs'
import {collectVideo} from './video.mjs'
import {produce} from './board-media.mjs'
import {order} from '../workflows.mjs'
import {evaluate} from './board-private.mjs'
import {modes,isJob,kinds} from '../fusion.mjs'
import {hash} from './contract.mjs'

export function canvases({db,row,sql,dir,asset,modelFor}){
 db.exec(`CREATE TABLE IF NOT EXISTS boards(id TEXT PRIMARY KEY,owner TEXT,doc TEXT,updated INTEGER);
 CREATE TABLE IF NOT EXISTS edits(key TEXT PRIMARY KEY,owner TEXT,model TEXT,status TEXT,file TEXT,request TEXT,usage TEXT,created INTEGER);
 CREATE TABLE IF NOT EXISTS outputs(board TEXT,target TEXT,spec TEXT,job TEXT,PRIMARY KEY(board,target,spec));
 CREATE TABLE IF NOT EXISTS replies(job TEXT PRIMARY KEY,text TEXT,profile TEXT);
 CREATE TABLE IF NOT EXISTS pipelines(board TEXT PRIMARY KEY,owner TEXT,status TEXT,progress INTEGER,total INTEGER,detail TEXT);
 UPDATE pipelines SET status='stopped',detail='服务重启，请核对记录后继续' WHERE status IN ('running','stopping');
 UPDATE edits SET status='unknown' WHERE status='pending';`)
 const list=o=>db.prepare("SELECT id,json_extract(doc,'$.name') name FROM boards WHERE owner=? ORDER BY updated DESC").all(o)
 function read(o,id){
  const r=row('SELECT doc FROM boards WHERE id=? AND owner=?',id,o)
  check(r,'请重新选择画布',404)
  const results=db.prepare('SELECT a.target,a.spec,e.model,e.status,e.file,e.request,e.created,(SELECT text FROM replies WHERE job=e.key) text FROM outputs a JOIN edits e ON e.key=a.job WHERE a.board=? AND e.owner=? ORDER BY e.created DESC').all(id,o).map(r=>({...r,spec:JSON.parse(r.spec)}))
  return {...JSON.parse(r.doc),results,pipeline:row('SELECT status,progress,total,detail FROM pipelines WHERE board=? AND owner=?',id,o)}
 }
 const checkImage=(o,file)=>{
  asset(o,file)
  check(/\.(jpg|png)$/.test(file),'仅支持图片素材')
 }
 function save(o,b){
  const doc=boardInput(b,f=>checkImage(o,f),randomUUID)
  check(!doc.nodes.some(n=>n.media||n.type==='video'&&(!['wenxi','wuxi'].includes(n.model)||n.inputs.length!==1||n.refs.length||n.execution||n.seconds!==5||n.ratio!=='3:4'||n.resolution==='720p')),'多素材或自定义视频参数请切换到集成画布')
  if(b.id){
   const old=read(o,b.id)
   check(old.revision===b.revision,'画布已在其他窗口修改，请另存副本或刷新',409)
   doc.revision=old.revision+1
   sql('UPDATE boards SET doc=?,updated=? WHERE id=? AND owner=?',JSON.stringify(doc),Date.now(),doc.id,o)
  }else sql('INSERT INTO boards VALUES(?,?,?,?)',doc.id,o,JSON.stringify(doc),Date.now())
  return read(o,doc.id)
 }


 const provider=(o,n)=>n.type==='video'?null:modelFor(o)
 const purpose=n=>n.type==='video'?'video':n.type==='mix'&&!n.inputs.length?'image_generation':['mix','paint'].includes(n.type)?'image_edit':n.inputs.length?'vision':'text'
 const modelName=(api,n)=>api?.approval?api.models[purpose(n)]:n.type==='video'?purpose(n):['mix','paint'].includes(n.type)?api?.models.image_edit:api?.models.text
 async function prepare(o,p,n,api){
  const {spec,issue}=evaluate(p.nodes,p.results)[n.id]
  check(!issue,issue)
  const sources=await Promise.all(spec.files.map(async f=>{
   checkImage(o,f)
   const bytes=await readFile(join(dir,f))
   if(f.endsWith('.jpg'))return bytes
   const img=await loadImage(bytes),c=createCanvas(img.width,img.height)
   c.getContext('2d').drawImage(img,0,0)
   return c.encode('jpeg',98)
  }))
  check(new Set(sources.map(hash)).size===sources.length,'请为不同位置选择不同图片')
  const model=modelName(api,n)
  const key=hash(JSON.stringify([o,model,{...spec,files:sources.map(hash)}]))
  return {o,key,api,model,spec,sources,id:p.id,target:n.id}
 }
 async function render({o,key,api,model,spec,sources},task){
  let reply,file=null
  try{
   if(spec.kind==='video'){
    if(!task){
     const image=await api.upload(sources[0])
     task=await api.submit({...spec,model,key,image,prompt:'<Picture 1> Keep subject identity, geometry and colors. No text or watermark. '+spec.prompt+(spec.dialogue?'':naturalAudio)})
     check(typeof task==='string'&&/^[a-zA-Z0-9_-]{1,180}$/.test(task))
     sql('UPDATE edits SET request=? WHERE key=?',task,key)
    }
    file=key+'.mp4'
    await collectVideo(api,task,join(dir,file),info=>sql('UPDATE edits SET usage=? WHERE key=?',JSON.stringify({amount:info.amount,currency:info.currency}),key),()=>sql("UPDATE edits SET status='failed' WHERE key=?",key))
   }else{
    reply=await produce(api,spec,sources,key)
    if(reply.text)sql('UPDATE replies SET text=? WHERE job=?',reply.text,key)
    else{
     file=randomUUID()+(spec.kind==='paint'?'.png':'.jpg')
     await writeFile(join(dir,file),reply.bytes)
    }
    sql('UPDATE edits SET request=?,usage=? WHERE key=?',reply.providerRequestId||null,JSON.stringify(reply.usage||null),key)
   }
   if(file)sql('INSERT INTO assets VALUES(?,?)',file,o)
   sql("UPDATE edits SET status='complete',file=? WHERE key=?",file,key)
   return true
  }catch(e){
   if(e.notSent&&!task){
    sql('DELETE FROM outputs WHERE job=?',key)
    sql('DELETE FROM replies WHERE job=?',key)
    sql("DELETE FROM edits WHERE key=? AND owner=? AND status='pending'",key,o)
    return {blocked:e.message}
   }
   sql("UPDATE edits SET status='unknown',request=COALESCE(request,?) WHERE key=? AND status='pending'",reply?.providerRequestId||e.providerRequestId||null,key)
   return false
  }
 }
 function bind(job){
  sql('INSERT OR REPLACE INTO outputs VALUES(?,?,?,?)',job.id,job.target,JSON.stringify(job.spec),job.key)
 }
 function claim(job,resume=false){
  const {o,key,api,model}=job
  const old=row('SELECT status,request FROM edits WHERE key=?',key)
  if(old){
   bind(job)
   if(resume&&old.status==='unknown'&&old.request&&job.spec.kind==='video'){
    check(api&&row('SELECT profile FROM replies WHERE job=?',key)?.profile===api.profile,'请使用原视频绑定')
    sql("UPDATE edits SET status='pending' WHERE key=?",key)
    return render(job,old.request)
   }
   return Promise.resolve(old.status==='complete')
  }
  db.exec('BEGIN IMMEDIATE')
  try{
   sql("INSERT INTO edits VALUES(?,?,?,'pending',NULL,NULL,NULL,?)",key,o,model,Date.now())
   sql('INSERT INTO replies VALUES(?,NULL,?)',key,api.profile||null)
   bind(job)
   db.exec('COMMIT')
  }catch(e){db.exec('ROLLBACK');throw e}
  return render(job)
 }
 async function run(o,b){
  const {id,target}=b,p=read(o,id)
  check(p.revision===b.revision,'画布已变化，请刷新后重试',409)
  const n=p.nodes.find(n=>n.id===target)
  check(n&&isJob(n.type),'请选择生成节点')
  const api=provider(o,n)
  const job=await prepare(o,p,n,api)
  const {key,model,sources}=job
  const token=hash(JSON.stringify([key,id,p.revision,target,api?.approval||api?.profile]))
  const now=read(o,id)
  check(now.revision===p.revision,'画布已变化，请重新核对',409)
  check(!['running','stopping'].includes(now.pipeline?.status),'工作流正在运行')
  if(row('SELECT status FROM edits WHERE key=?',key)){
   void claim(job,b.resume===true)
   return {cached:true,board:read(o,id)}
  }
  check(!b.resume,'未找到原任务，未重新提交')
  check(api&&model,'请先绑定对应的云端模型')
  check(!now.results.some(r=>r.target===target&&r.status==='pending'),'该节点正在生成，请等待完成')
  if(!b.confirm)return {token,model,purpose:purpose(n),resolution:n.resolution,count:1,images:sources.length}
  check(b.confirm===token&&b.allowCloud===1,'计划已变更，请重新确认',409)
  void claim(job).then(result=>{
   if(result?.blocked)sql("INSERT OR REPLACE INTO pipelines VALUES(?,?,'stopped',0,1,?)",p.id,o,result.blocked)
  })
  return {board:read(o,id)}
 }
 function update(id,status,progress,detail){
  sql('UPDATE pipelines SET status=?,progress=?,detail=? WHERE board=?',status,progress,detail,id)
 }
 async function execute(o,p,steps){
  let i=0
  try{
   for(const {node,api} of steps){
    const current=read(o,p.id)
    if(current.pipeline.status!=='running'||current.revision!==p.revision||provider(o,node)!==api)break
    update(p.id,'running',i,node.label||kinds[node.type])
    const job=await prepare(o,current,node,api)
    const latest=read(o,p.id)
    if(latest.pipeline.status!=='running'||latest.revision!==p.revision||provider(o,node)!==api)break
    const result=await claim(job)
    if(result?.blocked)return update(p.id,'stopped',i,result.blocked)
    if(!result)return update(p.id,'stopped',i,'请先核对当前节点的生成记录，后续未提交')
    i++
   }
   update(p.id,i===steps.length?'complete':'stopped',i,i===steps.length?'已完成':'已停止或画布发生变化，后续未提交')
  }catch(e){update(p.id,'stopped',i,e.code===400?e.message:'工作流已暂停，请核对记录')}
 }
 function pipeline(o,b){
  const p=read(o,b.id)
  if(b.stop){
   sql("UPDATE pipelines SET status='stopping',detail='当前节点结束后停止' WHERE board=? AND owner=? AND status='running'",b.id,o)
   return {board:read(o,p.id)}
  }
  check(p.revision===b.revision,'画布已变化，请重新核对',409)
  check(!['running','stopping'].includes(p.pipeline?.status)&&!p.results.some(r=>r.status==='pending'),'请等待当前任务完成')
  const values=evaluate(p.nodes,p.results)
  const targets=b.targets||p.nodes.filter(n=>isJob(n.type)&&n.type!=='agent').map(n=>n.id)
  check(Array.isArray(targets)&&targets.length&&targets.length<=500,'请先添加生成节点')
  let chain
  try{chain=order(p.nodes,targets)}catch(e){check(false,e.message)}
  const steps=[],summary=[]
  for(const node of chain){
   const v=values[node.id]
   if(!isJob(node.type)){
    check(!v.issue||v.issue==='等待上游文字',v.issue)
    continue
   }
   if(v.hit?.status==='complete')continue
   check(!v.hit,'存在未确认或失败节点，请先核对记录')
   check(!v.issue||v.issue.startsWith('等待'),v.issue)
   if(node.type==='paint')check(node.strokes.length,'请先涂抹重绘区域')
   const api=provider(o,node),model=modelName(api,node)
   check(api&&model,'请先绑定所需模型 · '+purpose(node))
   steps.push({node,api})
   summary.push({id:node.id,name:node.label||kinds[node.type],kind:node.type,purpose:purpose(node),model,group:node.group,resolution:node.resolution})
  }
  const count=steps.length
  const token=hash(JSON.stringify([o,p.id,p.revision,summary,steps.map(s=>s.api.approval||s.api.profile)]))
  if(!b.confirm)return {token,count,summary}
  check(count&&b.confirm===token&&b.allowCloud===count,'计划已变化，请重新确认',409)
  sql("INSERT OR REPLACE INTO pipelines VALUES(?,?,'running',0,?,'准备执行')",p.id,o,count)
  void execute(o,p,steps)
  return {board:read(o,p.id)}
 }
 return {save,read,list,run,pipeline}
}

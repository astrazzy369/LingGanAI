import {imageDimensions} from '../../providers/image-dimensions'
import {Zip,ZipPassThrough,strToU8} from 'fflate'
import {active,kind,types,labels,titleOf,asText,defaults,check,validate,validateBrand,validateMovie,projectIds,derived,renderedPhotos,sourceLimit} from '../../../commerce-lab/core.mjs'
import {inspection,visionId} from '../../../commerce-lab/ai/inspection.mjs'
import {workflowPlan} from '../../../commerce-lab/workflow-plan.mjs'
import {bindings,VideoPending} from './models.mjs'
import {database,storage,uid,unbase,musicFile} from './storage.mjs'
import {cloudJobs} from './ledger.mjs'
import {videoJobs} from './video.mjs'
import {scripts} from './script.mjs'
import {canvases} from './boards.mjs'
import {referenceIssues} from '../canvas-video'
import {studio} from './studio.mjs'
import {batches} from './batch.mjs'
import {playbooks} from './playbooks.mjs'

const own=(ob,k)=>Object.hasOwn(ob,k)
const binary=(data,mime)=>new Response(data,{headers:{'Content-Type':mime,'Cache-Control':'private, no-store'}})
export function workspace(env,actor,ref={},checkpoint){
 const o=actor.user
 const db=database(env.DB),{row,sql,all,stmt}=db
 const files=storage(env,o)
 const voice=env.COMMERCE_VOICE_ENABLED==='true'
 const models=bindings(env,actor)
 const boards=canvases(db,files,models,checkpoint,actor.limits)
 const hub=playbooks(db,boards.read,()=>actor.level)
 const jobs=cloudJobs(db,files,()=>models.cloud)
 const video=videoJobs(db,files,models.video)
 async function find(table,user,id){
  const r=await row('SELECT doc FROM commerce_'+table+' WHERE id=? AND owner=?',id,user)
  check(r,'记录不可用',404)
  return JSON.parse(r.doc)
 }
 const list=async table=>(await all('SELECT doc FROM commerce_'+table+' WHERE owner=? ORDER BY rowid DESC',o)).map(r=>JSON.parse(r.doc))
 const project=(user,id)=>find('projects',user,id)
 const planner=scripts(db,()=>models.cloud,files,async (u,p)=>(await project(u,p.id)).revision===p.revision)
 function projectWrite(p){
  const old=p.revision
  p.updated=Date.now();p.revision++
  if(!old)return stmt('INSERT INTO commerce_projects VALUES (?,?,?,?)',p.id,o,JSON.stringify(p),p.updated)
  // A stale update aborts the complete D1 batch, including associated run records.
  return stmt(`INSERT INTO commerce_projects VALUES (?,?,?,?)
    ON CONFLICT(id) DO UPDATE SET updated=excluded.updated,doc=CASE
     WHEN owner=excluded.owner AND json_extract(doc,'$.revision')=? THEN excluded.doc
     ELSE json('canvas_conflict') END`,p.id,o,JSON.stringify(p),p.updated,old)
 }
 async function persist(statements){
  try{await db.batch(statements)}catch(e){
   if(/malformed JSON|UNIQUE constraint/i.test(e.message))check(false,'项目已在其他窗口更新，请重新加载',409)
   throw e
  }
 }
 async function store(p){await persist([projectWrite(p)]);return p}
 async function commitRuns(items,extra=[]){
  const statements=[]
  for(const [p,r] of items){
   statements.push(stmt('INSERT INTO commerce_runs VALUES(?,?,?,?,?)',r.id,o,p.id,p.revision,JSON.stringify(r)))
   p.running=r.id;p.state='running';p.stop=false
   statements.push(projectWrite(p))
  }
  ref.runs=items.map(([,r])=>r.id)
  await persist([...statements,...extra,...(checkpoint?[checkpoint()]:[])])
 }
 const library=studio(db,commitRuns)
 const batch=batches(db,files,project,jobs,commitRuns,voice)
 async function quote(p,b){
  const q=await jobs.quote(o,p,b.scope,b.target,b.edit)
  const mix=b.edit?.mix
  if(mix?.voice)check(voice,'当前服务尚未启用配音')
  if(mix?.soundMode==='upload')check(await files.exists(musicFile(p.id,mix.voiceTrack)),'请重新上传配音')
  if(mix?.music==='upload')check(await files.exists(musicFile(p.id,mix.track)),'请重新导入音乐')
  return video.quote(o,p,q)
 }
 function deliverable(p,id){
   const v=active(p,id)
   check(v&&v.decision!=='rejected','所选图片已排除，请更换版本或取消勾选')
   for(const [k,f] of Object.entries(v.refs||{})){
     check(!p.slots[k]?.versions.some(v=>v.file===f&&v.decision==='rejected'),titleOf(id)+' 正在使用已排除的主图，请更换或取消选择')
   }
   return v
 }
 function snapshot(o,p,b){
   check(Array.isArray(b.order)&&b.order.length&&b.order.length<=40&&new Set(b.order).size===b.order.length,'请选择有效成品')
   const items=b.order.map(id=>{
     check(typeof id==='string'&&own(p.slots,id)&&active(p,id),'成品不可用')
     const {file,note,cover}=deliverable(p,id)
     return {id,title:titleOf(id),version:p.slots[id].current+1,file,note,cover}
   })
   return {id:uid(),project:p.id,name:p.name,at:Date.now(),items,order:b.order}
 }

 function archive(s){
  async function* generate(){
    const out=[]
    const zip=new Zip((err,bytes)=>{if(err)throw err;out.push(bytes)})
    const counts={},manifest=[]
    async function* add(name,file,text){
     const entry=new ZipPassThrough(name)
     zip.add(entry)
     if(file){
      const r=await files.file(new Request('https://local/?download'),o,file)
      const reader=r.body.getReader()
      try{
       for(;;){
        const {done,value}=await reader.read()
        if(done)break
        entry.push(value)
        yield* out.splice(0)
       }
      }finally{await reader.cancel().catch(()=>{})}
     }
     entry.push(strToU8(text||''),true)
     yield* out.splice(0)
    }
    for(const item of s.items){
     const t=kind(item.id),prefix=String(types.indexOf(t)+1).padStart(2,'0')+'_'+labels[t]+'/'
     const seq=counts[t]=(counts[t]||0)+1
     const name=prefix+String(seq).padStart(2,'0')+'_v'+item.version
     manifest.push({original:item.id,version:item.version,name})
     if(item.note){
      yield* add(prefix+'全文.txt',null,asText(item.note))
      yield* add(prefix+'标题正文.txt',null,item.note.title+'\n\n'+item.note.body)
      yield* add(prefix+'推荐话题.txt',null,item.note.tags)
     }else{
      yield* add(name+item.file.slice(item.file.lastIndexOf('.')),item.file)
      if(item.cover)yield* add(name+(t==='movie'?'_封面':'_底图')+item.cover.slice(item.cover.lastIndexOf('.')),item.cover)
     }
    }
    yield* add('清单.json',null,JSON.stringify(manifest,null,2))
    zip.end()
    yield* out
  }
  const it=generate()
  const stream=new ReadableStream({
   async pull(controller){
    const {done,value}=await it.next()
    if(done)controller.close()
    else controller.enqueue(value)
   },
   async cancel(){await it.return()}
  })
  return new Response(stream,{headers:{'Content-Type':'application/zip','Content-Disposition':'attachment;filename="commerce.zip"','Cache-Control':'private, no-store'}})
 }
 async function get(path,req){
  const [prefix,id,action]=path.split('/')
  if(path==='api/reference'){
   const file=new URL(req.url).searchParams.get('file')
   check(file&&/\.(mp4|mp3)$/.test(file),'请选择参考视频或音频')
   await files.asset(o,file)
   check(await files.size(file)<=32*1024**2,'画布参考视频不能超过 32 MiB')
   return referenceIssues(file.slice(-3),await files.bytes(file))
  }
  if(prefix==='gift'){
   const r=await row('SELECT owner,doc FROM commerce_snapshots WHERE id=?',id)
   const s=r&&JSON.parse(r.doc)
   check(s?.expires>Date.now()&&!s.revoked,'链接已过期或已撤销',410)
   if(!action)return {items:s.items,name:s.name,expires:s.expires}
   check(s.items.some(i=>i.file===action||i.cover===action),'文件不在清单',404)
   return files.file(req,r.owner,action)
  }
  check(o,'请重新登录',401)
  if(prefix==='file')return files.file(req,o,id)
  if(id==='hub')return hub.list(o)
  if(id==='boards')return action?boards.read(o,action):boards.list(o)
  if(id==='library')return library.list(o)
  if(id==='flow-cover'||id==='cover'){
   const record=await (id==='flow-cover'?hub:library).cover(o,action)
   return files.file(req,record.owner,record.cover)
  }
  if(id==='projects')return project(o,action)
  if(id==='archive')return archive(await find('snapshots',o,action))
  if(id==='init'){
   const [brands,batches,catalog,projects,snapshots,runs,videos,plans,steps]=await Promise.all([
    ...['brands','batches','catalog','projects','snapshots','runs'].map(list),video.receipts(o),planner.receipts(o),jobs.receipts(o)])
   return {origin:true,pricing:actor.models,hasSample:false,brands,batches,catalog,projects,snapshots,runs,
    videoBound:!!models.video,videoRecords:videos.map(({amount,currency,...receipt})=>receipt),models:models.cloud?.models||null,voiceReady:voice,
    cloudRecords:[...plans,...steps].sort((a,b)=>b.at-a.at)}
  }
  check(false,'接口不存在',404)
 }
 async function post(path,b){
  check(o&&b&&typeof b==='object'&&!Array.isArray(b))
  const id=path.slice(4)
  if(id==='silent-video'){
   check(typeof b.file==='string'&&b.file.endsWith('.mp4'),'请选择视频')
   await files.asset(o,b.file)
   return binary((await files.native('silent',{file:b.file},[b.file])).bytes,'video/mp4')
  }
  if(id==='hub')return hub.manage(o,b)
  if(id==='boards')return boards.save(o,b)
  if(id==='pipeline')return boards.pipeline(o,b,ref)
  if(id==='compose')return boards.run(o,b,ref)
  if(id==='library')return library.manage(o,b)
  if(id==='batch-quote'||id==='batch-start')return batch(o,b,id==='batch-start')
  if(id==='upload'&&b.reference===true){
   check(typeof b.data==='string'&&/^data:(video\/mp4|audio\/mpeg|audio\/mp3);base64,/.test(b.data),'请选择 MP4 或 MP3')
   const data=unbase(b.data.split(',')[1]),movie=b.data.startsWith('data:video/')
   check(data.length>16&&data.length<=8*1024**2&&(movie?String.fromCharCode(...data.slice(4,8))==='ftyp':
    String.fromCharCode(...data.slice(0,3))==='ID3'||data[0]===255&&(data[1]&224)===224),'仅支持 8 MiB 内的 MP4 或 MP3')
   return {file:await files.put(uid()+(movie?'.mp4':'.mp3'),data,true)}
  }
  if(id==='upload'||id==='logo'){
   check(typeof b.data==='string'&&/^data:image\/(png|jpeg|webp);base64,/.test(b.data),'请上传 PNG、JPG 或 WebP')
   if(b.prepared===true){
    const logo=id==='logo',mime=logo?'image/png':'image/jpeg',limit=logo?512:2400
    const data=unbase(b.data.split(',')[1])
    const dim=imageDimensions(data,mime)
    const valid=logo?[137,80,78,71,13,10,26,10].every((v,i)=>v===data[i])&&data.length>=45&&
     String.fromCharCode(...data.slice(-8,-4))==='IEND':data[0]===255&&data[1]===216&&data.at(-2)===255&&data.at(-1)===217
    check(b.data.startsWith('data:'+mime+';')&&valid&&dim&&Math.max(dim.width,dim.height)<=limit&&data.length<=8*1024*1024,'图片格式或尺寸不符合要求')
    return {file:await files.put(uid()+(logo?'.logo.png':'.jpg'),data,true)}
   }
   const img=id==='logo'?await files.native('logo',{},[],{'input.bin':unbase(b.data.split(',')[1])}):await files.native('upload',{data:b.data})
   await files.put(img.value.file,img.bytes,true)
   return img.value
  }
   if(id==='brand'){
     if(b.remove){await sql('DELETE FROM commerce_brands WHERE id=? AND owner=?',b.remove,o);return list('brands')}
     const v=b.brand
     validateBrand(v)
     if(v.logo)await files.asset(o,v.logo)
     check(v.name.trim()&&JSON.stringify(v).length<1024,'请填写品牌名称')
     if(v.id)await find('brands',o,v.id)
     else v.id=uid()
     await sql('INSERT INTO commerce_brands VALUES(?,?,?) ON CONFLICT(id) DO UPDATE SET doc=excluded.doc WHERE owner=excluded.owner',v.id,o,JSON.stringify(v))
     return list('brands')
   }
   if(id==='catalog'){
     const p=await project(o,b.id)
     const {name,sku,facts,price,sources,mapping,identity}=p.config
     check(name.trim()&&sku.trim()&&p.config.confirmed,'请先核对资料，再存入档案')
     const v={id:uid(),name,sku,facts,price,sources,mapping,identity,at:Date.now()}
     await sql('INSERT INTO commerce_catalog VALUES(?,?,?)',v.id,o,JSON.stringify(v))
     return v
   }
   if(id==='new'){
     const config=b.config||defaults()
     validate(config);for(const f of config.sources)await files.asset(o,f)
     const p={id:uid(),name:String(b.name||'珍珠项链 · 冬季上新').slice(0,60),revision:0,config,slots:{},order:[],errors:{},state:'draft'}
     return store(p)
   }
   if(id==='revoke'){
     const s=await find('snapshots',o,b.id)
     s.revoked=true;await sql("UPDATE commerce_snapshots SET doc=? WHERE owner=? AND id=?",JSON.stringify(s),o,s.id);return s
   }
   const p=await project(o,b.id)
   if(b.edit?.mix?.brand?.logo)await files.asset(o,b.edit.mix.brand.logo)
   if(id==='start'){
     const old=await row('SELECT doc FROM commerce_runs WHERE project=? AND revision=? AND owner=?',p.id,b.revision,o)
     if(old){
       check(JSON.parse(old.doc).key===b.key,'项目已变更，请重新核对',409)
       return p
     }
   }
   if(id==='stop'&&p.running){p.stop=true;return store(p)}
   check(!p.running,'项目仍在处理，请稍候',409)
   check(p.revision===b.revision,'项目已在其他窗口更新，当前修改仍保留，可另存副本',409)

   switch(id){
    case 'save':
     check(p.state==='draft','本项目输入已锁定，请复制为新项目')
     validate(b.config,true)
     for(const f of b.config.sources)await files.asset(o,f)
     if(JSON.stringify(p.config.sources)!==JSON.stringify(b.config.sources)){delete p.analysis;delete p.errors.analyze}
     p.config=b.config;p.name=String(b.name||'未命名商品').slice(0,60);break
    case 'quote':return quote(p,b)
    case 'start':{
     const q=await quote(p,b)
     if(q.video?.count)check(b.allowVideo===q.video.count,'请确认本次新增视频任务数')
     check(typeof b.key==='string'&&b.key.length===36&&b.accepted===JSON.stringify(q),'请重新核对本次清单')
     if(q.cloud?.count)check(b.allowCloud===q.cloud.count,'请确认本次云端提交次数')
     const r={id:uid(),key:b.key,project:p.id,plan:q,at:Date.now(),previous:p.state,completed:[],errors:{},state:'running'}
     await commitRuns([[p,r]])
     return p
    }
    case 'save-flow':return library.save(o,p,b)
    case 'run-flow':return library.start(o,p,b)
    case 'script':return planner.plan(o,p,b)
    case 'music':{
     const result=await files.native('music',{id:p.id,data:b.data})
     await files.put(musicFile(p.id,result.value.track),result.bytes)
     return result.value
    }
    case 'listen':{
     validateMovie(p,b.edit)
     check(kind(b.target||'')==='movie'&&own(p.slots,b.target),'请选择宣传视频')
     const mix=b.edit.mix
     const videos=!mix?.voice&&(!mix?.soundMode||mix.soundMode==='original')?await video.preview(o,p,b.target,b.edit):{}
     return binary((await files.native('listen',{id:p.id,edit:b.edit,videos},[...files.tracks(p.id,mix),...Object.values(videos)])).bytes,'audio/mp4')
    }
    case 'movie-preview':{
     check(typeof b.target==='string'&&kind(b.target)==='movie'&&own(p.slots,b.target),'请选择宣传视频')
     validateMovie(p,b.edit)
     const videos=await video.preview(o,p,b.target,b.edit)
     return binary((await files.render(p,b.target,{scope:'edit',edit:b.edit},{videos},true)).bytes,'video/mp4')
    }
    case 'preview':{
     check(typeof b.target==='string'&&kind(b.target)==='detail'&&own(p.slots,b.target)&&b.edit,'请选择详情屏')
     return {preview:(await files.render(p,b.target,{scope:'edit',edit:b.edit},null,true)).value.file}
    }
     case 'review':{
       const slot=own(p.slots,b.target)&&p.slots[b.target]
       check(slot&&kind(b.target)==='image'&&Number.isInteger(b.version)&&slot.versions[b.version])
       check(['accepted','rejected','pending'].includes(b.decision))
       slot.versions[b.version].decision=b.decision
       break
     }
     case 'select':
       check(own(p.slots,b.target)&&Number.isInteger(b.version)&&p.slots[b.target].versions[b.version])
       check(p.slots[b.target].versions[b.version].decision!=='rejected','此版本已排除，请先核对')
       if(p.wiring)delete p.wiring[b.target]
       p.slots[b.target].current=b.version;break
     case 'order':
       check(Array.isArray(b.order)&&new Set(b.order).size===b.order.length&&b.order.every(k=>own(p.slots,k)))
       p.order=b.order;break
     case 'graph':{
       const allowed=new Set([...projectIds(p),'product','delivery'])
       check(b.layout&&typeof b.layout==='object'&&JSON.stringify(b.layout).length<24000)
       for(const [key,pos] of Object.entries(b.layout)){
         check(allowed.has(key)&&[pos?.x,pos?.y].every(v=>Number.isFinite(v)&&Math.abs(v)<1e6),'节点位置无效')
       }
       p.graph=b.layout
       if(b.wiring){
         const next={}
         for(const [key,photos] of Object.entries(b.wiring)){
           check(allowed.has(key)&&derived(key)&&active(p,key)&&Array.isArray(photos),'仅可连接本项目已有的衍生成品')
           const current=renderedPhotos(p,key)
           check(photos.length===current.length&&photos.every(n=>n===null||Number.isInteger(n)&&n>=1&&n<=sourceLimit(p)&&(!p.config.counts[0]||active(p,'image-'+n)?.file)),'请选择可用的商品图')
           if(photos.some((n,i)=>n!==current[i]))next[key]=photos
         }
         p.wiring=next
       }
       break
     }
     case 'branch':{
       const k=b.target
       check(typeof k==='string'&&own(p.slots,k)&&(derived(k)||kind(k)==='note'),'请选择现有详情、海报、实况或视频')
       p.branches??={}
       if(b.remove===true){
         check(own(p.branches,k),'仅可删除自己创建的分支')
         delete p.slots[k];delete p.branches[k];delete p.errors[k]
         if(p.wiring)delete p.wiring[k]
         if(p.graph)delete p.graph[k]
         p.order=p.order.filter(id=>id!==k)
       }else{
         check(projectIds(p).length<40,'每个项目最多 40 项')
         const seq=(p.branchSequence||0)+1
         const key=kind(k)+'-'+(100+seq)
         p.branchSequence=seq
         p.branches[key]={from:k,origin:p.branches[k]?.origin??k,square:active(p,k).square??(k==='poster-2')}
         const v=structuredClone(active(p,k))
         if(derived(k))v.photos=renderedPhotos(p,k)
         if(kind(k)==='detail')v.layout.photo=v.photos[0]
         p.slots[key]={current:0,versions:[v]}
         if(p.graph?.[k])p.graph[key]={x:p.graph[k].x,y:Math.max(...Object.values(p.graph).map(n=>n.y))+107}
       }
       break
     }
     case 'snapshot':{
       const snap=snapshot(o,p,b)
       if(b.share){
         const old=(await list('snapshots')).find(s=>s.project===p.id&&s.expires>Date.now()&&!s.revoked&&JSON.stringify(s.items)===JSON.stringify(snap.items))
         if(old)return old
         snap.expires=Date.now()+86400000
       }
       await sql("INSERT INTO commerce_snapshots VALUES(?,?,?)",snap.id,o,JSON.stringify(snap));return snap
     }

    case 'long':{
     const names=p.order.filter(k=>kind(k)==='detail').map(k=>deliverable(p,k).file)
     check(names.length,'请勾选详情屏')
     const data=await files.native('long',{files:names},names)
     await files.put(data.value.file,data.bytes,true)
     return data.value
    }
    default:check(false,'接口不存在',404)
   }
   return store(p)
 }
 async function advance(done,stop){
  if(ref.pipeline||ref.board)return boards.advance(o,ref,done,stop)
  if(!ref.runs?.length)return {state:'done',label:'画布制作完成',total:1,done:1,failed:0}
  const records=await all("SELECT doc FROM commerce_runs WHERE owner=? AND id IN (SELECT value FROM json_each(?)) ORDER BY rowid",o,JSON.stringify(ref.runs))
  check(records.length===ref.runs.length,'原任务不可用')
  const runs=records.map(r=>JSON.parse(r.doc))
  const run=runs.find(r=>r.state==='running')
  if(run){
   let p=await project(o,run.project)
   check(p.running===run.id,'画布已更改，请核对原任务')
   const id=run.plan.list.find(k=>!run.completed.includes(k)&&!own(run.errors,k))
   if(!stop&&!p.stop&&id){
    try{
     p.processing=id
     await store(p)
     const film=kind(id)==='movie'&&run.plan.film
     const step=run.plan.flow?.[id]
     const result=step||film?{}:kind(id)==='movie'?{videos:await video.execute(o,p,id,run)}:await jobs.execute(o,p,id,run)
     if(visionId(id)){
      if(id==='analyze')p.analysis=result
      else{const {target,version}=inspection(id);p.slots[target].versions[version].inspection=result}
     }else{
      const inputs=film?[...p.config.sources,...Object.keys(p.slots).filter(k=>kind(k)==='image').map(k=>active(p,k)?.file)]:[]
      const plan=step?workflowPlan(p,step):film?{scope:'film',edit:(await files.native('film',{p,options:film},inputs)).value}:run.plan
      const v=await files.render(p,id,plan,result)
      if(film)v.film=film
      const slot=p.slots[id]??={versions:[],current:-1}
      slot.versions.push(v)
      if(slot.current<0||run.plan.scope!=='redo')slot.current=slot.versions.length-1
      if(['sync','relink'].includes(run.plan.scope)&&p.wiring)delete p.wiring[id]
      if(!step&&!p.order.includes(id)&&slot.versions.length===1)p.order.push(id)
      if(['detail','poster','note'].includes(kind(id)))p.copyReady=true
     }
     run.completed.push(id)
     delete p.errors[id]
    }catch(e){
     if(e instanceof VideoPending)return {state:'running',done,failed:0,total:runs.reduce((a,r)=>a+r.plan.list.length,0),label:e.message,delay:5}
     const message=Number.isInteger(e.code)?e.message:'画布处理未完成，请核对原记录'
     p.errors[id]=message;run.errors[id]=message
    }
    const latest=await project(o,p.id)
    check(latest.running===p.running,'画布任务已变更')
    p.stop=latest.stop;p.revision=latest.revision
   }
   const failures=Object.keys(run.errors).length
   if(stop||p.stop||run.completed.length+failures>=run.plan.list.length||failures&&run.plan.cloud){
    run.state=stop||p.stop?'stopped':failures?'partial':'done'
    p.state=run.state==='done'&&run.plan.scope==='sample'?'sample':run.state
    if(['flow','edit','redo','sync','analyze','inspect','design','relink'].includes(run.plan.scope))p.state=run.previous
    p.running=null;p.processing=null;p.stop=false
   }
   await persist([stmt('UPDATE commerce_runs SET doc=? WHERE id=? AND owner=?',JSON.stringify(run),run.id,o),projectWrite(p)])
  }
  const total=runs.reduce((a,r)=>a+r.plan.list.length,0)
  const completed=runs.reduce((a,r)=>a+r.completed.length,0)
  const failed=runs.reduce((a,r)=>a+Object.keys(r.errors).length,0)
  const state=runs.some(r=>r.state==='running')?'running':stop||runs.some(r=>r.state==='stopped')?'stopped':failed?'failed':'done'
  return {total,done:completed,failed,state,label:state==='running'?'画布正在制作':state==='stopped'?'已停止':failed?'请核对画布未完成项':'画布制作完成',delay:0}
 }
 return {get,post,advance,boards}
}

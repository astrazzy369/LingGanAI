import {visionId,visionPrompt,visionResult,visionPlan,withInspections} from './vision.mjs'
import {readFile,writeFile,rename} from 'node:fs/promises'
import {existsSync} from 'node:fs'
import {join} from 'node:path'
import {createCanvas,loadImage} from '@napi-rs/canvas'
import {actionFor,checkCloud,hash,prompts,copyResult,sourceName} from './contract.mjs'
import {kind,index,check,plan} from '../core.mjs'
const sample=new URL('../public/assets/demo0.jpg',import.meta.url)
export function cloudJobs(db,dir,provider){
 db.exec(`CREATE TABLE IF NOT EXISTS cloud_steps (
 owner TEXT, project TEXT, action TEXT, cache_key TEXT PRIMARY KEY, model TEXT,
 original_run TEXT, status TEXT, provider_id TEXT, usage_json TEXT, created INTEGER, updated INTEGER, issue TEXT
 );
 CREATE TABLE IF NOT EXISTS cloud_profiles (project TEXT PRIMARY KEY, profile TEXT NOT NULL)
 `)
 const pinned=p=>db.prepare('SELECT profile FROM cloud_profiles WHERE project=?').get(p.id)?.profile
 const get=key=>db.prepare('SELECT * FROM cloud_steps WHERE cache_key=?').get(key)
 const receipt=(row)=>({action:row.action,status:row.status,model:row.model,requestId:row.provider_id,usage:JSON.parse(row.usage_json||'null'),at:row.created,issue:row.issue,amount:null})
 const receipts=o=>db.prepare('SELECT * FROM cloud_steps WHERE owner=? ORDER BY created DESC').all(o).map(r=>({...receipt(r),project:r.project,run:r.original_run}))
 function entry(o,p,id,scope){
   const action=actionFor(p.config,id,scope)
   if(!action)return
   let purpose=kind(action)==='image'||action==='sheet'?'image_edit':'text'
   const binding=typeof provider==='function'?provider(o):provider
   if(binding?.approval&&visionId(id))purpose='vision'
   const model=binding?.models[purpose]
   check(model,'未启用所需云端绑定，不能提交')
   check(!pinned(p)||pinned(p)===hash(binding.profile),'请重新连接此项目原来的模型绑定，未提交新请求')
   // Layout edits and display changes do not invalidate paid requests.
   const version=scope==='redo'&&!visionId(id)?p.slots[id].versions.length:0
   const identity=action==='analyze'?p.config.sources:p.config
   const key=hash(JSON.stringify([o,p.id,binding.profile,model,action,version,identity]))
   return {action,model,key,purpose,approval:binding.approval}
 }
 function quote(o,p,scope,target,edit){
   const vision=scope==='analyze'||scope==='inspect'
   const q=vision?visionPlan(p,scope,target,edit):withInspections(p,plan(p,scope,target,edit))
   if(!vision)checkCloud(p.config)
   if(!vision&&p.config.engine!=='cloud')return q
   const jobs=new Map()
   for(const id of q.list){
     const item=entry(o,p,id,scope)
     if(!item)continue
     const prev=get(item.key)
     check(!prev||prev.status==='complete'||existsSync(join(dir,item.key+'.result')),'已有未核对的云端请求，禁止重发，请核对制作记录')
     jobs.set(item.key,{...item,reuse:!!prev})
   }
   const steps=[...jobs.values()]
   if(steps.some(s=>!s.reuse)){
     const unresolved=db.prepare("SELECT cache_key FROM cloud_steps WHERE project=? AND owner=? AND status!='complete'").all(p.id,o)
     check(unresolved.every(r=>existsSync(join(dir,r.cache_key+'.result'))),'项目有未核对的云端请求，暂停新增付费调用')
   }
   return {...q,estimate:null,total:null,cloud:{steps,count:steps.filter(t=>!t.reuse).length}}
 }
 async function execute(o,p,id,run){
   if(!visionId(id)&&p.config.engine!=='cloud')return
   const scope=run.plan.scope
   const item=entry(o,p,id,scope)
   if(!item){
     if(id==='image-5'&&scope!=='redo'&&p.config.strategy==='sheet'){
       const file=sourceName(p.config,id)
       return {image:await readFile(file?join(dir,file):sample),source:'原图'}
     }
     return
   }
   const {key,purpose,action,model}=item
   const consent=run.plan.cloud?.steps.find(t=>t.key===key&&t.model===model)
   check(consent,'模型或计划已变更，未提交')
   const resultPath=join(dir,key+'.result')
   let row=get(key)
   if(!row){
     check(!consent.reuse,'历史结果缺失，未重发')
     const f=sourceName(p.config,id)
     const source=purpose==='image_edit'?await readFile(f?join(dir,f):sample):null
     const prompt=visionId(id)?await visionPrompt(dir,p,id):prompts(p.config,action)
     const t=Date.now()
     const current=typeof provider==='function'?provider(o):provider
     check(current&&key===entry(o,p,id,scope).key,'云端绑定已变化，请重新核对')
     db.prepare("INSERT OR IGNORE INTO cloud_profiles VALUES(?,?)").run(p.id,hash(current.profile))
     const claimed=db.prepare("INSERT OR IGNORE INTO cloud_steps VALUES(?,?,?,?,?,?,'submitted',NULL,NULL,?,?,NULL)").run(o,p.id,action,key,model,run.id,t,t)
     check(claimed.changes===1,'当前请求已在处理，请勿重复提交')
     try{
       const binding=typeof provider==='function'?provider(o):provider
       check(binding&&(!pinned(p)||pinned(p)===hash(binding.profile)),'模型已断开')
       const response=await binding.execute({operation:key,purpose,prompt,source,ratio:p.config.ratio,quality:kind(action)==='image'?p.config.quality:'standard'})
       check(typeof response.content==='string'&&response.content.length,'供应商未返回可读取的结果')
       const bytes=purpose!=='image_edit'?Buffer.from(response.content):Buffer.from(response.content,'base64')
       check(bytes.length>0&&bytes.length<20*1024*1024,'供应商文件异常')
       await writeFile(resultPath+'.part',bytes,{flag:'wx'})
       await rename(resultPath+'.part',resultPath)
       db.prepare("UPDATE cloud_steps SET status='complete',provider_id=?,usage_json=?,updated=? WHERE cache_key=?").run(response.providerRequestId||null,JSON.stringify(response.usage??null),Date.now(),key)
     }catch(e){
       if(e.notSent){
        db.prepare("DELETE FROM cloud_steps WHERE owner=? AND cache_key=? AND status='submitted'").run(o,key)
        check(false,e.message)
       }
       const code=typeof e.code==='string'&&/^[A-Z_0-9]{1,60}$/.test(e.code)?e.code:'REVIEW_REQUIRED'
       db.prepare("UPDATE cloud_steps SET status='review',issue=?,provider_id=?,updated=? WHERE cache_key=?").run(code,e.providerRequestId||null,Date.now(),key)
       check(false,'云端结果待核对（'+code+'），已暂停，不会自动重发')
     }
     row=get(key)
   }
   check(existsSync(resultPath),'云端调用已登记，未重复提交。请先核对供应商')
   const bytes=await readFile(resultPath)
   if(visionId(id))return {...visionResult(bytes.toString(),id),at:row.created,model}
   if(purpose==='text'){
     let data
     try{data=copyResult(bytes.toString(),p.config,action)}catch{check(false,'文案格式不完整，已保留原响应，请核对制作记录，无需重发')}
     return {text:data.note,layout:data[kind(id)]?.[action==='copy'?index(id)-1:0],source:model}
   }
   if(action!=='sheet')return {image:bytes,source:model}
   const sheet=await loadImage(bytes)
   const w=Math.floor(sheet.width/2),h=Math.floor(sheet.height/2),n=index(id)-1
   const canvas=createCanvas(w,h)
   canvas.getContext('2d').drawImage(sheet,(n%2)*w,Math.floor(n/2)*h,w,h,0,0,w,h)
   return {image:await canvas.encode('png'),source:model+' · 组合图 '+(n+1)}
 }
 return {quote,execute,receipts}
}

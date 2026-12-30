import {nodeRouteIssue} from '../../../commerce-lab/model-routing.mjs'
import {VideoPending} from './video-collect.mjs'
import {visionId,visionResult,visionPlan,withInspections,inspection} from '../../../commerce-lab/ai/inspection.mjs'
import {actionFor,checkCloud,prompts,copyResult,sourceName} from '../../../commerce-lab/ai/prompts.mjs'
import {kind,index,check,plan} from '../../../commerce-lab/core.mjs'
import {hash,encode,decode,unbase} from './storage.mjs'
export function cloudJobs({row:one,all,sql},files,provider){
 const pinned=async p=>(await one('SELECT profile FROM commerce_cloud_profiles WHERE project=?',p.id))?.profile
 const get=key=>one('SELECT * FROM commerce_cloud_steps WHERE cache_key=?',key)
 async function photo(f){
  if(f)return files.bytes(f)
  return files.demo()
 }
 async function visionPrompt(p,id){
  const names=[...p.config.sources],extra={}
  if(!names.length){
   extra['demo.jpg']=await files.demo()
   p={...p,config:{...p.config,sources:['demo.jpg']}}
  }
  if(id!=='analyze'){
   const {target,version}=inspection(id)
   names.push(p.slots[target].versions[version].file)
  }
  return (await files.native('vision',{p,id},names,extra)).value
 }
 const receipt=(row)=>({action:row.action,status:row.status,model:row.model,requestId:row.provider_id,usage:JSON.parse(row.usage_json||'null'),at:row.created,issue:row.issue,amount:null})
 const receipts=async o=>(await all('SELECT * FROM commerce_cloud_steps WHERE owner=? ORDER BY created DESC',o)).map(r=>({...receipt(r),project:r.project,run:r.original_run}))
 async function entry(o,p,id,scope){
   const action=actionFor(p.config,id,scope)
   if(!action)return
   let purpose=kind(action)==='image'||action==='sheet'?'image_edit':'text'
   const binding=typeof provider==='function'?provider(o):provider
   if(binding?.approval&&visionId(id))purpose='vision'
   const model=binding?.models[purpose]
   check(model,'未启用所需云端绑定，不能提交')
   if(purpose==='image_edit'&&binding.cfg){
    const quality=kind(action)==='image'?p.config.quality:'standard'
    const issue=nodeRouteIssue(binding.cfg,{type:'mix',inputs:[true]},{ratio:p.config.ratio,quality})
    check(!issue,issue)
   }
   const lock=await pinned(p)
   check(!lock||lock===hash(binding.profile),'请重新连接此项目原来的模型绑定，未提交新请求')
   // Layout edits and display changes do not invalidate paid requests.
   const version=scope==='redo'&&!visionId(id)?p.slots[id].versions.length:0
   const identity=action==='analyze'?p.config.sources:p.config
   const key=hash(JSON.stringify([o,p.id,binding.profile,model,action,version,identity]))
   return {action,model,key,purpose,approval:binding.approval}
 }
 async function quote(o,p,scope,target,edit){
   const vision=scope==='analyze'||scope==='inspect'
   const q=vision?visionPlan(p,scope,target,edit):withInspections(p,plan(p,scope,target,edit))
   if(!vision)checkCloud(p.config)
   if(!vision&&p.config.engine!=='cloud')return q
   const jobs=new Map()
   for(const id of q.list){
     const item=await entry(o,p,id,scope)
     if(!item)continue
     const prev=await get(item.key)
     check(!prev||prev.status==='complete'||await files.exists(item.key+'.result'),'已有未核对的云端请求，禁止重发，请核对制作记录')
     jobs.set(item.key,{...item,reuse:!!prev})
   }
   const steps=[...jobs.values()]
   if(steps.some(s=>!s.reuse)){
     const unresolved=await all("SELECT cache_key FROM commerce_cloud_steps WHERE project=? AND owner=? AND status!='complete'",p.id,o)
     for(const r of unresolved)check(await files.exists(r.cache_key+'.result'),'项目有未核对的云端请求，暂停新增付费调用')
   }
   return {...q,estimate:null,total:null,cloud:{steps,count:steps.filter(t=>!t.reuse).length}}
 }
 async function execute(o,p,id,run){
   if(!visionId(id)&&p.config.engine!=='cloud')return
   const scope=run.plan.scope
   const item=await entry(o,p,id,scope)
   if(!item){
     if(id==='image-5'&&scope!=='redo'&&p.config.strategy==='sheet'){
       const file=sourceName(p.config,id)
       return {image:await photo(file),source:'原图'}
     }
     return
   }
   const {key,purpose,action,model}=item
   const consent=run.plan.cloud?.steps.find(t=>t.key===key&&t.model===model)
   check(consent,'模型或计划已变更，未提交')
   const resultPath=key+'.result'
   let row=await get(key)
   if(!row){
     check(!consent.reuse,'历史结果缺失，未重发')
     const f=sourceName(p.config,id)
     const source=purpose==='image_edit'?await photo(f):null
     const prompt=visionId(id)?await visionPrompt(p,id):prompts(p.config,action)
     const t=Date.now()
     const current=typeof provider==='function'?provider(o):provider
     check(current&&key===(await entry(o,p,id,scope)).key,'云端绑定已变化，请重新核对')
     await sql("INSERT OR IGNORE INTO commerce_cloud_profiles VALUES(?,?)",p.id,hash(current.profile))
     const claimed=await sql("INSERT OR IGNORE INTO commerce_cloud_steps VALUES(?,?,?,?,?,?,'submitted',NULL,NULL,?,?,NULL)",o,p.id,action,key,model,run.id,t,t)
     check(claimed.changes===1,'当前请求已在处理，请勿重复提交')
     try{
       const binding=typeof provider==='function'?provider(o):provider
       check(binding&&(!await pinned(p)||await pinned(p)===hash(binding.profile)),'模型已断开')
       const response=await binding.execute({operation:key,purpose,prompt,source,ratio:p.config.ratio,quality:kind(action)==='image'?p.config.quality:'standard'})
       check(typeof response.content==='string'&&response.content.length,'供应商未返回可读取的结果')
       const bytes=purpose!=='image_edit'?encode(response.content):unbase(response.content)
       check(bytes.length>0&&bytes.length<20*1024*1024,'供应商文件异常')
       await files.put(resultPath,bytes)
       await sql("UPDATE commerce_cloud_steps SET status='complete',provider_id=?,usage_json=?,updated=? WHERE cache_key=?",response.providerRequestId||null,JSON.stringify(response.usage??null),Date.now(),key)
     }catch(e){
       if(e instanceof VideoPending)throw e
       if(e.notSent){
        await sql("DELETE FROM commerce_cloud_steps WHERE owner=? AND cache_key=? AND status='submitted'",o,key)
        check(false,e.message)
       }
       const code=typeof e.code==='string'&&/^[A-Z_0-9]{1,60}$/.test(e.code)?e.code:'REVIEW_REQUIRED'
       await sql("UPDATE commerce_cloud_steps SET status='review',issue=?,provider_id=?,updated=? WHERE cache_key=?",code,e.providerRequestId||null,Date.now(),key)
       check(false,'云端结果待核对（'+code+'），已暂停，不会自动重发')
     }
     row=await get(key)
   }
   if(purpose==='image_edit'&&!await files.exists(resultPath)){
     const binding=typeof provider==='function'?provider(o):provider
     const r=await binding.recoverImage(key)
     await sql("UPDATE commerce_cloud_steps SET status='complete',provider_id=?,usage_json=?,updated=?,issue=NULL WHERE owner=? AND cache_key=?",r.providerRequestId,JSON.stringify(r.usage),Date.now(),o,key)
   }
   check(await files.exists(resultPath),'云端调用已登记，未重复提交。请先核对供应商')
   const bytes=await files.bytes(resultPath)
   if(visionId(id))return {...visionResult(decode(bytes),id),at:row.created,model}
   if(purpose==='text'){
     let data
     try{data=copyResult(decode(bytes),p.config,action)}catch{check(false,'文案格式不完整，已保留原响应，请核对制作记录，无需重发')}
     return {text:data.note,layout:data[kind(id)]?.[action==='copy'?index(id)-1:0],source:model}
   }
   if(action!=='sheet')return {image:bytes,source:model}
   const n=index(id)-1
   const image=(await files.native('sheet',{n},[],{'input.bin':bytes})).bytes
   return {image,source:model+' · 组合图 '+(n+1)}
 }
 return {quote,execute,receipts}
}

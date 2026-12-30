import {referencePrompt} from '../../../commerce-lab/ai/board-private.mjs'
import {englishIssue} from '../../../commerce-lab/h3-draft.mjs'
import {dialoguePrompt,movements,check,kind,active,defaultClips,proposed,validateMovie} from '../../../commerce-lab/core.mjs'
import {selectedRoute,videoLimits,routeLabel} from '../../../commerce-lab/model-routing.mjs'
import {hash} from './storage.mjs'
import {collect} from './video-collect.mjs'
// Timeline preview only consumes completed source clips. Generation requires a
// confirmed list of exact keys, including account, route, asset, duration and take.
export function videoJobs({row,sql,all},files,video){
 const receipts=o=>all('SELECT project,run,shot,model,seconds,status,task,created,amount,currency FROM commerce_video_steps WHERE owner=? ORDER BY created DESC',o)
 const filename=key=>key+'.source.mp4'
 async function plan(o,p,target,scope,edit){
  if(kind(target)!=='movie'||!active(p,target))return []
  const old=active(p,target),clips=edit?.clips??defaultClips(p,target)
  const rows=[]
  validateMovie(p,{clips,coverIndex:edit?.coverIndex??old.coverIndex??0})
  if(!clips.some(c=>c.ai))return []
  const cached=await all('SELECT key,model,status,task,created FROM commerce_video_steps WHERE owner=? AND project=?',o,p.id)
  for(const [i,c] of clips.entries()){
   if(!c.ai)continue
   const n=['sync','relink'].includes(scope)?proposed(p,target)[i]:c.photo
   const id='image-'+n
   const file=p.config.counts[0]?(scope==='edit'&&old.refs[id]||active(p,id)?.file):p.config.sources[n-1]
   check(file&&!p.slots[id]?.versions.some(v=>v.file===file&&v.decision==='rejected'),'请先更换已排除的底图')
   const {resolution,model:selected,take}=c.ai,seconds=c.ai.seconds||5
   const route=selectedRoute(video?.cfg,{type:'video',route:selected})
   let prompt='<Picture 1> is the sole product reference. Subtle continuous '+c.move+' camera movement. Preserve the exact silhouette, color, material, proportions, markings, parts and quantity. No added text, watermarks, objects or scene changes. Keep the product stable. Confirmed product data: '+JSON.stringify([p.config.name,p.config.identity,p.config.facts])+' Motion direction: '+c.ai.direction+dialoguePrompt(c.ai)
   if(route?.options?.promptStyle==='h3'){
    check(!englishIssue(c.ai.direction),'H3 镜头动作请使用英文，台词可保留原文')
    const movement=['Slowly push in','Slowly pull back','Pan left','Pan right','Keep the camera still'][movements.indexOf(c.move)]
    prompt=referencePrompt({...c.ai,model:'wenxi',files:[file],prompt:movement+'. Keep the exact product in <Picture 1> stable in the same location. '+c.ai.direction})
   }
   const identity=model=>hash(JSON.stringify([o,p.id,p.config.sku,file,model,resolution,prompt,seconds,take]))
   if(['wenxi','wuxi'].includes(selected)){
    const match=cached.find(({model,key,status})=>status==='complete'&&model.endsWith('-'+selected)&&key===identity(model))
    check(match&&await files.exists(filename(match.key)),'原模型已停用，请为该分镜选择个人视频模型或本地运镜')
    rows.push({i,key:match.key,model:'本地源片',resolution,seconds,status:'complete'})
    continue
   }
   const key=identity(selected),saved=cached.find(s=>s.key===key)
   const ready=saved?.status==='complete'&&await files.exists(filename(key))
   const spec={route:selected,seconds,resolution,ratio:'3:4',files:[file]}
   if(!ready&&!saved){
    check(route,'视频模型已变化，请重新选择')
    const why=videoLimits(spec,route.options)
    check(!why,why)
    check(await files.size(file),'镜头底图不可用')
   }
   if(saved&&!ready)check(saved.status==='pending','原视频未完成，请核对记录或新建候选')
   rows.push({i,key,model:route?.model||saved.model,route:selected,label:route?routeLabel(route):saved.model,resolution,seconds,
    status:ready?'complete':saved?'pending':'new',task:saved?.task,created:saved?.created,spec,prompt})
  }
  return rows
 }
 async function quote(o,p,q){
  const items=(await Promise.all(q.list.filter(id=>kind(id)==='movie').map(id=>plan(o,p,id,q.scope,q.scope==='edit'?q.edit:null)))).flat()
  const seen=new Set()
  const steps=items.map(({spec,prompt,task,created,...s})=>{
   if(seen.has(s.key))s.status='shared'
   seen.add(s.key)
   return s
  })
  const added=steps.filter(s=>s.status==='new')
  return steps.length?{...q,video:{count:added.length,seconds:added.reduce((n,s)=>n+s.seconds,0),steps,profile:video?.approval||null}}:q
 }
 const clips=rows=>Object.fromEntries(rows.map(r=>[r.i,filename(r.key)]))
 async function execute(o,p,id,run){
  const q=run.plan
  const items=await plan(o,p,id,q.scope,q.scope==='edit'?q.edit:null)
  const done=new Set()
  for(const s of items){
   const {i,key,model,seconds,spec,prompt}=s
   if(s.status==='complete'||done.has(key))continue
   check(video&&q.video?.profile===video.approval,'模型已变化，未新增任务')
   const approved=q.video.steps.find(r=>r.key===key)
   check(approved,'源片计划已变更，未提交')
   let task=s.task
   if(s.status==='new'){
    check(approved.status==='new','计划未包含本次新增请求')
    const f=spec.files[0],media=[{bytes:await files.bytes(f),ext:f.split('.').pop()}]
    const claimed=await sql("INSERT OR IGNORE INTO commerce_video_steps VALUES(?,?,?,?,?,?,?,'pending',NULL,?,?,NULL,NULL)",key,o,p.id,run.id,i,model,seconds,video.approval,Date.now())
    check(claimed.changes===1,'原分镜任务已登记，不重复提交')
    try{
     task=await video.submit({key,prompt,canvas:{spec,media}})
     await sql('UPDATE commerce_video_steps SET task=? WHERE owner=? AND key=?',task,o,key)
    }catch(e){
     if(e.notSent)await sql('DELETE FROM commerce_video_steps WHERE owner=? AND key=? AND task IS NULL',o,key)
     throw e
    }
   }else if(!task){
    task=(await row("SELECT id FROM provider_runs WHERE user_id=? AND feature='commerce' AND capability='video' AND idempotency_key=? AND billing_request IS NOT NULL",o,'commerce:'+key))?.id
    check(task,'分镜提交状态未知，请核对原任务，未重新提交')
   }
   const mark=status=>sql('UPDATE commerce_video_steps SET status=?,task=? WHERE owner=? AND key=?',status,task,o,key)
   await collect(video,task,files,filename(key),()=>mark('failed'),s.created||Date.now())
   await mark('complete')
   await video.clear(task)
   done.add(key)
  }
  return clips(items)
 }
 return {quote,execute,receipts,async preview(o,p,id,edit){
  const rows=await plan(o,p,id,'edit',edit)
  check(rows.every(r=>r.status==='complete'),'当前镜头尚无源片，请先核对分镜计划并生成。预览不会提交请求')
  return clips(rows)
 }}
}

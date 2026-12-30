import {uid} from './storage.mjs'
import {kinds,categories,portable} from '../../../commerce-lab/workflow-plan.mjs'
import {active,sourceLimit,renderedPhotos,kind,index,projectIds,check,checkPhotos,soundtrack,defaultClips,scenes} from '../../../commerce-lab/core.mjs'
export function studio({sql,row,all,stmt},commitRuns){
 const access=async(o,id)=>{
  const v=await row('SELECT * FROM commerce_recipes WHERE id=? AND (owner=? OR shared=1)',id,o)
  check(v,'工作流已撤回或不可见',404)
  return v
 }
 async function list(o){
  const items=await all('SELECT *, (SELECT count(*) FROM commerce_likes WHERE item=commerce_recipes.id) AS stars FROM commerce_recipes WHERE owner=? OR shared=1 ORDER BY created DESC',o)
  return {items:items.map(v=>({id:v.id,name:v.name,category:v.category,types:JSON.parse(v.steps).map(s=>s.type),cover:!!v.cover,mine:v.owner===o,shared:!!v.shared,uses:v.uses,stars:v.stars,created:v.created})),likes:(await all('SELECT item FROM commerce_likes WHERE owner=?',o)).map(v=>v.item)}
 }
 async function manage(o,b){
  if(b.action==='like'){
   if(!/^builtin-[0-4]$/.test(b.item))await access(o,b.item)
   if(b.value)await sql('INSERT OR IGNORE INTO commerce_likes VALUES(?,?)',o,b.item)
   else await sql('DELETE FROM commerce_likes WHERE owner=? AND item=?',o,b.item)
  }else{
   const v=await access(o,b.item)
   check(v.owner===o,'仅创建者能维护工作流')
   if(b.action==='remove'){
    await sql('DELETE FROM commerce_recipes WHERE id=?',v.id);await sql('DELETE FROM commerce_likes WHERE item=?',v.id)
   }else{
    check(b.action==='share'&&typeof b.value==='boolean'&&(!b.value||b.confirm===true),'请明确确认共享范围')
    await sql('UPDATE commerce_recipes SET shared=? WHERE id=?',Number(b.value),v.id)
   }
  }
  return list(o)
 }
 async function save(o,p,b){
  check(typeof b.name==='string'&&b.name.trim()&&b.name.length<=36&&categories.includes(b.category),'请填写工作流名称与分类')
  const steps=portable(p,b.keys)
  let cover=null
  if(b.cover){
   check(b.keys.includes(b.cover),'封面须取自已选成品')
   const v=active(p,b.cover)
   cover=v.cover||v.file
   check(cover?.endsWith('.jpg')&&v.decision!=='rejected','请选择图片或视频封面')
  }
  await sql('INSERT INTO commerce_recipes VALUES(?,?,?,?,?,?,?,?,0)',uid(),o,b.name.trim(),b.category,JSON.stringify(steps),cover,0,Date.now())
  return list(o)
 }
 async function start(o,p,b){
  check(p.state!=='draft'&&p.config.confirmed,'请先制作并确认本款主图')
  const ready=Array.from({length:sourceLimit(p)},(_,i)=>i+1).filter(n=>!p.config.counts[0]||active(p,'image-'+n)?.file&&active(p,'image-'+n).decision!=='rejected')
  check(!b.recipe||!b.retry)
  const recipe=b.recipe?await access(o,b.recipe):null
  let steps
  if(recipe)steps=JSON.parse(recipe.steps)
  else if(b.retry){
   const step=p.branches?.[b.retry]?.step
   check(step&&!active(p,b.retry),'节点无需重试')
   steps=[step]
  }else{
   check(kinds.includes(b.type),'请选择支持的节点')
   const photos=b.type==='note'?[]:[b.photo]
   const step={type:b.type,photos,origin:1}
   if(b.type==='movie'){
    step.photos=[b.photo,...ready.filter(n=>n!==b.photo)].slice(0,4)
    step.shots=step.photos.map(()=>({seconds:3}))
   }
   steps=[step]
  }
  check(b.retry||projectIds(p).length+steps.length<=40,'添加后超过 40 个成品位，请减少节点')
  const flow={}
  for(const step of steps){
   if(step.type!=='note'){
    if(recipe)step.photos=step.photos.map(n=>ready.includes(n)?n:ready[(n-1)%ready.length])
    checkPhotos(p,step.photos,step.photos.length)
   }
   if(b.retry){flow[b.retry]=step;continue}
   const seq=p.branchSequence=(p.branchSequence||0)+1
   const id=step.type+'-'+(100+seq)
   p.branches??={}
   p.branches[id]={origin:step.type+'-'+step.origin,square:!!step.square,step}
   flow[id]=step
   if(p.graph&&Object.keys(p.graph).length)p.graph[id]={x:640,y:Math.max(...Object.values(p.graph).map(v=>v.y))+108}
  }
  const run={id:uid(),key:uid(),project:p.id,at:Date.now(),previous:p.state,completed:[],errors:{},state:'running',plan:{scope:'flow',list:Object.keys(flow),flow}}
  await commitRuns([[p,run]],recipe?[stmt('UPDATE commerce_recipes SET uses=uses+1 WHERE id=?',recipe.id)]:[])
  return p
 }
 return {list,save,start,manage,cover:access}
}

import {active,sourceLimit,renderedPhotos,kind,index,projectIds,check,checkPhotos,soundtrack,defaultClips,scenes} from './core.mjs'
import {local} from './script-plan.mjs'
export const kinds=['detail','poster','note','movie','live']
export const categories=['电商上新','商品详情','种草分享','短视频','促销活动']
const pick=(row,names)=>Object.fromEntries(names.filter(k=>row[k]!=null).map(k=>[k,row[k]]))
function freeze(p,id){
 const v=active(p,id),t=kind(id)
 check(v&&kinds.includes(t)&&!p.wiring?.[id],'请先完成成品并确认画布连线')
 const step={type:t,photos:t==='note'?[]:renderedPhotos(p,id),origin:index(p.branches?.[id]?.origin||id)}
 if(t==='detail'||t==='poster'){
  step.layout=pick(v.layout,['template','zoom','size','align','dark','offset','pan'])
  step.square=!!v.square
 }
 if(t==='live')step.seconds=v.durations[0]
 if(t==='movie'){
  step.shots=defaultClips(p,id).map(c=>pick(c,['move','transition','seconds']))
  const mix=v.mix||soundtrack()
  step.mix=pick(mix,Object.keys(soundtrack()))
  if(step.mix.music==='upload')step.mix.music='off'
 }
 return step
}
export function portable(p,keys){
 check(Array.isArray(keys)&&keys.length&&keys.length<=40&&new Set(keys).size===keys.length&&keys.every(k=>projectIds(p).includes(k)),'请选择需要保存的输出节点')
 return keys.map(k=>freeze(p,k))
}
export function workflowPlan(p,step){
 const {type,photos}=step
 if(type==='movie'){
  const clips=local(p.config,photos,step.shots.map(s=>s.seconds),0).map((c,i)=>({...c,...step.shots[i]}))
  return {scope:'film',edit:{clips,coverIndex:0,mix:{...soundtrack(),...step.mix}}}
 }
 if(type==='live')return {scope:'flow',photos,edit:{durations:[step.seconds||2]}}
 if(type==='note')return {scope:'flow',photos}
 const c=p.config
 return {scope:'flow',photos,edit:{title:type==='poster'?c.name:([c.name,'设计灵感','细节展示','尺寸与比例','搭配参考','商品规格'][step.origin-1]||c.name),body:c.facts,eyebrow:scenes[c.scene]+' · '+c.sku,size:38,zoom:1,offset:0,...step.layout}}
}

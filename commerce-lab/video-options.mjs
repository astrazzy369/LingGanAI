import {draftText} from './h3-draft.mjs'
import {videoInputIssue} from './video-profiles.mjs'
import {alternatives,routeLabel,nodeRouteIssue} from './model-routing.mjs'

// Keep offline drafts editable. A missing/changed explicit route never silently
// selects the first credentials from the user's account.
export function videoOptions(node,value,pricing,checks={}){
 const rows=alternatives(pricing,'video')
 if(!rows.length)return []
 const active=node.route||rows[0].route
 const items=rows.map((route,i)=>{
  const o=route.options
  const model=o.promptStyle==='h3'?'wenxi':'offline'
  const spec={...value.spec,model,route:route.route}
  delete spec.execution
  delete spec.referenceMode
  if(model==='wenxi'){
   spec.referenceMode=true
   if(draftText(node))spec.execution=draftText(node)
  }
  const refs=spec.refs||[]
  const media=refs.map(f=>checks[f]?.[model]||checks[f]?.offline||checks[f]?.error).find(Boolean)
  const pending=refs.some(f=>f!=='pending.mp4'&&!checks[f])
  const original=route.route===active
  const current={...node,type:'video',model,route:route.route}
  const blocked=nodeRouteIssue(pricing,current,spec)||media||videoInputIssue(current,spec,value.wait,value.context)||
   (pending?'正在核对参考素材':'')
  const frozen=original&&value.hit
  const issue=frozen?(frozen.status==='complete'?'':frozen.status==='pending'?'原任务正在生成':'请先核对原任务'):
   blocked||value.issue
  const support=[o.textToVideo?'文生视频':'',o.maxImages?'最多 '+o.maxImages+' 张图':'',o.firstLast?'首尾帧':'',o.videoReference?'视频参考':'',o.audioReference?'音频参考':''].filter(Boolean).join(' · ')
  return {model:route.route,label:routeLabel(route)+(i?'':'（默认）'),profile:model,
   status:frozen?.status==='complete'?'已生成':issue?'需调整':'可直接生成',issue,
   reason:blocked,support,range:o.seconds.join(' / ')+' 秒',options:o,quality:o.qualities.map(q=>q+'P').join(' / ')}
 })
 if(!items.some(r=>r.model===active))items.unshift({model:active,label:'原模型已停用',status:'不可用',disabled:true,reason:'请选择可用模型'})
 return items
}

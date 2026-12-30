import {validateVideo} from '../shared/custom-api.ts'
import {h3} from './video-profiles.mjs'

export function nodePurpose(n){
 if(n.type==='video')return 'video'
 if(n.type==='mix')return n.inputs.length?'image_edit':'image_generation'
 if(n.type==='paint')return 'image_edit'
 return n.inputs?.length?'vision':'text'
}
export function alternatives(cfg,purpose){
 const primary=cfg?.choices?.[purpose]
 return cfg?.alternatives?.[purpose]||(primary?[primary]:[])
}
export function selectedRoute(cfg,n){
 const rows=alternatives(cfg,nodePurpose(n))
 return n.route?rows.find(m=>m.route===n.route):rows[0]
}
// Personal bindings are resolved on import only. Never change an explicitly
// selected route or a saved result when an unrelated model becomes available.
export function matchTemplateRoutes(nodes,cfg){
 const sources=new Map(nodes.map(n=>[n.id,n]))
 let changed=false
 for(const n of nodes){
  if(n.route||!['mix','vision','agent','ai','paint','video'].includes(n.type))continue
  const refs=(n.refs||[]).map(k=>sources.get(k)?.media||'pending.mp4')
  const spec={...n,files:n.inputs,refs}
  for(const m of alternatives(cfg,nodePurpose(n))){
   const model=m.options?.promptStyle==='h3'?'wenxi':'offline'
   if(nodeRouteIssue(cfg,{...n,route:m.route,model,referenceMode:model==='wenxi'},spec))continue
   n.route=m.route
   if(n.type==='video'){
    n.model=model
    if(model==='wenxi')n.referenceMode=true
   }
   changed=true
   break
  }
 }
 return changed
}
export function routeLabel(r){
 return (r.displayName||r.model)+' · '+r.channel
}
export function videoLimits(spec,options){
 const refs=spec.refs||[]
 if(spec.firstLast&&spec.files.length!==2)return '首尾帧模式需要连接两张图片'
 return validateVideo(options,{
  images:spec.files.length,seconds:spec.seconds,ratio:spec.ratio,quality:spec.resolution,
  firstLast:spec.firstLast,videoReference:refs.some(f=>f.endsWith('.mp4')),audioReference:refs.some(f=>f.endsWith('.mp3'))
 })
}
export function nodeRouteIssue(cfg,node,spec){
 const m=selectedRoute(cfg,node)
 if(!m)return node.route?'原模型已停用或配置已变化，请重新选择模型':'请先在「API 与模型」配置此节点所需的模型'
 const o=m.options
 if(node.type==='video'){
  const msg=videoLimits(spec,o)
  if(msg)return msg
  if(o.promptStyle==='h3'&&(!h3(node.model)||!node.referenceMode&&!spec.execution))return '请在节点选择 H3 模型，核对英文执行稿'
  if(h3(node.model)&&o.promptStyle!=='h3')return '请重新选择视频模型，以匹配执行稿格式'
  return ''
 }
 const n=node.type==='paint'?2:node.inputs?.length||0
 if(o&&n>o.maxImages)return node.type==='paint'?'局部重绘需同时提交底图和蒙版，请选支持两张参考图的模型':'当前模型最多支持 '+o.maxImages+' 张参考图，已连接 '+n+' 张'
 if(spec.ratio&&o?.ratios?.length&&!o.ratios.includes(spec.ratio))return '当前模型不支持 '+spec.ratio+' 画幅'
 if(spec.quality&&o?.qualities?.length&&!o.qualities.includes(spec.quality)&&
    !(spec.quality==='standard'&&o.qualities.includes('sd')))return '当前模型不支持此清晰度'
 return ''
}

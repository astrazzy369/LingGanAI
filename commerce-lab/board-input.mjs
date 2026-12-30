import {panelSize,panelProfile} from './node-panel.mjs'
import {videos,ratios} from './video-profiles.mjs'
import {dialogueFields} from './core.mjs'
import {check,sizes} from './core.mjs'
import {modes,evaluate,isJob} from './fusion.mjs'
export function boardInput(b,checkImage,randomUUID){
  const {name,nodes}=b
  check(typeof name==='string'&&name.trim()&&name.length<=60&&Array.isArray(nodes)&&nodes.length<=500,'请填写名称，每张画布最多 500 个节点')
  const used=new Set()
  const clean=nodes.map(n=>{
   check(typeof n.id==='string'&&/^[a-f0-9-]{36}$/.test(n.id)&&!used.has(n.id)&&[n.x,n.y].every(x=>Number.isFinite(x)&&Math.abs(x)<1000000),'节点无效')
   used.add(n.id)
   const base={id:n.id,x:n.x,y:n.y,type:n.type}
   if(isJob(n.type)&&n.route){
    check(typeof n.route==='string'&&/^[a-f0-9]{64}$/.test(n.route),'模型绑定无效')
    base.route=n.route
   }
   if(n.panelSize)base.panelSize=panelSize(n.panelSize,panelProfile(n.type,n.media))
   if(n.group){
    check(typeof n.group==='string'&&n.group.length<=48)
    base.group=n.group; base.folded=!!n.folded
   }
   if(n.type==='photo'){
    check(typeof n.label==='string'&&n.label.length<=60&&typeof n.file==='string')
    if(n.file)checkImage(n.file)
    return {...base,file:n.file,label:n.label}
   }
   const links=n.links??[]
   check(Array.isArray(links)&&links.length<=500&&links.every(k=>typeof k==='string')&&new Set(links).size===links.length)
   if(['text','prompt','skill'].includes(n.type)){
    check(typeof n.text==='string'&&n.text.length<=8000&&typeof n.label==='string'&&n.label.length<=60)
    if(n.media){
     check(n.type==='text'&&typeof n.media==='string'&&/\.(mp3|mp4)$/.test(n.media)&&!links.length,'媒体节点格式错误')
     checkImage(n.media,true)
     base.media=n.media
    }
    return {...base,label:n.label,text:n.text,links}
   }
   if(isJob(n.type)&&n.type!=='mix'){
    const {type,label,inputs,prompt,ratio,strokes,model,resolution}=n
    check(typeof label==='string'&&label.length<=60&&typeof prompt==='string'&&prompt.length<=1500)
    check(Array.isArray(inputs)&&inputs.every(s=>typeof s==='string')&&inputs.length<=(['video','vision','agent'].includes(type)?9:4))
    if(type==='ai')check(!inputs.length)
    if(type==='vision')check(inputs.length)
    if(type==='video'){
     const seconds=n.seconds??5,frame=ratio??'3:4',refs=n.refs??[]
     check(typeof model==='string'&&Object.hasOwn(videos,model)&&typeof resolution==='string'&&/^[1-9]\d{2,3}p$/.test(resolution),'未知的视频配置')
     check(Number.isInteger(seconds)&&seconds>=1&&seconds<=600&&ratios.includes(frame),'请核对视频时长和画幅')
     check(Array.isArray(refs)&&refs.length<=2&&refs.every(k=>typeof k==='string')&&new Set(refs).size===refs.length,'请核对音视频素材')
     if(n.firstLast===true)base.firstLast=true
     if(n.referenceMode===true)base.referenceMode=true
     if(n.h3Script){
      check(typeof n.h3Script==='string'&&n.h3Script.length<=16000&&typeof n.h3Basis==='string'&&n.h3Basis.length<=64000&&Number.isInteger(n.h3Duration)&&n.h3Duration>=4&&n.h3Duration<=45,'请核对 H3 模板执行稿')
      Object.assign(base,{h3Script:n.h3Script,h3Basis:n.h3Basis,h3Duration:n.h3Duration})
     }
     if(n.execution){check(typeof n.execution==='string'&&n.execution.length<=16000);base.execution=n.execution}
     Object.assign(base,{model,resolution,seconds,ratio:frame,refs,...dialogueFields(n)})
    }
    if(type==='paint'){
     const unit=x=>Number.isFinite(x)&&x>=0&&x<=1
     check(inputs.length===1&&Object.hasOwn(sizes,ratio)&&Array.isArray(strokes)&&strokes.length<=200&&JSON.stringify(strokes).length<=200000,'请减少笔触')
     base.ratio=ratio
     base.strokes=strokes.map(({r,points})=>{
      check(unit(r)&&r>0&&Array.isArray(points)&&points.length&&points.every(p=>Array.isArray(p)&&p.length===2&&p.every(unit)))
      return {r,points}
     })
    }
    return {...base,links,inputs,label,prompt}
   }
   check(n.type==='mix'&&typeof n.mode==='string'&&Object.hasOwn(modes,n.mode)&&typeof n.prompt==='string'&&n.prompt.length<=1500&&['hd','standard'].includes(n.quality)&&typeof n.ratio==='string'&&Object.hasOwn(sizes,n.ratio))
   check(Array.isArray(n.inputs)&&n.inputs.every(id=>typeof id==='string')&&(n.mode==='free'?n.inputs.length<=9:n.inputs.length===2),'请检查输入图位')
   return {...base,links,inputs:n.inputs,mode:n.mode,prompt:n.prompt,quality:n.quality,ratio:n.ratio}
  })
  try{evaluate(clean)}catch(e){check(false,e.message.includes('上游')?'请检查缺失节点或循环连接':e.message)}
  const vp=b.viewport
  if(vp)check([vp.x,vp.y,vp.zoom].every(Number.isFinite)&&vp.zoom>=0.02&&vp.zoom<=5)
  const doc={viewport:vp?{x:vp.x,y:vp.y,zoom:vp.zoom}:undefined,id:b.id||randomUUID(),name:name.trim(),nodes:clean,revision:1}
  if(typeof b.source==='string'&&/^[a-f0-9-]{36}$/.test(b.source))doc.source=b.source
  return doc
}

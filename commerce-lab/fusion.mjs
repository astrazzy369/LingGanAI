import {dialogueFields} from './core.mjs'
// Shared recipe rules. Input order follows the labelled sockets, never the upload order.
export const modes={
 tryon:{label:'模特换装',ports:['人物','服装'],hint:'例如，衣摆自然垂下，保留原来的站姿'},
 scene:{label:'更换场景',ports:['主体','场景'],hint:'例如，商品放在窗边木桌上，光线从左侧照入'},
 style:{label:'参考风格',ports:['主体','风格'],hint:'例如，只参考色调和光影，保留主体细节'},
 free:{label:'自由组合',ports:['主图','参考图 A','参考图 B','参考图 C'],hint:'例如，让图一的模特手提图二的包，站在图三的街道上'}
}
import {draftText,draftContext} from './h3-draft.mjs'
import {videoInputIssue,h3} from './video-profiles.mjs'
export const slots=n=>n.inputs.map((_,i)=>n.type==='video'?'参考图 '+(i+1):modes[n.mode]?.ports[i]||'参考图 '+(i+1))
export const written=t=>['text','prompt','skill'].includes(t)
export function recipe(n,files,words=[]){
 const body=[...words,n.prompt.trim()].filter(Boolean).join('\n')
 return {files,prompt:body,ratio:n.ratio,quality:n.quality,...(files.length?{mode:n.mode}:{})}
}
export const kinds={ai:'AI 写作',vision:'图片理解',agent:'画布 Agent',video:'图生视频',paint:'局部重绘',mix:'图像生成'}
export const asText=t=>written(t)||t==='vision'||t==='ai'
export const isImage=t=>['photo','mix','paint'].includes(t)
export const isJob=t=>Object.hasOwn(kinds,t)
export function evaluate(nodes,results=[],project=spec=>spec,hydrate=false){
 const map=new Map(nodes.map(n=>[n.id,n])),values={},seen=new Set()
 function visit(id){
  const n=map.get(id)
  if(!n)throw Error('请检查缺失的上游节点')
  if(values[id])return values[id]
  if(seen.has(id))throw Error('不能连回上游节点，请检查连线')
  seen.add(id)
  if(n.type==='photo')return values[id]={file:n.file,issue:n.file?'':'请先上传图片'}
  if(n.media)return values[id]={media:n.media,issue:''}
  let wait=''
  const words=(n.links||[]).map(key=>{
   if(!asText(map.get(key)?.type))throw Error('需要连接文字、提示词或技能')
   const v=visit(key)
   if(v.issue||!v.text)wait='等待上游文字'
   return v.text||''
  })
  const merged=[...words,written(n.type)?n.text:n.prompt].map(t=>t.trim()).filter(Boolean).join('\n').slice(0,16001)
  if(merged.length>16000)wait='合并后超过 16000 字，请缩短输入'
  if(written(n.type))return values[id]={text:merged,issue:wait||(merged?'':'请输入文字')}
  const files=n.inputs.map(key=>{
   if(!key)return ''
   if(!isImage(map.get(key)?.type))throw Error('图片端口只能连接图片')
   return visit(key).file||''
  })
  const spec=n.type==='mix'?recipe(n,files,merged.length>16000?[]:words):{kind:n.type,files,prompt:merged}
  if(n.route)spec.route=n.route
  let incompatible='',context
  if(n.type==='mix'&&[...n.prompt.matchAll(/@图片\s*(\d+)/g)].some(m=>+m[1]<1||+m[1]>n.inputs.length))incompatible='图片编号缺少对应连线'
  if(n.type==='video'){
   Object.assign(spec,{model:n.model,seconds:n.seconds??5,resolution:n.resolution,ratio:n.ratio??'3:4',...dialogueFields(n)})
   if(n.firstLast)spec.firstLast=true
   if(n.refs?.length)spec.refs=n.refs.map(key=>{
    const src=map.get(key),v=visit(key)
    if(src.media)return src.media
    if(src.type!=='video')throw Error('需要视频或音频节点')
    if(!v.file)wait='等待上游视频'
    return v.file||'pending.mp4'
   })
   if(h3(n.model)&&n.referenceMode)spec.referenceMode=true
   if(n.h3Script)context=draftContext(n,map)
   if(h3(n.model)&&draftText(n))spec.execution=draftText(n)
   incompatible=videoInputIssue(n,spec,wait,context)
  }
  if(n.type==='paint')Object.assign(spec,{strokes:n.strokes,ratio:n.ratio,quality:'hd'})
  const absent=files.findIndex(x=>!x)
  const issue=incompatible||wait||(absent>=0?'等待'+slots(n)[absent]+(n.type==='video'?'':'图片'):new Set(files).size!==files.length?'同一节点不能重复使用一张图':n.type==='paint'&&!n.strokes.length?'请先涂抹重绘区域':!merged&&(n.type!=='mix'||n.mode==='free')?'请填写要求或连接文字':'')
  const resultSpec=project(spec)
  const hit=!issue&&results.find(r=>r.target===id&&(hydrate?r.current:JSON.stringify(r.spec)===JSON.stringify(resultSpec)))
  return values[id]={spec:resultSpec,file:hit?.file,text:hit?.text,issue,hit,...(n.type==='video'?{wait,context}:{})}
 }
 for(const n of nodes)visit(n.id)
 return values
}

// A saved board marks matching results. Rebuild their editable inputs once,
// so subsequent unsaved changes invalidate downstream results as before.
export function editableResults({nodes,results}){
 const values=evaluate(nodes,results,undefined,true)
 return results.map(r=>values[r.target]?.hit===r?{...r,spec:values[r.target].spec}:r)
}

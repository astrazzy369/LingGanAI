import {hash,base64} from './storage.mjs'
import {dimensions} from '../../../commerce-lab/ai/prompts.mjs'
import {sizes,check} from '../../../commerce-lab/core.mjs'
import {selectedRoute} from '../../../commerce-lab/model-routing.mjs'
import {commerceModel} from '../billing'
import {recoverCanvasImage} from '../image-recovery'
import {VideoPending} from './video-collect.mjs'
import {readCanvasVideo,discardStagedVideo} from '../video-provider'

const asData=({bytes,ext})=>'data:'+({jpg:'image/jpeg',png:'image/png',mp4:'video/mp4',mp3:'audio/mpeg'})[ext]+';base64,'+base64(bytes)
// Server-internal invocation only. Binary references never travel via a browser,
// caller-supplied callback URL, or an exported workflow.
export function bindings(env,{user,session,models:cfg,ticket}){
 if(!cfg)return {}
 const {choices,profile}=cfg
 const models=Object.fromEntries(Object.entries(choices).map(([k,v])=>[k,v.model]))
 // Timeline video routing is pinned on each shot. Changing an unrelated
 // video binding must not invalidate a project's paid image or text cache.
 const content=Object.entries(choices).filter(([k])=>k!=='video')
 const identity=hash(JSON.stringify([user,content.map(([k,r])=>[k,r.model,r.route])]))
 async function invoke(body,payload){
  const res=await commerceModel(new Request('https://commerce.internal/',{
   method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({...body,user,session,profile})
  }),env,payload,ticket)
  if(!res.ok){
   const error=await res.json()
   throw Object.assign(new Error(error.message||'画布调用未完成'),{code:res.status,notSent:error.notSent===true})
  }
  return res.json()
 }
 const common={profile:identity,approval:profile,models,cfg}
 const cloud={...common,recoverImage:key=>recoverCanvasImage(env,user,key),async execute({purpose,prompt,source,sources,ratio,quality,operation,route}){
  const capability=purpose==='generate'?'image_generation':purpose
  const model=route?cfg.alternatives[capability]?.find(c=>c.route===route)?.model:models[capability]
  check(model&&operation,'请检查画布模型配置')
  const result=await invoke({action:'send',operation,model,capability,route,prompt,sources:(sources||(source?[source]:[])).map(base64),size:quality==='hd'?sizes[ratio]:dimensions[ratio]})
  if(result.pendingImage)throw new VideoPending('正在获取原图片任务')
  return result
 }}
 const video={...common,timeout:cfg.timeout,
  async submit({key,prompt,canvas:{spec,media}}){
   const selected=selectedRoute(cfg,{type:'video',route:spec.route})
   check(selected,'视频模型已变化，请重新核对')
   const payload={seconds:spec.seconds,resolution:parseInt(spec.resolution),ratio:spec.ratio,firstLast:spec.firstLast,
    images:media.filter(m=>m.ext==='jpg'||m.ext==='png').map(asData),
    videos:media.filter(m=>m.ext==='mp4').map(asData),audios:media.filter(m=>m.ext==='mp3').map(asData)}
   const {task}=await invoke({action:'send',capability:'video',operation:key,model:selected.model,route:selected.route,prompt},payload)
   return task
  },
  clear:id=>discardStagedVideo(env,user,id),
  async status(id){return (await readCanvasVideo(env,user,'status',id)).json()},
  async download(id){return new Uint8Array(await (await readCanvasVideo(env,user,'download',id)).arrayBuffer())}
 }
 return {cloud:['text','vision','image_edit','image_generation'].some(k=>models[k])?cloud:null,
  video:models.video?video:null,cfg}
}

export {collect,VideoPending} from './video-collect.mjs'

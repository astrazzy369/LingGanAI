import {readFile} from 'node:fs/promises'
import {manageService,verificationInbox} from './service-control.mjs'
import {exclusive} from './instance-lock.mjs'
import {randomBytes,randomUUID} from 'node:crypto'
import {pathToFileURL} from 'node:url'
import {once} from 'node:events'
import {lookup} from 'node:dns/promises'
import {Agent} from 'undici'
import {isPublicAddress} from '../server/notes/transport.ts'
import {publicHost} from '../server/providers/endpoint.ts'
import {Response as MFResponse} from 'miniflare'
import {initialize,storage,engine,local} from './initialize.mjs'
import {disk,toolsReady} from './storage.mjs'
import {hasVoice} from '../commerce-lab/sound.mjs'
import {createMediaServer} from '../media/server.ts'

const mime={js:'text/javascript',css:'text/css',wasm:'application/wasm',png:'image/png',svg:'image/svg+xml',webp:'image/webp',jpg:'image/jpeg',woff2:'font/woff2',html:'text/html',shell:'application/octet-stream',webmanifest:'application/manifest+json',json:'application/json',ico:'image/x-icon'}
async function files(req){
 const path=new URL(req.url).pathname
 if(path==='/community-source.zip'&&req.method==='GET'){
  try{return new MFResponse(await readFile(local('dist/community-source.zip')),{headers:{'Content-Type':'application/zip','Content-Disposition':'attachment; filename="community-source.zip"','Cache-Control':'no-store'}})}
  catch{return new MFResponse('请先执行 npm run source',{status:404})}
 }
 const asset=/^\/(assets|canvas-static)\/[a-zA-Z0-9_-][a-zA-Z0-9_.-]*$/.test(path)
 const page=/^\/(?:$|index\.html$|(?:app|admin|login|register|d|reset-password|forgot-password|forbidden)(?:\/|$))/.test(path)
 if(!asset&&!page||!['GET','HEAD'].includes(req.method))return new MFResponse(null,{status:404})
 const file=asset?path:'/index.html',type=mime[file.split('.').pop()]
 if(!type)return new MFResponse(null,{status:404})
 try{
  const data=await readFile(local('dist/client'+file))
  return new MFResponse(req.method==='HEAD'?null:data,{headers:{'Content-Type':type,'Cache-Control':asset?'private, max-age=120':'no-store'}})
 }catch{return new MFResponse(null,{status:404})}
}
async function forward(req,to,dispatcher){
 const headers=new Headers(req.headers)
 for(const key of ['host','connection','cf-connecting-ip','cf-ray','cf-visitor','content-length','accept-encoding','transfer-encoding'])headers.delete(key)
 const response=await fetch(to,{dispatcher,method:req.method,headers,body:req.body,duplex:'half',redirect:'manual',signal:req.signal})
 const out=new Headers(response.headers)
 out.delete('content-encoding');out.delete('content-length');out.delete('transfer-encoding')
 return new MFResponse(response.body,{status:response.status,headers:out})
}
// Resolve once and pin this connection to the checked addresses, including TLS SNI.
export async function external(req,allowed='',resolve=lookup){
 const url=new URL(req.url),host=url.hostname
 const local=['127.0.0.1','localhost','[::1]'].includes(host)
 const denied=()=>new MFResponse(null,{status:403})
 if(url.username||url.password||url.hash)return denied()
 if(local){
  if(!url.port||!['http:','https:'].includes(url.protocol)||!allowed.split(',').map(x=>x.trim()).includes(url.origin))return denied()
 }else if(url.protocol!=='https:'||!publicHost(host))return denied()
 const ips=local?[host==='[::1]'?{address:'::1',family:6}:{address:'127.0.0.1',family:4}]:await resolve(host,{all:true})
 if(!ips.length||!local&&ips.some(ip=>!isPublicAddress(ip.address)))return denied()
 const agent=new Agent({connect:{lookup:(name,opts,cb)=>{
  if(name!==host)return cb(Error('unexpected destination'))
  if(opts.all)return cb(null,ips)
  const ip=ips.find(x=>x.family===opts.family)??ips[0]
  cb(null,ip.address,ip.family)
 }}})
 try{return await forward(req,url,agent)}
 finally{void agent.close().catch(()=>{})}
}
export async function serve({name='.data',port=18940,online=false,inbox}={}){
 if(!Number.isInteger(port)||port<1024||port>65535||[5173,8787,8791,8792,8793,8794,8795,19526].includes(port))throw Error('请选择独立的本地端口')
 if(name!=='.data'&&online)throw Error('回放环境仅限离线')
 const allowed=process.env.COMMUNITY_LOCAL_API_ORIGINS??''
 const release=await exclusive(name)
 const secret=randomUUID(),mediaKey=randomUUID(),origin='http://127.0.0.1:'+port
 const media=createMediaServer({token:mediaKey})
 let mf,closed=false,timer,blocked=0
 const active=new Map()
 async function close(){
  if(closed)return
  closed=true;clearInterval(timer)
  try{
   await Promise.allSettled(active.values())
   if(mf)await mf.dispose()
   if(media.listening)await new Promise(r=>media.close(r))
  }finally{await release()}
 }
 try{
  const script=await readFile(local('dist/worker.mjs'),'utf8')
  await readFile(local('dist/client/index.html'))
  await readFile(local('dist/client/canvas-static/editor.shell'))
  const device=await disk(local('.'),true)
  if(online&&device.protected)throw Error('磁盘使用率达 85%，请释放空间后再开启联网提交')
  const tools=Object.fromEntries(toolsReady())
  const state=await initialize(name),{instance}=state
  const setup=state.initialized?'':randomBytes(18).toString('base64url')
  media.listen(0,'127.0.0.1')
  await once(media,'listening')
  const endpoint='http://127.0.0.1:'+media.address().port
  const queues={STUDIO_QUEUE:'linggan-studio-tasks-local',CAPTURE_QUEUE:'linggan-capture-local',VIDEO_QUEUE:'linggan-video-local'}
  mf=engine({...storage(state.dir),...(process.env.COMMUNITY_CONTAINER==='1'&&name==='.data'?{host:'0.0.0.0'}:{}),port,script,
   bindings:{APP_ENV:'local',AUTH_ORIGINS:origin,EMAIL_MODE:'console',LOCAL_ADMIN_PASSWORD_ONLY:'1',
    COMMUNITY_SETUP_TOKEN:setup,COMMUNITY_LOCAL_API_ORIGINS:allowed,COMMUNITY_OFFLINE:online?'0':'1',
    SESSION_PEPPER:instance.session,MFA_ENCRYPTION_KEY:instance.mfa,PROVIDER_ENCRYPTION_KEYS:JSON.stringify({1:instance.provider}),PROVIDER_KEY_VERSION:'1',
    COMMERCE_RUNTIME:'integrated',COMMERCE_VOICE_ENABLED:hasVoice()?'true':'false',
    ...(online&&process.env.COMMUNITY_DOWNLOAD_ORIGIN?{PUBLIC_DOWNLOAD_ORIGIN:process.env.COMMUNITY_DOWNLOAD_ORIGIN}:{}),
    MEDIA_PROCESSOR_URL:'http://media.internal',MEDIA_PROCESSOR_TOKEN:mediaKey,MEDIA_HEALTH_PROBE:true,
    XHS_SYNC_ENABLED:'false',XHS_COMMENT_ENABLED:'false',XHS_HOTSPOT_SYNC_ENABLED:'false',XHS_DATA_MODE:'live',
    ...(online&&process.env.COMMUNITY_REDFOX_KEY?{REDFOX_API_KEY:process.env.COMMUNITY_REDFOX_KEY}:{}),
    VIDEO_QUEUE_NAME:queues.VIDEO_QUEUE,EXECUTOR_SECRET:secret,localExecutorId:randomUUID()},
   queueProducers:queues,queueConsumers:Object.fromEntries(Object.values(queues).map(q=>[q,{maxBatchSize:1,maxBatchTimeout:1,maxRetries:3}])),
   serviceBindings:{ASSETS:files,...(inbox?{COMMUNITY_VERIFICATION:async req=>{
    inbox.add(await req.json())
    return new MFResponse(null,{status:204})
   }}:{}),COMMUNITY_DISK:async()=>{
    try{return MFResponse.json(await disk(state.dir))}
    catch{return new MFResponse(null,{status:503})}
   },MEDIA_PROCESSOR:async req=>{
    const url=new URL(req.url)
    if(url.pathname==='/health'&&(!tools.ffmpeg||!tools.ffprobe))return new MFResponse(null,{status:503})
    if(url.hostname!=='media.internal')return new MFResponse(null,{status:403})
    return forward(req,endpoint+url.pathname+url.search)
   }},
   outboundService:async req=>{
    if(!online){blocked++;return new MFResponse('Community offline',{status:503})}
    return external(req,allowed)
   }})
  await mf.ready
  const tick=async action=>{
   const response=await mf.dispatchFetch(origin+'/_executor/'+action,{method:'POST',headers:{authorization:secret}})
   if(!response.ok)throw Error('执行器启动或维护失败 '+action.split('/')[0]+' '+response.status)
   return response.status===204?[]:response.json()
  }
  await tick('start');await tick('heartbeat');await tick('scan')
  let counter=0
  const schedule=action=>{
   if(closed||active.has(action))return
   active.set(action,tick(action).then(tasks=>{for(const t of tasks)schedule(t)}).catch(()=>console.warn('本机任务暂缓，下一轮核对状态',action.split('/')[0])).finally(()=>active.delete(action)))
  }
  timer=setInterval(()=>{counter++;if(counter%5===0)schedule('heartbeat');if(counter%30===0&&online)schedule('recover');if(counter%50===0)schedule('maintain');schedule('scan')},1200)
  return {origin,setup,close,state,device,tools,blocked:()=>blocked,db:await mf.getD1Database('DB'),media:await mf.getR2Bucket('MEDIA'),tick}
 }catch(e){await close();throw e}
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 const online=process.env.COMMUNITY_ONLINE==='1'
 const background=process.argv.includes('--background')
 const inbox=verificationInbox()
 const app=await serve({port:Number(process.env.COMMUNITY_PORT||18940),online,inbox:background?inbox:undefined})
 try{
  const stop=process.env.COMMUNITY_CONTAINER==='1'?app.close:await manageService(app,online,inbox)
  if(!background){
   console.log('灵感 AI 社区版',app.origin,online?'联网模式，供应商可能收取费用':'离线模式，已禁用外部请求')
   console.log('磁盘使用率',app.device.used+'%',app.device.protected?'新增创作与上传已保护':'可写')
   for(const [name,ok] of Object.entries(app.tools))if(!ok)console.warn('缺少媒体组件',name)
   if(app.setup)console.log('一次性初始化口令（仅本次启动有效）',app.setup)
  }
  for(const signal of ['SIGINT','SIGTERM'])process.once(signal,async()=>{await stop();process.exit(0)})
 }catch(err){await app.close();throw err}
}

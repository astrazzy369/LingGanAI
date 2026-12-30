import {DurableObject} from 'cloudflare:workers'
interface MediaEnv{MEDIA_CONTAINER:DurableObjectNamespace;MEDIA_PROCESSOR_TOKEN:string}
export class MediaContainer extends DurableObject<MediaEnv>{
 private ready?:Promise<void>
 private async start(){
  const container=this.ctx.container;if(!container)throw new Error('MEDIA_CONTAINER_UNAVAILABLE')
  if(!container.running)container.start({image:container.images.base,instance:'basic',enableInternet:false,env:{MEDIA_PROCESSOR_TOKEN:this.env.MEDIA_PROCESSOR_TOKEN,MEDIA_PROCESSOR_HOST:'0.0.0.0',MEDIA_PROCESSOR_PORT:'8791'}})
  await container.setInactivityTimeout(120000)
  for(let i=0;i<60;i++)try{const r=await container.getTcpPort(8791).fetch('http://container/health',{signal:AbortSignal.timeout(1000)});await r.body?.cancel();if(r.ok)return;await new Promise(r=>setTimeout(r,250))}catch{await new Promise(r=>setTimeout(r,250))}
  throw new Error('MEDIA_CONTAINER_NOT_READY')
 }
 private async stop(){
  const container=this.ctx.container
  if(!container?.running)return
  let timer:ReturnType<typeof setTimeout>|undefined
  try{
   const exit=container.monitor().then(()=>true,()=>!container.running)
   container.signal(15)
   const stopped=await Promise.race([exit,new Promise<boolean>(resolve=>{timer=setTimeout(()=>resolve(false),5000)})])
   if(!stopped&&container.running)await container.destroy()
  }finally{if(timer!==undefined)clearTimeout(timer)}
 }
 async fetch(request:Request){
  const path=new URL(request.url).pathname
  if(path==='/release'){await this.stop();return new Response(null,{status:204})}
  try{
   this.ready??=this.start()
   await this.ready
   return await this.ctx.container!.getTcpPort(8791).fetch(new Request('http://container'+path,request))
  }catch(error){await this.stop();throw error}
 }
}
export default {async fetch(request:Request,env:MediaEnv){
 const invocation=request.headers.get('X-Media-Invocation')??''
 if(!env.MEDIA_PROCESSOR_TOKEN||request.method!=='POST'||!['/process','/process/android','/process/commerce','/process/image-wash','/process/preview','/process/live-reference','/process/live-remux','/release'].includes(new URL(request.url).pathname)||! /^[a-f0-9-]{36}$/.test(invocation)||request.headers.get('Authorization')!=='Bearer '+env.MEDIA_PROCESSOR_TOKEN)return new Response('Unavailable',{status:403})
 return env.MEDIA_CONTAINER.getByName(invocation).fetch(request)
}}

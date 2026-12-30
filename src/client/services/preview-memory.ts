import {pace,challenged,coolDown} from './read-pacing'
// Tab-local only. A new view still needs an authenticated server response.
type Item={blob:Blob,tag:string}
const cache=new Map<string,Item>()
const pending=new Map<string,Promise<Blob>>()
let epoch=0,bytes=0
const budget=8*1024*1024
// The first four visible covers can start immediately. Pace subsequent starts,
// including retries, across all components sharing this tab.
let running=0,nextStart=-Infinity,timer:ReturnType<typeof setTimeout>|undefined
const queue:Array<{wanted:()=>boolean;start:()=>void;skip:()=>void}>=[]
function drain(){
 while(queue.length&&!queue[0]!.wanted())queue.shift()!.skip()
 if(timer||running>=4||!queue.length)return
 const now=performance.now()
 if(nextStart>now){timer=setTimeout(()=>{timer=undefined;drain()},nextStart-now);return}
 nextStart=Math.max(now-225,nextStart)+75
 running++
 queue.shift()!.start()
 drain()
}
function slot(wanted:()=>boolean){
 return new Promise<void>((start,reject)=>{
  queue.push({wanted,start,skip:()=>reject(Error('Preview cancelled'))})
  drain()
 })
}
const users=new Map<string,Array<()=>boolean>>()
export function clearPreviewMemory(){
 epoch++
 users.clear()
 drain()
 nextStart=-Infinity
 cache.clear()
 pending.clear()
 bytes=0
}
export function validatedPreview(path:string,active:()=>boolean=()=>true):Promise<Blob>{
 const listeners=users.get(path)??[]
 users.set(path,listeners)
 listeners.push(active)
 const underway=pending.get(path)
 if(underway)return underway
 const generation=epoch,prev=cache.get(path)
 const job=(async()=>{
  let blob:Blob|undefined,tag:string|null=null
  for(let attempt=0;attempt<2;attempt++){
   if(generation!==epoch)throw Error('Account changed')
   await slot(()=>generation===epoch&&listeners.some(check=>check()))
   try{
    if(generation!==epoch)throw Error('Account changed')
    if(!listeners.some(check=>check()))throw Error('Offscreen')
    const current=()=>generation===epoch&&listeners.some(check=>check())
    await pace(current)
    if(!current())throw Error('Offscreen')
    const r=await fetch(path,{signal:AbortSignal.timeout(15000),credentials:'same-origin',redirect:'error',cache:'no-store',
     headers:prev&&!attempt?{'X-LG-Preview':prev.tag}:{}})
    if(generation!==epoch)throw Error('Account changed')
    tag=r.headers.get('X-LG-Preview')
    if(!attempt&&r.status===204&&prev&&tag===prev.tag)return prev.blob
    if(challenged(r)){coolDown();if(!attempt&&r.status!==403)continue;break}
    if(r.status>=400&&r.status<500)break
    if(r.status===200&&/^image\//i.test(r.headers.get('Content-Type')||'')){
     blob=await r.blob()
     if(blob.size)break
    }
   }catch(e){if(generation!==epoch)throw Error('Account changed');if(!listeners.some(check=>check()))throw e}
   finally{running--;drain()}
   if(!attempt)await new Promise(resolve=>setTimeout(resolve,350+Math.random()*300))
  }
  if(generation!==epoch)throw Error('Account changed')
  if(!blob?.size){
   if(prev&&cache.delete(path))bytes-=prev.blob.size
   throw Error('Preview unavailable')
  }
  if(prev&&cache.delete(path))bytes-=prev.blob.size
  if(tag&&blob.size>0&&blob.size<=160*1024){
   while(cache.size>=120||bytes+blob.size>budget){
    const [key,item]=cache.entries().next().value!
    cache.delete(key)
    bytes-=item.blob.size
   }
   cache.set(path,{blob,tag})
   bytes+=blob.size
  }
  return blob
 })()
 pending.set(path,job)
 const done=()=>{if(pending.get(path)===job){pending.delete(path);users.delete(path)}}
 job.then(done,done)
 return job
}

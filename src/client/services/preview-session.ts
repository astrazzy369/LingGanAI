import type {InjectionKey} from 'vue'
export const taskPreviews:InjectionKey<ReturnType<typeof previewSession>>=Symbol('task-previews')
// Scoped to one open gallery or picture workspace. Keep compressed files, never a gallery of decoded bitmaps.
type Entry={controller:AbortController;url?:string;pending:Promise<string>;size:number;users:number}
export function previewSession(limit=48*1024*1024,capacity=20){
 const entries=new Map<string,Entry>()
 let bytes=0
 function drop(key:string){
  const e=entries.get(key)
  if(!e)return
  entries.delete(key)
  bytes-=e.size
  if(e.url)URL.revokeObjectURL(e.url)
  else e.controller.abort()
 }
 function trim(){
  for(const [k,e] of entries){
   if(bytes<=limit&&entries.size<=capacity)break
   if(!e.users)drop(k)
  }
 }
 function acquire(src:string){
  let entry=entries.get(src)
  if(!entry){
   const controller=new AbortController()
   const pending=fetch(src,{signal:controller.signal,credentials:'same-origin',mode:'same-origin'})
    .then(response=>{
     if(!response.ok)throw Error('图片暂不可用')
     return response.blob()
    }).then(blob=>{
     if(controller.signal.aborted||!blob.size||!blob.type.startsWith('image/'))throw Error('图片不可用')
     const url=URL.createObjectURL(blob)
     record.url=url
     bytes+=record.size=blob.size
     trim()
     return url
    }).catch(error=>{
     if(entries.get(src)===record)drop(src)
     throw error
    })
   const record:Entry={controller,pending,size:0,users:0}
   entry=record
  }
  entry.users++
  entries.delete(src)
  entries.set(src,entry)
  trim()
  const active=entry
  return {url:active.url,pending:active.pending,release(){
   active.users--
   // Bound rapid navigation while allowing an immediate return to share a request.
   const idle=[...entries].filter(([,v])=>!v.users&&!v.url)
   for(const [k] of idle.slice(0,-2))drop(k)
   trim()
  }}
 }
 return {acquire,clear(){for(const key of entries.keys())drop(key)}}
}

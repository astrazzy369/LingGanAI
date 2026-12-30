// Build injects a same-origin allowlist of fingerprinted program files only.
const files=__PROGRAM_FILES__
const prefix='linggan-program-v1-'
const name=prefix+'__BUILD_KEY__'
const pending=new Map()
const origin=self.location.origin
const typeOK=(path,r)=>r.status===200&&!r.redirected&&r.type==='basic'&&
 (path.endsWith('.css')?/^text\/css\b/i:/^(text|application)\/javascript\b/i).test(r.headers.get('content-type')||'')
async function verified(path,r){
 if(!typeOK(path,r))return false
 const hash=await crypto.subtle.digest('SHA-256',await r.clone().arrayBuffer())
 return Array.from(new Uint8Array(hash),x=>x.toString(16).padStart(2,'0')).join('')===files[path]
}
async function load(path){
 const url=origin+path
 const cache=await caches.open(name).catch(()=>null)
 if(cache){
  const hit=await cache.match(url).catch(()=>null)
  if(hit&&await verified(path,hit).catch(()=>false))return hit
 }
 for(let i=0;i<2;i++){
  try{
   const response=await fetch(url,{mode:'same-origin',credentials:'same-origin',redirect:'error',
    cache:i?'reload':'default',signal:self.AbortSignal?.timeout?.(15000)})
   if(response.status>=500&&!i)continue
   if(!response.ok)return response
   if(!await verified(path,response)){
    if(!i)continue
    return Response.error()
   }
   if(cache)await cache.put(url,response.clone()).catch(()=>{})
   return response
  }catch(e){if(i)throw e}
 }
}
function program(path){
 let task=pending.get(path)
 if(!task){
  task=load(path).finally(()=>pending.delete(path))
  pending.set(path,task)
 }
 return task.then(r=>r.clone())
}
// Wait for existing tabs to close before replacing their build.
self.addEventListener('activate',event=>event.waitUntil((async()=>{
 try{
  const keys=await caches.keys()
  await Promise.all(keys.filter(k=>k.startsWith(prefix)&&k!==name).map(k=>caches.delete(k)))
 }catch{}
 await self.clients.claim()
})()))
self.addEventListener('message',event=>{
 if(event.data!=='warm-editor'||!event.source?.url?.startsWith(origin+'/app/'))return
 event.waitUntil(Promise.allSettled(__EDITOR_FILES__.map(program)))
})
self.addEventListener('fetch',event=>{
 const req=event.request
 if(req.method!=='GET'||req.headers.has('range')||req.headers.has('authorization'))return
 const url=new URL(req.url)
 if(url.origin!==origin)return
 if(req.mode==='navigate'&&url.pathname.startsWith('/app/')){
  event.respondWith(fetch(req).catch(()=>new Response(__OFFLINE_PAGE__,{headers:{'Content-Type':'text/html;charset=UTF-8','Cache-Control':'no-store','Content-Security-Policy':"default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'"},status:503})))
  return
 }
 if(url.search||!Object.hasOwn(files,url.pathname)||!['script','style'].includes(req.destination))return
 event.respondWith(program(url.pathname))
})

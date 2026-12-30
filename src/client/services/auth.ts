import {pace,challenged,coolDown} from './read-pacing'
import {consumeTiming} from './route-performance'
import {confirmAdmin} from './decision'
import {accountRequest} from './account-request'
export interface User { id:string;email:string;role:'user'|'admin';membershipExpiresAt?:number|null;modules?:import('../../../shared/module-access').MemberModule[];membershipTier?:import('../../../shared/membership').MembershipTier;mfaEnabled:boolean }
export interface Identity { user:User;csrfToken:string }
export class ApiError extends Error { constructor(readonly status:number,readonly code:string,message:string,readonly retryAfter=0){super(message)} }
type AssetLookup={id:string;signal?:AbortSignal;check?:()=>void;resolve:(data:unknown)=>void;reject:(e:unknown)=>void}
let lookups:AssetLookup[]=[]
function checkRead(q:AssetLookup){
 q.signal?.throwIfAborted()
 q.check?.()
}
async function gatherAssets(){
 const requests=lookups
 lookups=[]
 const live=requests.filter(q=>{try{checkRead(q);return true}catch(e){q.reject(e);return false}})
 const ids=[...new Set(live.map(q=>q.id))]
 for(let i=0;i<ids.length;i+=20){
  const part=ids.slice(i,i+20)
  const jobs=live.filter(q=>part.includes(q.id))
  try{
   const valid=jobs.filter(q=>{try{checkRead(q);return true}catch(e){q.reject(e);return false}})
   if(!valid.length)continue
   const data=await api<{items:{id:string}[]}>('/assets/metadata?'+new URLSearchParams(part.map(id=>['id',id])))
   const rows=new Map(data.items.map(row=>[row.id,row]))
   for(const q of valid){
    try{checkRead(q);if(!rows.has(q.id))throw new ApiError(404,'NOT_FOUND','文件不存在或不可访问');q.resolve(rows.get(q.id))}
    catch(e){q.reject(e)}
   }
  }catch(e){for(const q of jobs)q.reject(e)}
 }
}
export async function api<T>(path:string,options:{method?:string;body?:unknown;csrf?:string;signal?:AbortSignal;confirmed?:boolean}={}):Promise<T>{
 const scope=path.startsWith('/public-downloads/')||path.startsWith('/auth/')?undefined:accountRequest()
 const read=(options.method??'GET')==='GET'&&options.body===undefined
 const asset=read&&typeof window!=='undefined'&&/^\/assets\/([a-zA-Z0-9_-]{1,100})$/.exec(path)
 if(asset&&asset[1]!=='wash-status'&&asset[1]!=='metadata'&&asset[1]!=='upload-intents'){
  return new Promise<T>((resolve,reject)=>{
   if(!lookups.length)setTimeout(gatherAssets,10)
   lookups.push({id:asset[1]!,check:scope?.check,signal:options.signal,resolve:v=>resolve(v as T),reject})
  })
 }
 const paced=read&&!!scope&&!/^\/(?:admin|auth|public-downloads)(?:\/|$)/.test(path)
 const waitRead=async()=>{
  await pace(()=>!options.signal?.aborted)
  options.signal?.throwIfAborted()
  scope?.check()
 }
 if(paced)await waitRead()
 const device:Record<string,string>=scope&&!path.startsWith('/admin/')?consumeTiming():{}
 if((path==='/auth/login'||path==='/auth/register')&&typeof window!=='undefined'){
  try{
   const storageKey='studio.login-device.v1'
   const id=localStorage.getItem(storageKey)||crypto.randomUUID()
   localStorage.setItem(storageKey,id)
   device['X-Studio-Device']=id
  }catch{ /* Storage disabled: sign-in still works, treated as a new device. */ }
 }
 const serialized=options.body===undefined?undefined:JSON.stringify(options.body)
 const send=(proof?:string)=>fetch('/api/v1'+path,{method:options.method??'GET',credentials:'same-origin',signal:options.signal,headers:{Accept:'application/json',...device,...(proof?{'X-Studio-Confirm':proof}:{}),...scope?.headers,...(options.body!==undefined?{'Content-Type':'application/json'}:{}),...(options.csrf?{'X-CSRF-Token':options.csrf}:{})},body:serialized})
 let response=await send()
 if(paced&&challenged(response)){
  coolDown()
  if(response.status!==403&&/^\/(?:assets\/metadata|points\/costs|providers|image-batches|workspace|prompts\/product-catalog|inspiration-templates(?:\/categories)?|tasks)(?:\?|$)/.test(path)){
   await waitRead()
   response=await send()
  }
  if(challenged(response))throw new ApiError(response.status,'EDGE_LIMIT','访问较频繁，暂时无法读取，请稍后重试，无需连续刷新')
 }
 if(response.status===428&&path.startsWith('/admin/')){
  const challenge=await response.json()
  scope?.check()
  if(challenge.error?.code!=='CONFIRM_CHANGE'||!challenge.data?.id)throw new Error('确认请求失败')
  const {id,operation,target,summary}=challenge.data
  if(!options.confirmed&&!await confirmAdmin(operation,target,summary,serialized,options.signal))throw new Error('已取消，未提交更改')
  scope?.check()
  response=await send(id)
 }
 let envelope:{ok:boolean;data:T;error?:{code:string;message:string}}
 try{envelope=await response.json()}catch{if(path==='/inspiration-templates/categories'&&response.status>=400&&response.status<500)throw new ApiError(response.status,'CATEGORY_DENIED','暂时无法读取分类，请稍后重试');if(path==='/auth/login'&&response.status===429)throw new ApiError(429,'RATE_LIMITED','当前网络登录请求过于频繁',Number(response.headers.get('Retry-After'))||5);throw new Error('服务响应异常，请刷新后重试')}
 scope?.check(envelope.error?.code)
 if(!response.ok||!envelope.ok)throw new ApiError(response.status,envelope.error?.code??'REQUEST_FAILED',envelope.error?.message??'请求未完成',Number(response.headers.get('Retry-After'))||0)
 return envelope.data
}
export function safeReturnPath(path:unknown,admin=false):string{
 const fallback=admin?'/admin/dashboard':'/app/home'
 if(typeof path!=='string'||path.includes('\\')||/[\u0000-\u001f]/.test(path))return fallback
 return /^\/app(?:\/|$)/.test(path)||admin&&/^\/admin(?:\/|$)/.test(path)&&!path.startsWith('/admin/login')?path:fallback
}

import {shallowRef} from 'vue'
export const identity=shallowRef(null)
export const pricing=shallowRef(null)
export function displayModel(id,purpose){
 const catalog=pricing.value?.choices||{}
 const entry=catalog[purpose]?.model===id?catalog[purpose]:Object.values(catalog).find(m=>m.model===id)
 return entry?.displayName||entry?.model||(pricing.value?'个人模型':id)
}
export const modelLabel={text:'文本',vision:'识图分析',image_generation:'图片生成',image_edit:'参考图编辑',video:'视频生成'}
export const storage={
 getItem:key=>localStorage.getItem('commerce:'+identity.value.user.id+':'+key),
 setItem:(key,value)=>localStorage.setItem('commerce:'+identity.value.user.id+':'+key,value)
}
// The local marker is not serialised into the server-approved plan.
const quoteProfile=Symbol('quoteProfile')
export {quoteProfile as quoteKey}
export function markQuote(value,profile){
 if(value&&typeof value==='object')Object.defineProperty(value,quoteProfile,{value:profile})
 return value
}
export function checkQuote(value){
 if(!value||value[quoteProfile]!==pricing.value?.profile)throw Error('模型配置已变化，请重新核对调用计划')
}
function paidSteps(plan){
 const list=plan.summary?.flatMap(s=>s.plans||[s])||[
  ...(plan.cloud?.steps||[]),
  ...(plan.video?.steps||[]).filter(s=>s.status==='new').map(s=>({...s,purpose:'video'})),
  ...(plan.purpose?[plan]:[])
 ]
 return list.filter(s=>!s.reuse)
}
export function destinations(plan){
 const catalog=pricing.value?.choices||{}
 return [...new Set(paidSteps(plan).map(s=>{
  const purpose=s.purpose==='generate'?'image_generation':s.purpose
  const route=s.route?pricing.value?.alternatives?.[purpose]?.find(r=>r.route===s.route):catalog[purpose]
  return route?.channel?route.channel+' · '+(route.displayName||route.model):''
 }).filter(Boolean))].join('、')
}
export function estimate(plan,_original=false,compact=false){
 const count=paidSteps(plan).length
 if(!count)return '复用已有结果或本地制作'
 return '预计调用 '+count+' 次'+(compact?'':' · 由模型供应商按实际使用计费')
}
export async function signIn(){
 const r=await fetch('/api/v1/auth/me',{cache:'no-store'})
 if(!r.ok){location.replace('/login?redirect=%2Fapp%2Fcommerce');return false}
 identity.value=(await r.json()).data
 const verify=async()=>{
  if(document.hidden)return
  const check=await fetch('/api/v1/auth/me',{cache:'no-store'}).catch(()=>null)
  if(check&&(!check.ok||(await check.json()).data?.user?.id!==identity.value.user.id))location.replace('/app/commerce')
 }
 document.addEventListener('visibilitychange',verify)
 window.addEventListener('pageshow',e=>{if(e.persisted)verify()})
 return true
}

export async function mediaBlob(path,data){
 const account=identity.value
 const headers={'Content-Type':'application/json','X-Studio-Account':account.user.id,'X-CSRF-Token':account.csrfToken}
 const r=await fetch('/api/v1/commerce/api/'+path,{method:'POST',headers,body:JSON.stringify(data)})
 if(!r.ok){
  const v=await r.json().catch(()=>({}))
  throw Error(v.error?.message||v.message||v.error||'无法处理音视频')
 }
 return r.blob()
}

// The editor runs in its own Vue app. Keep account checks and CSRF on the
// same gallery endpoints as the studio, without creating a second session.
export async function galleryRequest(path,body){
 const account=identity.value
 const headers={'X-Studio-Account':account.user.id,Accept:'application/json'}
 const res=await fetch('/api/v1'+path,body===undefined?{headers,cache:'no-store'}:{
  method:'POST',headers:{...headers,'X-CSRF-Token':account.csrfToken,'Content-Type':'application/json'},body:JSON.stringify(body)
 })
 const result=await res.json()
 if(identity.value.user.id!==account.user.id)throw Error('账号已切换，请刷新画布')
 if(!res.ok||!result.ok)throw Error(result.error?.message||'暂时无法读取画廊，请重试')
 return result.data
}

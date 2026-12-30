import {readBytes} from '../http/body'
import {AuthError} from '../auth/errors'
import type {OfficialDay,UsageKey,ReportCounts} from '../../shared/openai-billing'

export const keyIdentifier=(id:unknown):id is string=>typeof id==='string'&&/^key[_-][a-zA-Z0-9_-]{3,150}$/.test(id)
const failure=(message:string):never=>{throw new AuthError(502,'OPENAI_REPORT',message)}
const malformed=():never=>failure('官方数据缺失或分组不符，未更新上次账单')
const count=(n:unknown)=>typeof n==='number'&&Number.isSafeInteger(n)&&n>=0?n:malformed()

// Only these fixed read endpoints ever receive the billing credential.
async function buckets(secret:string,day:string,kind:'costs'|'usage/images'|'usage/completions',keyId?:string,models:string[]=[]){
 const start=Date.parse(day+'T00:00:00Z')/1000
 const url=new URL('https://api.openai.com/v1/organization/'+kind)
 const query=url.searchParams
 query.set('start_time',String(start))
 // A partial UTC day can yield an empty costs page. Request one full bucket
 // from midnight and validate its bounds, including the current day.
 for(const model of models)query.append('models',model)
 query.set('bucket_width','1d')
 query.set('limit','1')
 if(keyId)query.set('api_key_ids',keyId)
 query.append('group_by','api_key_id')
 query.append('group_by',kind==='costs'?'line_item':'model')
 const signal=AbortSignal.timeout(12000),results:any[]=[]
 try{
  for(let page=0;page<6;page++){
   const response=await fetch(url.toString(),{method:'GET',headers:{Authorization:'Bearer '+secret},signal,redirect:'manual',credentials:'omit'})
   if(!response.ok){
    await response.body?.cancel()
    if(response.status>=300&&response.status<400)failure('OpenAI 查询发生重定向，已阻止转发账单密钥')
    if(response.status===403)failure('缺少用量或费用读取权限，请检查组织 Admin Key 的 Usage Read')
    if(response.status===401)failure('账单密钥无效或已撤销，请重新配置')
    if(response.status===429)failure('官方查询限流，请稍后刷新')
    failure('官方账单查询失败（HTTP '+response.status+'），请检查组织与分组权限')
   }
   const data=JSON.parse(new TextDecoder().decode(await readBytes(response,1024*1024,signal)))
   if(!Array.isArray(data.data)||typeof data.has_more!=='boolean')malformed()
   for(const bucket of data.data){
    if(bucket.start_time!==start||!Number.isInteger(bucket.end_time)||bucket.end_time<=start||bucket.end_time>start+86400||!Array.isArray(bucket.results))malformed()
    for(const r of bucket.results){
     if(!r||keyId&&r.api_key_id!==keyId)malformed()
     results.push(r)
    }
   }
   if(!data.has_more)return results
   if(typeof data.next_page!=='string'||!data.next_page||data.next_page.length>1000||query.get('page')===data.next_page)malformed()
   query.set('page',data.next_page)
  }
  return malformed()
 }catch(e){
  if(e instanceof AuthError&&e.code==='OPENAI_REPORT')throw e
  const label=kind==='costs'?'费用':'图片用量'
  if(signal.aborted)return failure('OpenAI '+label+'查询超时，请稍后重试')
  if(e instanceof SyntaxError)return failure('OpenAI '+label+'响应格式异常，请检查网络或代理')
  return failure('连接 OpenAI '+label+'接口失败，请检查本机网络或证书')
 }
}
function modelName(m:unknown){
 return typeof m==='string'&&/^[a-z0-9][a-z0-9._:/-]{0,119}$/i.test(m)&&!/^sk-/i.test(m)?m:'unknown'
}
// Some GPT Image models report token-based requests under Completions.
// Only count models submitted locally, never infer image counts from requests.
async function imageUsage(secret:string,day:string,keyId:string|undefined,models:string[]){
 const native=await buckets(secret,day,'usage/images',keyId)
 const missing=models.filter(m=>/^gpt-image-[a-z0-9.-]{1,100}$/i.test(m)&&(!keyId||!native.some(r=>r.model===m)))
 if(!missing.length)return native
 const rows=await buckets(secret,day,'usage/completions',keyId,missing)
 for(const r of rows){
  if(missing.includes(r.model)&&!native.some(n=>n.api_key_id===r.api_key_id&&n.model===r.model))native.push({api_key_id:r.api_key_id,model:r.model,num_model_requests:r.num_model_requests,images:null})
 }
 return native
}
function addCounts(t:ReportCounts,r:{images:unknown;num_model_requests:unknown}){
 t.requests+=count(r.num_model_requests)
 t.images=t.images===null||r.images===null?null:t.images+count(r.images)
}
export async function findUsageKeys(secret:string,day:string,models:string[]=[]){
 const keys=new Map<string,UsageKey>()
 for(const r of await imageUsage(secret,day,undefined,models)){
  if(!keyIdentifier(r.api_key_id))continue
  const id=r.api_key_id,m=modelName(r.model)
  const row=keys.get(id)??{id,requests:0,images:0,models:[] as string[]}
  addCounts(row,r)
  if(!row.models.includes(m))row.models.push(m)
  keys.set(id,row)
 }
 return [...keys.values()].sort((a,b)=>b.requests-a.requests).slice(0,100)
}
export async function officialDay(secret:string,day:string,keyId:string,submitted:string[]=[]):Promise<OfficialDay>{
 if(!keyIdentifier(keyId))return malformed()
 const models:Record<string,ReportCounts>=Object.create(null)
 const totals:ReportCounts={requests:0,images:0}
 let usd=0,imageUsd=0,imageRows=0,mixed=false
 const items:NonNullable<OfficialDay['items']>=[]
 const [usage,costs]=await Promise.all([imageUsage(secret,day,keyId,submitted),buckets(secret,day,'costs',keyId)])
 for(const r of usage){
  const name=modelName(r.model)
  const m=models[name]??={requests:0,images:0}
  addCounts(m,r);addCounts(totals,r)
 }
 for(const r of costs){
  const amount=r.amount?.value
  if(r.amount?.currency?.toLowerCase()!=='usd'||typeof amount!=='number'||!Number.isFinite(amount)||Math.abs(amount)>1e7)malformed()
  usd+=amount
  const line=typeof r.line_item==='string'?r.line_item.trim():''
  const label=r.model||line.split(',')[0].trim().replace(/ (image|text)$/i,'')
  if(Object.hasOwn(models,label)&&label!=='unknown'){
   imageUsd+=amount;imageRows++
   const parts=line.match(/ (image|text),\s*(cached input|input|output)$/i)
   if(parts){
    const kind=parts[1].toLowerCase()==='image'?'图片':'文本'
    const side=parts[2].toLowerCase()
    items.push({model:label,label:kind+(side==='output'?'输出':side==='input'?'输入':'缓存输入'),usd:amount})
   }
  }
  else mixed=true
 }
 const partial=Object.keys(models).some(m=>items.some(i=>i.model===m)&&!items.some(i=>i.model===m&&i.label==='图片输出'))
 return {...totals,models,...(items.length?{items,partial}:{}),usd:costs.length?usd:null,imageUsd:imageRows?imageUsd:null,mixed}
}

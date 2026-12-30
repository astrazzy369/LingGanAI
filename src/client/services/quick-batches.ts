import {api} from './auth'
import type {Ticket} from './studio-jobs'

// Persist the dispatch envelope before any payable POST. Do not copy the prompt,
// result, credentials or image bytes to browser storage. A draft belongs to its
// original account; the server validates its version and owner again at enqueue.
export type QuickKind='single'|'reverse'
type QuickInput={taskId:string;expectedVersion:number;directPrompt:true;autoSave:true}|{assetId:string}
export type QuickBatch={
 id:string
 kind:QuickKind
 at:number
 unit:number
 route:{modelId:string;credentialVersion:number;mappingVersion:number}
 rows:{token:string;input:QuickInput;ticket?:string}[]
}
export function quickKey(owner:string,kind:QuickKind){return 'linggan.quick.v1.'+owner+'.'+kind}
const token=/^[A-Za-z0-9_-]{16,100}$/
export function loadQuick(key:string):QuickBatch|undefined{
 const raw=localStorage.getItem(key)
 if(!raw)return
 const bad=()=>new Error('待确认记录无法读取。请先在任务队列核对原单，勿重复提交。')
 let v:QuickBatch
 try{v=JSON.parse(raw)}catch{throw bad()}
 if(!v||!['single','reverse'].includes(v.kind)||!key.endsWith('.'+v.kind)||!token.test(v.id)||
    !Number.isSafeInteger(v.at)||!Number.isSafeInteger(v.unit)||v.unit<0||
    typeof v.route?.modelId!=='string'||!Number.isSafeInteger(v.route.mappingVersion)||!Number.isSafeInteger(v.route.credentialVersion)||
    !Array.isArray(v.rows)||!v.rows.length||v.rows.length>(v.kind==='single'?4:1)||
    new Set(v.rows.map(item=>item?.token)).size!==v.rows.length||
    !v.rows.every(item=>item&&token.test(item.token)&&item.input&&
       (v.kind==='reverse'?'assetId'in item.input&&typeof item.input.assetId==='string':
        'taskId'in item.input&&typeof item.input.taskId==='string'&&Number.isSafeInteger(item.input.expectedVersion))))throw bad()
 return v
}
export function beginQuick(key:string,kind:QuickKind,route:QuickBatch['route'],unit:number,inputs:QuickInput[]):QuickBatch{
 const value:QuickBatch={id:crypto.randomUUID(),kind,route,unit,at:Date.now(),rows:inputs.map(input=>({input,token:crypto.randomUUID()}))}
 if(loadQuick(key))throw new Error('还有上一批待核对的任务，请先查询原单。')
 localStorage.setItem(key,JSON.stringify(value))
 if(loadQuick(key)?.id!==value.id)throw new Error('未能保存请求记录，本次未提交。')
 return value
}
export function clearQuick(key:string,batch:QuickBatch){
 if(loadQuick(key)?.id===batch.id)localStorage.removeItem(key)
}
export async function lookupQuick(batch:QuickBatch,csrf:string){
 const result=await api<{items:{position:number;id:string|null;taskId:string|null}[]}>('/jobs/lookup',{
  method:'POST',csrf,body:{kind:batch.kind,tokens:batch.rows.map(item=>item.token)}})
 if(result?.items?.length!==batch.rows.length)throw new Error('查询结果不完整，请重新核对。')
 batch.rows.forEach((item,i)=>{
  const hit=result.items[i]
  if(hit?.position!==i||(hit.id!==null&&(!hit.id||typeof hit.id!=='string'||
     'taskId'in item.input&&item.input.taskId!==hit.taskId)))throw new Error('记录不匹配，请先查看任务队列。')
  if(hit.id)item.ticket=hit.id
 })
}
export async function sendQuick(batch:QuickBatch,csrf:string,valid:()=>boolean){
 const sent:Ticket[]=[]
 const calls=await Promise.allSettled(batch.rows.map(async item=>{
  if(item.ticket||!valid())return
  // Rebuild a strict allowlist, including when restoring browser data.
  const {modelId,credentialVersion,mappingVersion}=batch.route
  const input='assetId'in item.input?{assetId:item.input.assetId}:
   {taskId:item.input.taskId,expectedVersion:item.input.expectedVersion,autoSave:true,directPrompt:true}
  const ticket=await api<Ticket>('/jobs',{method:'POST',csrf,body:{
   kind:batch.kind,modelId,credentialVersion,mappingVersion,...input,idempotencyKey:item.token}})
  if(!ticket?.id)throw new Error('提交结果待确认，请先查询原单')
  item.ticket=ticket.id
  sent.push(ticket)
 }))
 return {sent,error:calls.find(call=>call.status==='rejected')?.reason}
}

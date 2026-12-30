import {computed,onMounted,onBeforeUnmount,shallowRef,ref,watch} from 'vue'
import {useAuthStore} from '../stores/auth'
import {api} from './auth'
import type {Mapping,ProviderStatus} from './providers'
import type {BillingModule} from '../../../shared/billing-modules'
import type {ImageBatch} from './image-batches'

export type QuoteLine={lockedCopy?:ImageBatch['lockedCopy'];module?:BillingModule;model?:Mapping;count:number;copyCount?:number;videoKey?:string}
const route=(m:Mapping)=>JSON.stringify([m.purpose,m.credentialVersion,m.modelId,m.version])

export function quotedPoints(lines:QuoteLine[],latest?:Mapping[],list=false){
 let sum=0
 for(const {model,count,videoKey,module,lockedCopy} of lines){
  if(count===0)continue
  if(!model||!Number.isSafeInteger(count)||count<0)return
  const current=latest?latest.find(m=>m.usable&&route(m)===route(model)):model
  if(!current)return
  const prices=list?current.videoListHolds:current.videoHolds
  const pair=lockedCopy||module&&current.moduleHolds?.[module]||current
  const unit=prices&&videoKey?prices[videoKey]:list?pair.listHold:pair.hold
  if(unit==null||!Number.isSafeInteger(unit)||unit<0)return
  sum+=unit*count
  if(!Number.isSafeInteger(sum))return
 }
 return sum
}

export function remainingCounts(job:ImageBatch){
 const counts:Record<string,number>={}
 for(const item of job.items){
  if(item.status!=='pending')continue
  const purpose=item.stage==='analysis'&&!job.input.threeStages?'vision':item.stage!=='image'?'text':
   job.input.groups[item.groupIndex]?.referenceId?'image_edit':'image_generation'
  counts[purpose]=(counts[purpose]??0)+1
 }
 return counts
}

// The same text mapping can be used by three differently priced steps in one batch.
export function batchLines(counts:Record<string,number>,full:boolean,three:boolean,model:(purpose:string)=>Mapping|undefined,active?:ImageBatch){
 const lines:QuoteLine[]=[]
 const add=(p:string,module:BillingModule,count:number)=>{if(count>0)lines.push({model:model(p),module,count})}
 const left=(stage:string)=>active!.items.filter(i=>i.stage===stage&&i.status==='pending').length
 const copy=active?left('copywriting'):Number(full)
 const observe=active?left('analysis'):three?counts.image_edit??0:counts.vision??0
 const plan=active?left('plan'):(counts.text??0)-copy-(three?observe:0)
 if(copy&&active?.lockedCopy)lines.push({model:model('text'),module:'fullCopy',count:copy,lockedCopy:active.lockedCopy})
 else add('text','fullCopy',copy)
 add((active?active.input.threeStages:three)?'text':'vision',full?'fullObserve':'observe',observe)
 add('text',full?'fullPlan':'plan',plan)
 for(const p of ['image_edit','image_generation'])add(p,full?'fullImage':'image',counts[p]??0)
 return lines
}

export function useGenerationPoints(lines:()=>QuoteLine[],error:{value:string},onStatus?:(data:ProviderStatus)=>void){
 const auth=useAuthStore(),latest=shallowRef<Mapping[]>(),offline=ref(false),checking=ref(false)
 const controller=new AbortController()
 const identity=()=>JSON.stringify([auth.user?.id,auth.identityEpoch])
 const owner=identity()
 const active=()=>!controller.signal.aborted&&identity()===owner
 const rows=computed(lines)
 const signature=()=>JSON.stringify(rows.value.map(({model,count,videoKey,copyCount,module})=>[module,model&&route(model),count,videoKey,copyCount]))
 const eligible=()=>rows.value.some(l=>l.model&&l.count>0)
 const value=(single=false,list=false)=>offline.value?undefined:quotedPoints(
  single?rows.value.map(l=>({...l,count:1,copyCount:1})):rows.value,latest.value,list)
 const label=(single=false)=>{
  if(!eligible())return
  return {hold:value(single),listHold:value(single,true)}
 }
 let sequence=0,timer:ReturnType<typeof setInterval>|undefined
 async function refresh(){
  if(!active()||!eligible())return
  const turn=++sequence
  try{
   const data=await api<ProviderStatus>('/providers',{signal:controller.signal})
   if(active()&&turn===sequence){latest.value=data.mappings;onStatus?.(data);offline.value=false}
  }catch{if(active()&&turn===sequence)offline.value=true}
 }
 function background(){
  if(!document.hidden&&!checking.value)void refresh()
 }
 watch(identity,()=>{controller.abort();latest.value=undefined;offline.value=true})
 onMounted(()=>{
  timer=setInterval(background,60000)
  window.addEventListener('focus',background)
  document.addEventListener('visibilitychange',background)
 })
 onBeforeUnmount(()=>{
  controller.abort()
  clearInterval(timer)
  window.removeEventListener('focus',background)
  document.removeEventListener('visibilitychange',background)
 })
 async function verify(single=false){
  if(checking.value||!active())return false
  const before=value(single),previousList=value(single,true),selection=signature()
  checking.value=true
  try{
   await refresh()
   if(!active())return false
   const after=value(single)
   if(offline.value)error.value='模型配置暂时无法更新，请稍后重试，本次未提交。'
   else if(after===undefined||!eligible())error.value='当前模型或调用配置已变更，请刷新后重新选择。本次未提交。'
   else if(after!==before||previousList!==value(single,true)||selection!==signature())error.value='生成设置或模型配置已更新，请核对所选模型后再点击生成。'
   else return true
   return false
  }finally{checking.value=false}
 }
 function fullCopyPoints(model?:Mapping){
  return quotedPoints([{model,module:'fullCopy',count:1}],latest.value)
 }
 return {fullCopyPoints,pointLabel:computed(()=>label()),unitLabel:computed(()=>label(true)),checking,verify}
}

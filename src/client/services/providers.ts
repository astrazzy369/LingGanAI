import {type ModelOptions,type EndpointConfig} from '../../../shared/custom-api'
import {shallowRef} from 'vue'
import {type Classification,type ModelGroup,modelGroup,groupForPurpose,canBind} from '../../../shared/model-groups'
import {allowedModel,type ModelLimits} from '../../../shared/model-limits'
import {api} from './auth'
export interface Capability{sources?:Record<string,Capability>;profiles?:Record<string,Capability>;status:'unverified'|'verified'|'unsupported'|'failed'|'unknown';verifiedAt?:number|null;errorCode?:string|null}
export interface ProviderModel{options?:ModelOptions;enabled?:boolean;directoryOnly?:boolean;classification?:Classification;id:string;name:string;source:string;credentialId?:string;credentialVersion?:number;keyName?:string;keyLast4?:string|null;capabilities:Record<string,Capability>}
export interface Mapping{options?:ModelOptions;enabled?:boolean;moduleHolds?:Partial<Record<import('../../../shared/billing-modules').BillingModule,{hold:number|null;listHold:number|null}>>;published?:boolean;displayName?:string;provider?:string;listHold?:number|null;videoListHolds?:Record<string,number|null>;hold?:number|null;videoHolds?:Record<string,number|null>;group?:ModelGroup;usable?:boolean;directUse?:boolean;purpose:string;modelId:string;version:number;credentialVersion:number;credentialId?:string;keyName?:string;keyLast4?:string|null}
export interface ProviderCredential extends Partial<EndpointConfig>{provider?:import('../../../shared/model-billing').Vendor;id?:string;name?:string;isDefault?:boolean;configured:boolean;last4:string|null;version:number;status:string;updatedAt:number|null;lastTestedAt:number|null;errorCode:string|null}
export interface ProviderStatus{liveVision?:Mapping;localImageLab?:boolean;threeStages?:boolean;platform?:boolean;liveMinimums?:Record<string,number>;bindingVersions?:Record<string,number>;modelLimits?:ModelLimits;choices?:Mapping[];selectionKey?:string;provider:string;baseUrl:string;encryptionReady:boolean;credential:ProviderCredential;credentials?:ProviderCredential[];mappings:Mapping[]}
export interface ProviderRun{id:string;status:string;modelId:string;kind?:string;capability:string;feature?:string;result:Record<string,any>|null;errorCode?:string|null;errorMessage?:string|null;promptVersionId?:string|null;providerRequestId?:string|null;usage:{inputTokens:number|null;outputTokens:number|null;totalTokens:number|null};createdAt?:number;latencyMs?:number|null}
export const mappingKey=(m:Mapping)=>JSON.stringify([m.credentialVersion,m.modelId])
// Retain deliberate task selections only while that purpose's default is unchanged.
export const modelSelectionKey=(state:Pick<ProviderStatus,'choices'|'selectionKey'>,purpose:string)=>{
 const first=state.choices?.find(m=>m.purpose===purpose)
 return state.selectionKey+purpose+':'+(first?mappingKey(first):'')
}
const visibleModels=shallowRef<Mapping[]>([])
export function modelTitle(id?:string,purpose?:string,version?:number){
 if(!id)return '暂无可用模型'
 const list=visibleModels.value.filter(m=>m.modelId===id&&(!purpose||purpose===m.purpose)&&(!version||version===m.credentialVersion))
 const names=new Set(list.map(m=>m.displayName||m.modelId))
 return names.size===1?[...names][0]:'个人模型'
}
export async function providerStatus(signal?:AbortSignal,credentialId?:string,scope?:string){
 const data=await api<ProviderStatus>('/providers'+(credentialId?'?credentialId='+encodeURIComponent(credentialId):''),{signal})
 visibleModels.value=data.mappings
 if(!scope)return data
 const choices=data.mappings.filter(m=>{
  if(m.purpose==='video'&&!m.options)return false
  if(m.enabled===false||m.options&&!m.options.purposes.includes(m.purpose))return false
  const group=m.options?groupForPurpose(m.purpose):m.group??modelGroup({id:m.modelId})
  return canBind({id:m.modelId,classification:m.options?{source:'admin',group,purposes:m.options.purposes}:undefined},m.purpose)&&(!group||group===groupForPurpose(m.purpose))&&m.usable&&allowedModel(data.modelLimits??{},m.purpose,m.modelId,scope.startsWith('topics:'))
 })
 const selectionKey='studio.model:'+data.credential.id+':'+scope+':'
 const mappings=[...choices]
 for(const purpose of new Set(choices.map(m=>m.purpose))){
  let saved:string|null=null
  try{saved=sessionStorage.getItem(modelSelectionKey({choices,selectionKey},purpose))}catch{/* Private browsing */}
  const index=mappings.findIndex(m=>m.purpose===purpose&&mappingKey(m)===saved)
  if(index>0)mappings.unshift(...mappings.splice(index,1))
 }
 return {...data,choices,mappings,selectionKey,liveVision:mappings.find(m=>m.purpose==='vision')}
}
export const providerModels=(signal?:AbortSignal,credentialId?:string)=>api<{items:ProviderModel[]}>('/providers/openai/models'+(credentialId?'?credentialId='+encodeURIComponent(credentialId):''),{signal})
// Member copywriting records intentionally omit model and usage details.
export type MemberRun<Result>=Pick<ProviderRun,'id'|'status'|'createdAt'|'errorCode'|'errorMessage'>&{result:Result|null}
export function memberOutcome(run:Pick<ProviderRun,'status'|'errorMessage'>){
 if(run.status==='succeeded')return '已生成，可查看结果'
 if(run.status==='submitted')return '正在处理中，请稍后刷新'
 return run.errorMessage||'生成未完成，请先刷新记录核对结果'
}
export type ProviderHistoryItem=Pick<ProviderRun,'id'|'status'|'capability'>&Partial<Pick<ProviderRun,'modelId'|'usage'|'feature'|'createdAt'|'latencyMs'|'providerRequestId'|'errorMessage'>>
export const providerHistory=(signal?:AbortSignal)=>api<{items:ProviderHistoryItem[];nextOffset:number|null}>('/providers/openai/runs?limit=20',{signal})
export const capabilityLabel:Record<string,string>={vision:'识图分析',text:'文本',image_generation:'图片生成',image_edit:'图片编辑',video:'视频'}
export const capabilityStatus:Record<string,string>={unverified:'待验证',verified:'已通过探测',unsupported:'未开放',failed:'探测失败',unknown:'状态未知'}
export function callOutcome(run:ProviderRun){return run.status==='succeeded'?'调用成功，已记录版本与输出':run.status==='submitted'?'调用正在处理，请查询记录后再操作':run.errorMessage??'调用未完成，请核对个人 API 调用记录后再决定是否发起新请求'}

export type EndpointDraft=EndpointConfig & {name:string;key:string}
export function endpointDraft(value?:ProviderCredential):EndpointDraft{
 return {baseUrl:value?.baseUrl??'https://api.openai.com/v1',auth:value?.auth??'bearer',mediaHosts:[...(value?.mediaHosts??[])],name:value?.name??'',key:''}
}
export function credentialBody(draft:EndpointDraft){
 const {baseUrl,auth,mediaHosts}=draft
 return {baseUrl:baseUrl.trim(),auth,mediaHosts,key:auth==='none'?'':draft.key.trim()}
}
export async function addEndpoint(draft:EndpointDraft,idempotencyKey:string,csrf:string){
 const name=draft.name.trim()||new URL(draft.baseUrl).host.slice(0,60)
 return api<ProviderStatus>('/providers/openai/credentials',{method:'POST',csrf,body:{name,...credentialBody(draft),idempotencyKey}})
}
export function mappingLabel(m:Mapping,choices:Mapping[]=[]){
 const name=m.displayName||m.modelId
 if(!choices.some(x=>x!==m&&x.purpose===m.purpose&&x.credentialVersion!==m.credentialVersion&&
   (x.modelId===m.modelId||(x.displayName||x.modelId)===name)))return name
 return [name,m.keyName,m.keyLast4?'•••• '+m.keyLast4:'', '#'+m.credentialVersion].filter(Boolean).join(' · ')
}
export interface PersonalCall {
 id:string;modelId:string;feature:string;capability:string;credentialVersion:number;createdAt:number;status:string
 latencyMs:number|null;errorMessage?:string|null;errorCode:string|null;providerRequestId:string|null;inputTokens:number|null;outputTokens:number|null;totalTokens:number|null;outputCount:number|null;micros:number|null
}
export const personalHistory=(signal:AbortSignal,offset=0)=>api<{total:number;items:PersonalCall[]}>('/providers/history?limit=50&offset='+offset,{signal})

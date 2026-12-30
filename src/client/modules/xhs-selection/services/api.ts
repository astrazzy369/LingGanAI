import {accountRequest} from '../../../services/account-request'
import {useAuthStore} from '../../../stores/auth'
import type { StoredHotspotPage,StoredHotspotQuery,HotspotWorkPage,HotspotWorkQuery } from '../../../../../shared/xhs-hotspots'
import type { Summary,RankedNote,Snapshot,Note,CommentData,SavedNote,Candidate,Trends,SelectionAnalysis } from '../types'
const base='/api/v1/xhs-selection'
export async function api<T>(path:string,options:RequestInit={}) {
  const auth=useAuthStore(),epoch=auth.identityEpoch
  const scope=accountRequest()
  const headers=new Headers(options.headers);headers.set('Content-Type','application/json')
  if(scope)for(const [key,value] of Object.entries(scope.headers))headers.set(key,value)
  if(!['GET','HEAD'].includes(options.method??'GET'))headers.set('X-CSRF-Token',auth.csrfToken)
  const response=await fetch(base+path,{...options,credentials:'same-origin',headers})
  const result=await response.json()
  scope?.check(result.error?.code)
  if(auth.identityEpoch!==epoch)throw new Error('账户已变化，请刷新后重试')
  if(!response.ok||!result.ok)throw Object.assign(new Error(result.error?.message??'服务暂时不可用'),{code:result.error?.code})
  return result.data as T
}
export const selectionApi={
  hotspotWorks:(query:HotspotWorkQuery,signal?:AbortSignal)=>api<HotspotWorkPage>('/hotspots/works',{method:'POST',body:JSON.stringify(query),signal}),
  hotspots:(query:StoredHotspotQuery,signal?:AbortSignal)=>api<StoredHotspotPage>('/hotspots',{method:'POST',body:JSON.stringify(query),signal}),
  importProduct:(id:string)=>api<{id:string}>('/candidates/'+encodeURIComponent(id)+'/import-product',{method:'POST',body:'{}'}),
  summary:(date='',signal?:AbortSignal)=>api<Summary>('/summary'+(date?'?date='+date:''),{signal}),
  rankings:(query:URLSearchParams,signal?:AbortSignal)=>api<{items:RankedNote[];total:number;page:number;limit:number}>('/rankings?'+query,{signal}),
  note:(id:string,signal?:AbortSignal)=>api<{note:Note;snapshots:Snapshot[];saved:{id:string;folder_name:string;note:string}|null}>('/notes/'+encodeURIComponent(id),{signal}),
  commentNotes:(signal?:AbortSignal)=>api<{id:string;title:string;sample:boolean}[]>('/comment-notes',{signal}),
  comments:(id:string,signal?:AbortSignal,task='')=>api<CommentData>('/notes/'+encodeURIComponent(id)+'/comments'+(task?'?task='+encodeURIComponent(task):''),{signal}),
  analysis:(id:string,date:string,category:string,signal?:AbortSignal)=>api<SelectionAnalysis>('/notes/'+encodeURIComponent(id)+'/analysis?'+new URLSearchParams({date,category}),{signal}),
  trends:(signal?:AbortSignal,query=new URLSearchParams())=>api<Trends>('/trends?'+query,{signal}),
  saved:(signal?:AbortSignal)=>api<SavedNote[]>('/saved-notes',{signal}),
  save:(note_id:string,folder_name?:string,note?:string)=>api<{id:string}>('/saved-notes',{method:'POST',body:JSON.stringify({note_id,folder_name,note})}),
  removeSaved:(id:string)=>api('/saved-notes/'+encodeURIComponent(id),{method:'DELETE',body:'{}'}),
  candidates:(signal?:AbortSignal)=>api<Candidate[]>('/candidates',{signal}),
  candidate:(value:Partial<Candidate>)=>api<Candidate>('/candidates'+(value.id?'/'+encodeURIComponent(value.id):''),{method:value.id?'PATCH':'POST',body:JSON.stringify(value)}),
  removeCandidate:(id:string)=>api('/candidates/'+encodeURIComponent(id),{method:'DELETE',body:'{}'})
}

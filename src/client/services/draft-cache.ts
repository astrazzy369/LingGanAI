import type {RecordInput} from './business'
export interface CachedDraft{userId:string;taskId:string;version:number;input:RecordInput;changedAt:number;tabId?:string;revision?:string}
export function protectDraftUnload(event:Event,state:{dirty:boolean;cached:boolean;saving:boolean}){
 if(state.saving||state.dirty&&!state.cached){event.preventDefault();(event as BeforeUnloadEvent).returnValue=''}
}
let database:Promise<IDBDatabase>|undefined
const key='linggan-draft-tab-id'
let storage:Storage|undefined
try{if(typeof window!=='undefined')storage=window.sessionStorage}catch{}
let tabId:string=crypto.randomUUID()
try{tabId=storage?.getItem(key)??tabId}catch{storage=undefined}
function rememberPartition(){try{storage?.setItem(key,tabId)}catch{storage=undefined}}
rememberPartition()
const revisions=new Map<string,string>()
const revisionKey=(userId:string,taskId:string)=>'linggan-draft-revision:'+JSON.stringify([userId,taskId])
function currentRevision(userId:string,taskId:string){const key=revisionKey(userId,taskId);try{return storage?.getItem(key)??revisions.get(key)}catch{return revisions.get(key)}}
// Invalidate synchronously before queuing IDB work; reload must not resurrect an older write.
export function beginDraftMutation(userId:string,taskId:string){const key=revisionKey(userId,taskId),revision=crypto.randomUUID();revisions.set(key,revision);try{storage?.setItem(key,revision)}catch{storage=undefined}return revision}
// Duplicated tabs may inherit sessionStorage: an existing live tab claims its ID.
const nonce=crypto.randomUUID(),channel=typeof window!=='undefined'&&typeof BroadcastChannel!=='undefined'?new BroadcastChannel('linggan-draft-partitions'):undefined
const partitionReady=new Promise<void>(resolve=>{
 if(!channel){resolve();return}
 channel.addEventListener('message',event=>{if(event.data?.id!==tabId)return;if(event.data.type==='probe')channel.postMessage({type:'claimed',id:tabId,target:event.data.nonce});else if(event.data.type==='claimed'&&event.data.target===nonce){tabId=crypto.randomUUID();rememberPartition()}})
 channel.postMessage({type:'probe',id:tabId,nonce});setTimeout(resolve,50)
})
function db(){
 if(database)return database
 const pending=new Promise<IDBDatabase>((resolve,reject)=>{
  const request=indexedDB.open('linggan-account-drafts',2);let settled=false
  const fail=(error:unknown)=>{if(!settled){settled=true;reject(error)}}
  request.onupgradeneeded=()=>{if(settled){request.transaction?.abort();return}if(!request.result.objectStoreNames.contains('drafts-by-tab'))request.result.createObjectStore('drafts-by-tab',{keyPath:['userId','taskId','tabId']})}
  request.onsuccess=()=>{const connection=request.result;if(settled){connection.close();return}settled=true;connection.onversionchange=()=>{connection.close();if(database===pending)database=undefined};resolve(connection)}
  request.onerror=()=>fail(request.error)
  request.onblocked=()=>fail(new Error('本地草稿存储被旧页面占用，请关闭旧页面后重试'))
 })
 database=pending
 void pending.catch(()=>{if(database===pending)database=undefined})
 return pending
}
async function transaction<T>(mode:IDBTransactionMode,run:(store:IDBObjectStore)=>IDBRequest<T>):Promise<T>{await partitionReady;const database=await db();return new Promise((resolve,reject)=>{const tx=database.transaction('drafts-by-tab',mode),request=run(tx.objectStore('drafts-by-tab'));tx.oncomplete=()=>resolve(request.result);tx.onerror=()=>reject(tx.error);tx.onabort=()=>reject(tx.error)})}
export const readDraft=async(userId:string,taskId:string)=>{const value=await transaction<CachedDraft|undefined>('readonly',s=>s.get([userId,taskId,tabId])),revision=currentRevision(userId,taskId);return revision&&value?.revision!==revision?undefined:value}
export const cacheDraft=(draft:CachedDraft)=>transaction('readwrite',s=>s.put({...draft,tabId}))
export const removeDraft=(userId:string,taskId:string)=>transaction('readwrite',s=>s.delete([userId,taskId,tabId]))

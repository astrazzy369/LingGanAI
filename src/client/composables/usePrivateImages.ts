import {ref} from 'vue'
import {api} from '../services/auth'
import type {Asset} from '../services/business'

// Refresh and pagination share a request generation; uploads completed during a
// delayed page must survive, while older responses cannot overwrite a refresh.
export function usePrivateImages(){
 const assets=ref<Asset[]>([]),nextOffset=ref<number|null>(null),uploads=new Map<string,{asset:Asset;revision:number}>()
 let request=0,revision=0
 const image=(a:Asset)=>a.available&&a.expiresAt>Date.now()&&a.contentType.startsWith('image/')&&a.assetType!=='generated_video'
 function add(asset:Asset){
  uploads.set(asset.id,{asset,revision:++revision})
  assets.value=[asset,...assets.value.filter(a=>a.id!==asset.id)]
 }
 async function page(append:boolean,signal?:AbortSignal){
  const offset=append?nextOffset.value:0
  if(offset===null)return
  const id=++request,started=revision
  let response:{items:Asset[];nextOffset?:number|null}
  try{response=await api<{items:Asset[];nextOffset?:number|null}>('/assets?limit=50'+(append?'&offset='+offset:''),{signal})}
  catch(error){if(id!==request||signal?.aborted)return;throw error}
  if(id!==request||signal?.aborted)return
  const recent=[...uploads.values()].filter(a=>a.revision>started).reverse().map(a=>a.asset)
  const candidates=[...recent,...(append?assets.value:[]),...response.items],ids=new Set<string>()
  assets.value=candidates.filter(a=>{if(!image(a)||ids.has(a.id))return false;ids.add(a.id);return true})
  nextOffset.value=typeof response.nextOffset==='number'&&Number.isInteger(response.nextOffset)&&response.nextOffset>offset?response.nextOffset:null
  uploads.clear()
 }
 const load=(signal?:AbortSignal)=>page(false,signal)
 const loadMore=(signal?:AbortSignal)=>page(true,signal)
 return {assets,nextOffset,add,load,loadMore}
}

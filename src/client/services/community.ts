import {onMounted,onBeforeUnmount,ref} from 'vue'

export type InstanceState={initialized:boolean;offline:boolean}
export async function readCommunityState(signal:AbortSignal):Promise<InstanceState>{
 const response=await fetch('/api/community/state',{cache:'no-store',signal})
 const state=await response.json()
 if(!response.ok||typeof state?.initialized!=='boolean'||typeof state.offline!=='boolean'){
  throw new Error('无法确认本机服务状态。')
 }
 return state
}

// Every new screen rechecks the local instance. An unknown state never enables a network control.
export function useNetworkMode(){
 const mode=ref<'unknown'|'offline'|'online'>('unknown')
 const controller=new AbortController()
 onMounted(async()=>{
  try{mode.value=(await readCommunityState(controller.signal)).offline?'offline':'online'}
  catch{mode.value='unknown'}
 })
 onBeforeUnmount(()=>controller.abort())
 return mode
}

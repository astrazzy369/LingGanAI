import { ref,shallowRef,watch,onScopeDispose } from 'vue'
export function useResource<T>(loader:(signal:AbortSignal)=>Promise<T>,dependency:()=>unknown=()=>true) {
  const data=shallowRef<T|null>(null),loading=ref(false),error=ref('')
  let controller:AbortController|undefined
  async function reload(){controller?.abort();const current=controller=new AbortController();loading.value=true;error.value='';data.value=null;try{const value=await loader(current.signal);if(!current.signal.aborted)data.value=value}catch(e){if(!current.signal.aborted)error.value=e instanceof Error?e.message:'加载失败'}finally{if(!current.signal.aborted)loading.value=false}}
  watch(dependency,reload,{immediate:true})
  onScopeDispose(()=>controller?.abort())
  return {data,loading,error,reload}
}

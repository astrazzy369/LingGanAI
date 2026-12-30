import {computed,ref,watch,type Ref} from 'vue'
import {noteId,noteUrl} from '../../shared/public-note'

function noteKey(text:string){
 const url=text.match(/https?:\/\/[^\s<>"“”]+/i)?.[0].replace(/[，。；！）)]+$/,'')
 if(url)try{const link=noteUrl(url);return noteId(link.href)||link.origin+link.pathname}catch{}
 return text.trim()
}

// Only the server can authorize a retry. A local timer must never submit one.
export function useHdRetry(share:Ref<string>,hd:Ref<boolean>,epoch:()=>number){
 const until=ref(0),seconds=ref(0),key=ref('')
 const countdown=computed(()=>{
  if(!hd.value||!seconds.value||key.value!==noteKey(share.value))return ''
  const pad=(n:number)=>String(n).padStart(2,'0')
  return pad(Math.floor(seconds.value/60))+':'+pad(seconds.value%60)+' 后解锁'
 })
 watch(epoch,()=>{until.value=0;key.value=''},{flush:'sync'})
 watch(until,(deadline,_,cleanup)=>{
  const tick=()=>{
   seconds.value=Math.max(0,Math.ceil((deadline-Date.now())/1000))
   if(!seconds.value)until.value=0
  }
  tick()
  if(seconds.value){
   const timer=setInterval(tick,1000)
   cleanup(()=>clearInterval(timer))
  }
 },{flush:'sync'})
 function track(error:unknown){
  if(!hd.value||!(error instanceof Error)||!('retryAfter' in error))return false
  const delay=Number(error.retryAfter)
  if(!Number.isSafeInteger(delay)||delay<=0)return false
  key.value=noteKey(share.value)
  until.value=Date.now()+delay*1000
  return true
 }
 return {countdown,track}
}

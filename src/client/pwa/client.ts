import type {Router} from 'vue-router'
import {ref} from 'vue'
export const updateReady=ref(false)
let warmed=false
export function warmEditor(){
 if(warmed||!navigator.serviceWorker?.controller||document.hidden)return
 const net=(navigator as Navigator & {connection?:{saveData?:boolean;effectiveType?:string}}).connection
 if(net?.saveData||net?.effectiveType?.includes('2g'))return
 warmed=true
 navigator.serviceWorker.controller.postMessage('warm-editor')
}
export function enablePwa(router:Router){
 if(!import.meta.env.PROD||!window.isSecureContext||!('serviceWorker' in navigator))return
 let started=false
 router.afterEach((to,_,failure)=>{
  if(failure||started||!to.path.startsWith('/app/'))return
  started=true
  void navigator.serviceWorker.register('/app/sw.js',{scope:'/app/',updateViaCache:'none'}).then(reg=>{
   const check=()=>{if(reg.waiting&&reg.active)updateReady.value=true}
   check()
   const watch=()=>reg.installing?.addEventListener('statechange',check)
   watch()
   reg.addEventListener('updatefound',watch)
  }).catch(()=>{started=false})
 })
}

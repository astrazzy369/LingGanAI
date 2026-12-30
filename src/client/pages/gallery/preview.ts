import type {ObjectDirective} from 'vue'
import {mediaType,unseal,type Rendition,type Ticket} from '../../../../shared/gallery-preview'

type Element=HTMLImageElement|HTMLMediaElement
type Input=[string,Rendition]
const current=new WeakMap<Element,{id:string;dispose:()=>void}>()

function attach(el:Element,[file,kind]:Input){
 const id=file+kind
 if(current.get(el)?.id===id)return
 current.get(el)?.dispose()
 const controller=new AbortController(),signal=controller.signal
 const base='/api/v1/gallery?file='+encodeURIComponent(file)
 const endpoint=base+'&rendition='+kind
 let object='',observer:IntersectionObserver|undefined
 current.set(el,{id,dispose(){
  observer?.disconnect()
  controller.abort()
  el.removeAttribute('src')
  if(el instanceof HTMLMediaElement)el.load()
  if(object)URL.revokeObjectURL(object)
 }})
 async function load(){
  observer?.disconnect()
  if(!crypto.subtle){el.src=endpoint+'&direct=1';return}
  try{
   const r=await fetch(endpoint,{cache:'no-store',signal})
   if(signal.aborted)return
   if(!r.ok){
    // During an upload the user can still view the authorized source.
    if(r.status===503&&kind!=='poster')el.src=base+(kind==='thumb'?'&thumb=1':'')
    return
   }
   const ticket:Ticket=await r.json()
   if(!/^[a-f0-9]{64}$/.test(ticket.id))throw Error('Invalid preview')
   const asset=await fetch('/assets/gallery-v1/'+ticket.id+'.bin',{credentials:'omit',signal})
   if(!asset.ok)throw Error('Preview unavailable')
   const body=await unseal(ticket,await asset.arrayBuffer())
   if(signal.aborted)return
   object=URL.createObjectURL(new Blob([body],{type:mediaType(kind)}))
   el.src=object
  }catch{
   if(!signal.aborted)el.src=endpoint+'&direct=1'
  }
 }
 if((kind==='thumb'||kind==='poster')&&typeof IntersectionObserver!=='undefined'){
  observer=new IntersectionObserver(entries=>{if(entries.some(e=>e.isIntersecting))void load()},{rootMargin:'200px'})
  observer.observe(el)
 }else void load()
}
export const vPreview:ObjectDirective<Element,Input>={
 mounted(el,{value}){attach(el,value)},
 updated(el,{value}){attach(el,value)},
 beforeUnmount(el){current.get(el)?.dispose();current.delete(el)}
}

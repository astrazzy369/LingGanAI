export type Rendition='large'|'thumb'|'video'|'poster'|'audio'
export type Ticket={id:string;secret:string;iv:string;size:number}
export const variants=(file:string):Rendition[]=>file.endsWith('.mp4')?['poster','video']:file.endsWith('.mp3')?['audio']:['thumb','large']
export const mediaType=(kind:Rendition)=>kind==='video'?'video/mp4':kind==='audio'?'audio/mpeg':'image/webp'
const b64=(data:Uint8Array)=>btoa(String.fromCharCode(...data))
const decode=(s:string)=>Uint8Array.from(atob(s),c=>c.charCodeAt(0))
export async function digest(bytes:ArrayBuffer){
 return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),v=>v.toString(16).padStart(2,'0')).join('')
}
// Only opaque ciphertext may enter the shared cache. Tickets always require a fresh access decision.
export async function seal(bytes:ArrayBuffer){
 const key=await crypto.subtle.generateKey({name:'AES-GCM',length:256},true,['encrypt'])
 const iv=crypto.getRandomValues(new Uint8Array(12))
 const encrypted=await crypto.subtle.encrypt({name:'AES-GCM',iv},key,bytes)
 const secret=b64(new Uint8Array(await crypto.subtle.exportKey('raw',key)))
 return {encrypted,ticket:{id:await digest(encrypted),secret,iv:b64(iv),size:bytes.byteLength}}
}
export async function unseal(ticket:Ticket,encrypted:ArrayBuffer){
 if(encrypted.byteLength!==ticket.size+16)throw Error('Incomplete preview')
 const key=await crypto.subtle.importKey('raw',decode(ticket.secret),'AES-GCM',false,['decrypt'])
 return crypto.subtle.decrypt({name:'AES-GCM',iv:decode(ticket.iv)},key,encrypted)
}

import {api} from './auth'
export const noticeKinds={notice:'公告',update:'更新日志',guide:'使用指南'}
export type Placement='inline'|'both'|'only'
export type Feed='notices'|'updates'|'popups'|'all'
export type Action={label:string;url:string}
export interface Publication{
 title:string;body:string;category:keyof typeof noticeKinds;image?:string;links?:Action[];buttons?:Action[];release?:string;placement?:Placement
}
export interface Announcement extends Publication{id:string;pinned:number;publishedAt:number|null;updatedAt?:number}
export interface ManagedNotice extends Announcement{version:number;updatedAt:number}
export function listAnnouncements<T extends Announcement>(admin:boolean,offset:number,signal?:AbortSignal,feed:Feed='all'){
 return api<{items:T[];nextOffset:number|null}>((admin?'/admin':'')+'/announcements?offset='+offset+'&feed='+feed,{signal})
}
export const versionPath='/announcements/version'
export const publicVersionPattern=/^V\d{1,6}\.\d{1,6}\.\d{1,6}$/i
export function validAction(url:string){
 if(/[\x00-\x20\\]/.test(url))return false
 try{
  if(url.startsWith('/app/'))return new URL(url,location.origin).pathname.startsWith('/app/')
  const u=new URL(url)
  return u.protocol==='https:'&&!u.username&&!u.password&&!u.port&&u.hostname.includes('.')&&!/^[\d.]+$/.test(u.hostname)
 }catch{return false}
}
export function homeChanged(){
 try{localStorage.setItem('studio.home-change',String(Date.now()))}catch{/* Local storage may be disabled. */}
}

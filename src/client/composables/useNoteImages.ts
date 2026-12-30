import {computed,ref} from 'vue'
import {arrangeNoteImages,noteImageIds,sameNoteImages} from '../../shared/note-images'
export interface ImageAck{ids:string[];revision:number}
export function useNoteImages(){
 const ids=ref<string[]>([]),baseIds=ref<string[]>([]),revision=ref(1),reviewRequired=ref(false),dirty=computed(()=>reviewRequired.value||!sameNoteImages(ids.value,baseIds.value))
 function adopt(input:unknown,nextRevision:number){const next=noteImageIds(input);if(!Number.isSafeInteger(nextRevision)||nextRevision<1)throw new Error('图片修订不正确');ids.value=next;baseIds.value=[...next];revision.value=nextRevision;reviewRequired.value=false}
 function sync(input:unknown,nextRevision:number,first=false,ack?:ImageAck){
  const next=noteImageIds(input)
  if(ack){if(nextRevision!==ack.revision+1||!sameNoteImages(next,ack.ids)){reviewRequired.value=true;return false;}adopt(next,nextRevision)}
  else if(first||!dirty.value||sameNoteImages(ids.value,next))adopt(next,nextRevision)
  else if(nextRevision!==revision.value)reviewRequired.value=true
  return true
 }
 function restore(input:unknown){
  if(!input||typeof input!=='object'||Array.isArray(input))throw new Error('本地图片调整格式不正确')
  const raw=input as Record<string,unknown>,base=noteImageIds(raw.baseIds),next=arrangeNoteImages(base,raw.ids),version=raw.revision
  if(!Number.isSafeInteger(version)||typeof version!=='number'||version<1||raw.reviewRequired!==undefined&&typeof raw.reviewRequired!=='boolean')throw new Error('本地图片修订不正确')
  if(!sameNoteImages(next,base)||raw.reviewRequired===true){baseIds.value=base;ids.value=next;revision.value=version;reviewRequired.value=raw.reviewRequired===true}
 }
 return {ids,baseIds,revision,reviewRequired,dirty,sync,adopt,restore,snapshot:()=>({ids:[...ids.value],baseIds:[...baseIds.value],revision:revision.value,reviewRequired:reviewRequired.value}),reset:()=>adopt([],1)}
}

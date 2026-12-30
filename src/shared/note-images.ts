export function noteImageIds(input:unknown):string[]{
 if(!Array.isArray(input)||input.length>10||input.some(id=>typeof id!=='string'||!/^[A-Za-z0-9_-]{1,100}$/.test(id))||new Set(input).size!==input.length)throw new Error('图片列表须为最多10张不重复的当前图片')
 return [...input]
}
export const sameNoteImages=(a:readonly string[],b:readonly string[])=>a.length===b.length&&a.every((id,i)=>id===b[i])
export function arrangeNoteImages(current:unknown,input:unknown){const base=noteImageIds(current),next=noteImageIds(input);if(next.some(id=>!base.includes(id)))throw new Error('只能排序或移除当前作品图片');return next}
export function moveNoteImage(current:readonly string[],index:number,direction:number){
 const next=noteImageIds(current),destination=index+direction
 if(!Number.isInteger(index)||![1,-1].includes(direction)||index<0||index>=next.length||destination<0||destination>=next.length)throw new Error('图片位置不正确')
 const [id]=next.splice(index,1);next.splice(destination,0,id!);return next
}
export function selectedImageSlot(previous:readonly string[],next:readonly string[],slot:number){
 if(!next.length)return 0
 const old=previous[slot],index=old===undefined?-1:next.indexOf(old)
 return index>=0?index:Math.min(Math.max(Number.isInteger(slot)?slot:0,0),next.length-1)
}

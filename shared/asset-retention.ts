// Existing D1 deadlines are non-null milliseconds. This value sorts after every timed asset.
export const permanentExpiry=253402300799999
export const displayDeadline=(ms:number|null)=>ms===permanentExpiry?null:ms
// A permanent file can still be revoked or run out of downloads.
export function linkDeadline(ms:number,remaining?:string){
 if(displayDeadline(ms)===null)return '无固定到期日'
 if(remaining!==undefined)return remaining+'后到期'
 return '有效至 '+new Date(ms).toLocaleString('zh-CN',{hour12:false})
}

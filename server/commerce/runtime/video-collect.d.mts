export const videoWindow:number
export class VideoPending extends Error {}
export function collect(api:{
 status(task:string):Promise<unknown>
 download(task:string):Promise<Uint8Array>
},task:string,files:{
 exists(file:string):Promise<boolean>
 put(file:string,data:Uint8Array):Promise<unknown>
},file:string,failed:()=>Promise<unknown>,created:number):Promise<void>

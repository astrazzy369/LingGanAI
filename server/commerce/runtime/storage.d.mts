import type {Env} from '../../../src/worker/env'

export function storage(env:Env,user:string):{
 exists(file:string):Promise<boolean>
 put(file:string,data:Uint8Array,publish?:boolean,generated?:boolean):Promise<string>
 file(request:Request,owner:string,file:string):Promise<Response>
}

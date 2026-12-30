import type {Env} from '../../../src/worker/env'
import type {Actor,catalog} from '../billing'
type Identity=Partial<Actor>&{models?:Awaited<ReturnType<typeof catalog>>['summary'];level?:string;limits?:{image:number}}
export function workspace(env:Env,actor:Identity,ref?:Record<string,unknown>,checkpoint?:()=>D1PreparedStatement):{
 get(path:string,req:Request):Promise<unknown>
 post(path:string,b:unknown):Promise<unknown>
 advance(done:number,stop:boolean):Promise<{total:number;done:number;failed:number;state:string;label:string;delay?:number}>
}

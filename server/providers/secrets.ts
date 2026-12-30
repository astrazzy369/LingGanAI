import type {Env} from '../../src/worker/env'
import {decryptCredential} from './crypto'
import {containsSecret} from './redaction'

export function containsAnySecret(value:unknown,secrets:readonly string[]):boolean{
 return secrets.some(secret=>secret.length>0&&containsSecret(value,secret))
}

// Scope decrypted credentials to one dispatch. Always re-read the owner's rows
// so rotations are seen and earlier keys stay redacted until finalization.
export function runSecretReader(env:Env,userId:string){
 const cache=new Map<string,string>()
 return (extra:readonly string[])=>readSecrets(env,userId,extra,cache)
}
export async function loadProviderSecrets(env:Env,userId:string,extra:readonly string[]=[]){
 return readSecrets(env,userId,extra)
}
async function readSecrets(env:Env,userId:string,extra:readonly string[],cache?:Map<string,string>):Promise<string[]>{
 const rows=await env.DB.prepare("SELECT provider,id,ciphertext,iv,key_version FROM provider_credentials WHERE user_id=? AND ciphertext IS NOT NULL AND status!='deleted'").bind(userId).all<{provider:string;id:string;ciphertext:string|null;iv:string|null;key_version:number|null}>()
 const secrets=new Set(extra.filter(secret=>secret.length>0))
 for(const row of rows.results){
  const identity=cache?JSON.stringify([row.provider,row.id,row.key_version,row.iv,row.ciphertext]):''
  let secret=cache?.get(identity)
  if(secret===undefined){
   secret=await decryptCredential(env,userId,row)
   cache?.set(identity,secret)
  }
  secrets.add(secret)
 }
 return [...secrets]
}

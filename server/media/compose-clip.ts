import type {Env} from '../../src/worker/env'
import {AuthError} from '../auth/errors'
import {phase} from '../providers/image-dispatch'
import {processMedia,type MediaOptions} from './client'

// This retry scope deliberately excludes provider calls, publication and billing.
// Keep all attempts under the original edit lock and its time budget.
export async function composeClip(env:Env,source:Uint8Array,id:string,options:MediaOptions&{timeoutMs:number}){
 const end=Date.now()+options.timeoutMs
 for(let attempt=0;;attempt++){
  try{
   return await processMedia(env,source,id,'android',{...options,timeoutMs:Math.max(1,end-Date.now())})
  }catch(e){
   const delay=[2000,4000,6000][attempt]
   if(!(e instanceof AuthError)||!['CLIP_OFFLINE','CLIP_SERVICE_BUSY'].includes(e.code)||!delay||end-Date.now()<delay+3000)throw e
   await phase(env,id,'Live 合成重试',e.code+' · 第 '+(attempt+1)+' 次 · 等待 '+delay/1000+' 秒，仅重用原片')
   await new Promise(resolve=>setTimeout(resolve,delay))
   if(Date.now()>=end)throw e
  }
 }
}

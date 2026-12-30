import type {DurableObjectState} from '@cloudflare/workers-types'
import type {Env} from '../../src/worker/env'
import {processVideoMessage} from '../videos/queue'
import {processJob} from './runner'

export async function scheduleExecution(actors:NonNullable<Env['JOB_EXECUTORS']>,id:string){
 const stub=actors.get(actors.idFromName(id))
 if(!(await stub.fetch('https://internal/run',{method:'POST',body:id})).ok)throw new Error('dispatch')
}

// One actor per ticket. The database claim, not alarm delivery, authorizes work.
// Only the opaque id is persisted here. Retry and recovery read the same job.
export class JobExecutor {
 constructor(private state:DurableObjectState,private env:Env){}
 async fetch(request:Request){
  const id=await request.text()
  if(!/^(video-)?[a-f0-9-]{36}$/i.test(id))return new Response(null,{status:400})
  const storage=this.state.storage
  await storage.put('id',id)
  await storage.setAlarm(Date.now())
  return new Response(null,{status:204})
 }
 async alarm(){
  const id=await this.state.storage.get<string>('id')
  if(id?.startsWith('video-'))await processVideoMessage(this.env,id.slice(6))
  else if(id)await processJob(this.env,id)
 }
}

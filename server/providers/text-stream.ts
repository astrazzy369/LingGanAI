import {readBytes} from '../http/body'

export type Delivery={
 mode:'sse'|'json'|'waiting'
 first:number|null
 last:number|null
 end:number|null
 issue:string|null
 requestId:string|null
}
export class IncompleteStream extends Error{}

// Only emit a complete Chat Completions envelope. Partial text never enters
// the prompt trace, cache, work or a downstream image request.
export async function readChat(response:Response,signal:AbortSignal,trace:Delivery,progress:()=>Promise<void>,usage:(value:unknown)=>void,saveStopped?:(content:string)=>Promise<void>,saveProgress?:(content:string,stopped:boolean)=>Promise<void>){
 const sse=/text\/event-stream/i.test(response.headers.get('content-type')??'')
 trace.mode=sse?'sse':'json'
 if(!sse){
  const bytes=await readBytes(response,524288,signal)
  trace.last=Date.now()
  const data=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes))
  if(data?.choices?.[0]?.message?.content)trace.first=trace.last
  return data
 }
 await progress()
 const reader=response.body?.getReader()
 if(!reader)throw new IncompleteStream()
 const decoder=new TextDecoder('utf-8',{fatal:true})
 let saved=0,at=Date.now()
 async function checkpoint(force=false){
  if(!saveProgress||!text||saved===text.length&&!(force&&finish==='stop'))return
  if(!force&&text.length-saved<8192&&Date.now()-at<5000)return
  saved=text.length;at=Date.now()
  await saveProgress(text,finish==='stop').catch(()=>{})
 }
 let buffer='',text='',finish:string|null=null,total=0,done=false,stats:unknown
 const invalid=()=>{throw new IncompleteStream()}
 const cancel=()=>{void reader.cancel().catch(()=>{})}
 signal.addEventListener('abort',cancel,{once:true})
 async function event(block:string){
  const raw=block.split(/\r?\n/).filter(l=>l.startsWith('data:')).map(l=>l.slice(5).trimStart()).join('\n').trim()
  if(!raw)return
  if(raw==='[DONE]'){done=true;return}
  const frame=JSON.parse(raw)
  if(!frame||frame.error||!Array.isArray(frame.choices)||frame.choices.length>1)invalid()
  if(frame.usage){stats=frame.usage;usage(stats)}
  const choice=frame.choices[0]
  if(!choice)return
  const delta=choice.delta
  if(choice.index!=null&&choice.index!==0||!delta||delta.tool_calls||delta.function_call||delta.refusal)invalid()
  if(delta.content!=null&&typeof delta.content!=='string')invalid()
  if(delta.content){
   if(finish!==null)invalid()
   text+=delta.content
   if(text.length>524288)invalid()
   if(trace.first===null){trace.first=trace.last;await progress()}
   await checkpoint()
  }
  if(choice.finish_reason!=null){
   if(finish!==null||typeof choice.finish_reason!=='string')invalid()
   finish=choice.finish_reason
   // A stream can disconnect between the explicit stop and [DONE]. Keep the
   // completed body for manual revalidation, never treat this as stream success.
   if(finish==='stop'&&text&&saveStopped)await saveStopped(text)
  }
 }
 try{
  while(!done){
   const chunk=await reader.read()
   if(signal.aborted)invalid()
   if(chunk.done){buffer+=decoder.decode();if(buffer.trim())await event(buffer);break}
   if(!chunk.value.length)continue
   total+=chunk.value.byteLength
   if(total>8*1024*1024)invalid()
   trace.last=Date.now()
   buffer+=decoder.decode(chunk.value,{stream:true})
   let sep:RegExpExecArray|null
   while(!done&&(sep=/\r?\n\r?\n/.exec(buffer))){
    const block=buffer.slice(0,sep.index)
    buffer=buffer.slice(sep.index+sep[0].length)
    await event(block)
   }
   if(buffer.length>1048576)invalid()
  }
  if(!done||!finish||signal.aborted||new TextEncoder().encode(text).length>524288)invalid()
  return {choices:[{message:{content:text},finish_reason:finish}],usage:stats}
 }finally{
  signal.removeEventListener('abort',cancel)
  cancel()
  reader.releaseLock()
  await checkpoint(true)
 }
}

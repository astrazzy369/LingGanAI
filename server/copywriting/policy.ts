import {outputTokens} from '../../shared/output-tokens'
import type {Env} from '../../src/worker/env'
export const bodyLimit=250
export async function copyPolicy(env:Env){
 const row=await env.DB.prepare("SELECT value_json,version FROM system_settings WHERE key='copywriting_max_tokens'").first<{value_json:string;version:number}>()
 return {bodyLimit,maxTokens:Number(row?.value_json??outputTokens.text),version:row?.version??0}
}
export function limitBody(body:string){
 const chars=Array.from(new Intl.Segmenter('zh',{granularity:'grapheme'}).segment(body),part=>part.segment)
 if(chars.length<=bodyLimit)return body
 const cut=chars.slice(0,bodyLimit)
 // Prefer a complete sentence near the end. Never split an emoji sequence.
 for(let i=cut.length-1;i>=bodyLimit-50;i--)if(/[。！？!?\n]/.test(cut[i]))return cut.slice(0,i+1).join('').trimEnd()
 return cut.join('').trimEnd()
}

/** Keep authored layout. Spend only spare characters on sentence breaks. */
export function formatCopyBody(value:string){
 const body=limitBody(value)
 if(/[\r\n]/.test(body)||body.length<40)return body
 const chars=Array.from(new Intl.Segmenter('zh',{granularity:'grapheme'}).segment(body),part=>part.segment)
 if(chars.length<40||chars.length>=bodyLimit)return body
 const lines:string[]=[]
 let start=0
 for(let i=0;i<chars.length-1&&lines.length<bodyLimit-chars.length;i++){
  if(!/[。！？；!?]/u.test(chars[i]))continue
  // Keep punctuation runs, closing quotes and trailing emoji with their sentence.
  while(i+1<chars.length&&/^(?:[。！？；!?…”’」』）】]|\p{Extended_Pictographic})/u.test(chars[i+1]))i++
  if(i-start+1<8||chars.length-i-1<6)continue
  lines.push(chars.slice(start,i+1).join(''))
  start=i+1
 }
 lines.push(chars.slice(start).join(''))
 return lines.join('\n')
}

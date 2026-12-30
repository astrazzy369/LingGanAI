import type {Env} from '../../src/worker/env'
import {AuthError} from '../auth/errors'
import {multiplicity} from './image-result'
import {decodeCandidate} from './generated-assets'

async function hash(bytes:Uint8Array){
 return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes as BufferSource)),b=>b.toString(16).padStart(2,'0')).join('')
}
// Count the supplier's original response before filtering. Never promote an input
// to primary output, even if it appears before the first valid generated candidate.
export async function filterReturnedImages(env:Env,id:string,data:any,sources:{bytes:Uint8Array}[],secrets:readonly string[]){
 if(!Array.isArray(data?.data)||!data.data.length||(!sources.length&&data.data.length===1))return
 const originals=new Set(await Promise.all(sources.map(s=>hash(s.bytes))))
 const seen=new Set<string>(),keep=[]
 let echoes=0,duplicates=0
 for(const item of data.data){
  if(typeof item?.b64_json!=='string')continue
  let key:string
  try{key=await hash(decodeCandidate(item.b64_json,secrets).bytes)}
  catch(e){if(e instanceof AuthError&&e.code==='INVALID_IMAGE_OUTPUT')continue;throw e}
  if(originals.has(key)){echoes+=multiplicity(item);continue}
  duplicates+=multiplicity(item)-1
  if(seen.has(key)){duplicates++;continue}
  seen.add(key);keep.push(item)
 }
 if(!echoes&&!duplicates)return
 await env.DB.batch([
  env.DB.prepare('INSERT INTO image_run_trace(run_id,filtered_source,filtered_duplicate) VALUES(?,?,?) ON CONFLICT(run_id) DO UPDATE SET filtered_source=excluded.filtered_source,filtered_duplicate=excluded.filtered_duplicate').bind(id,echoes,duplicates),
  env.DB.prepare('INSERT OR IGNORE INTO image_return_alerts(run_id,created_at) VALUES(?,?)').bind(id,Date.now())
 ])
 if(!keep.length)throw new AuthError(502,'IMAGE_ECHO_ONLY','上游仅返回原图，已停止交付')
 data.data=keep
}

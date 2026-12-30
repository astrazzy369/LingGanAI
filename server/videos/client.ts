import {AuthError} from '../auth/errors'
import {containsAnySecret} from '../providers/secrets'

// Local processing is independent of external generation. Never try a text/image key.
export const videoUnavailable=()=>new AuthError(409,'VIDEO_PROVIDER_UNAVAILABLE','请在设置的「API 与模型」添加并启用兼容的视频模型')

// Avoid decoding an entire 4K source as a UTF-16 string. Preserve cross-chunk matches.
export function videoContainsSecret(bytes:Uint8Array,secrets:readonly string[]){
 const decoder=new TextDecoder(),step=128*1024,overlap=Math.max(1,...secrets.map(s=>s.length))
 let tail=''
 for(let offset=0;offset<bytes.length;offset+=step){
  const part=tail+decoder.decode(bytes.subarray(offset,offset+step),{stream:offset+step<bytes.length})
  if(containsAnySecret(part,secrets))return true
  tail=part.slice(-overlap)
 }
 return false
}

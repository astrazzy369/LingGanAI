import { AuthError } from '../auth/errors'
export async function readJson(request:Request,maximum=65536):Promise<Record<string,unknown>>{
 const bytes=await readBytes(request,maximum)
 try{const parsed=JSON.parse(new TextDecoder().decode(bytes)||'{}');if(!parsed||typeof parsed!=='object'||Array.isArray(parsed))throw new Error();return parsed}
 catch{throw new AuthError(400,'INVALID_JSON','请求格式不正确')}
}
export async function readBytes(request:Pick<Request,'body'>,maximum:number,signal?:AbortSignal):Promise<Uint8Array>{
 const reader=request.body?.getReader(),parts:Uint8Array[]=[];let length=0
 const cancel=()=>{void reader?.cancel().catch(()=>{})};signal?.addEventListener('abort',cancel,{once:true})
 try{if(reader)for(;;){if(signal?.aborted)throw new AuthError(504,'PROVIDER_TIMEOUT','读取响应超时');const part=await reader.read();if(part.done)break;length+=part.value.byteLength;if(length>maximum){await reader.cancel();throw new AuthError(413,'BODY_TOO_LARGE','请求内容过大')}parts.push(part.value)}}finally{signal?.removeEventListener('abort',cancel)}
 const data=new Uint8Array(length);let offset=0;for(const part of parts){data.set(part,offset);offset+=part.length}return data
}

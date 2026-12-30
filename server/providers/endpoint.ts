import type {Env} from '../../src/worker/env'
import type {EndpointConfig, ModelOptions} from '../../shared/custom-api'
import {vendorBases} from '../../shared/model-billing'
import {AuthError} from '../auth/errors'
import {requireModelNetwork} from './budget'
import {decryptCredential} from './crypto'
import {isPublicAddress} from '../notes/transport'

export const official:EndpointConfig={baseUrl:vendorBases.openai,auth:'bearer',mediaHosts:[]}
const invalid=(message:string)=>new AuthError(400,'INVALID_ENDPOINT',message)
export function publicHost(host:string){
 if(/^\d+\.\d+\.\d+\.\d+$/.test(host))return isPublicAddress(host)
 return /^(?:[a-z0-9][a-z0-9-]{0,62}\.)+[a-z][a-z0-9-]{1,62}$/i.test(host)&&!/(^|\.)(?:xhstools\.app|local|localhost|internal|test|invalid)$/i.test(host)
}
export function validPath(value:unknown,template=false):value is string{
 return typeof value==='string'&&value.length<=400&&/^\/[A-Za-z0-9._~:@/{}+-]*$/.test(value)&&!/(?:^|\/)\.{1,2}(?:$|\/)|\/\//.test(value)&&!/[{}]/.test(template?value.replace('{id}',''):value)
}
export function endpointConfig(env:Env,input:Partial<EndpointConfig>={}):EndpointConfig{
 const {baseUrl=official.baseUrl,auth='bearer',mediaHosts=[]}=input
 if(typeof baseUrl!=='string'||baseUrl.length>512||/[\s\\?#]/.test(baseUrl))throw invalid('请输入不含查询参数的 API 基础地址')
 let u:URL
 try{u=new URL(baseUrl)}catch{throw invalid('API 地址格式不正确')}
 const local=['localhost','127.0.0.1','[::1]'].includes(u.hostname)
 if(local){
  if(!u.port||!['http:','https:'].includes(u.protocol)||!env.COMMUNITY_LOCAL_API_ORIGINS?.split(',').map(x=>x.trim()).includes(u.origin))
   throw invalid('本机服务需由部署者在 COMMUNITY_LOCAL_API_ORIGINS 中明确允许此地址和端口')
 }else if(u.protocol!=='https:'||!publicHost(u.hostname))throw invalid('请使用公网 HTTPS 地址')
 if(u.username||u.password||!validPath(u.pathname)||!['bearer','x-api-key','api-key','none'].includes(auth))throw invalid('请检查接口地址与认证方式')
 if(!Array.isArray(mediaHosts)||mediaHosts.length>16||mediaHosts.some(h=>typeof h!=='string'||h.length>253||!publicHost(h)))throw invalid('请填写允许下载素材的公网域名，不含协议、端口或路径')
 return {baseUrl:u.origin+u.pathname.replace(/\/$/,''),auth,mediaHosts:[...new Set(mediaHosts.map(h=>h.toLowerCase()))]}
}
export function configOf(raw?:string|null):EndpointConfig{return raw?JSON.parse(raw):official}
export function createEndpoint(env:Env,config:EndpointConfig,key:string,send:typeof fetch,options?:ModelOptions){
 const base=new URL(config.baseUrl)
 const request=async(path:string,init:RequestInit={})=>{
  requireModelNetwork(env)
  endpointConfig(env,config)
  if(!validPath(path))throw invalid('模型请求路径无效')
  const url=new URL(config.baseUrl+path)
  if(url.origin!==base.origin)throw invalid('模型请求必须发往已配置的接口')
  const headers=new Headers(init.headers)
  for(const name of ['authorization','cookie','x-api-key','api-key','host'])headers.delete(name)
  if(config.auth==='bearer')headers.set('Authorization','Bearer '+key)
  else if(config.auth!=='none')headers.set(config.auth,key)
  return send(url.href,{...init,headers:Object.fromEntries(headers),redirect:'manual',credentials:'omit'})
 }
 const media=async(address:string,init:RequestInit={})=>{
  requireModelNetwork(env)
  endpointConfig(env,config)
  const url=new URL(address,base)
  if((url.origin!==base.origin&&(url.protocol!=='https:'||url.port||!config.mediaHosts.includes(url.hostname)))||
      url.hash||url.username||url.password||key&&decodeSafe(url.href).includes(key))throw invalid('素材地址不在当前接口的允许下载域名中')
  return send(url.href,{method:'GET',headers:{Accept:new Headers(init.headers).get('accept')||'*/*'},signal:init.signal,redirect:'manual',credentials:'omit'})
 }
 return {config,options,request,media}
}
function decodeSafe(s:string){try{return decodeURIComponent(s)}catch{return s}}

export async function endpointFor(env:Env,user:string,version:number,model:string,send:typeof fetch=fetch){
 const row=await env.DB.prepare('SELECT c.*,e.config,m.capabilities_json FROM provider_credentials c LEFT JOIN community_endpoints e ON e.user_id=c.user_id AND e.version=c.version LEFT JOIN provider_models m ON m.user_id=c.user_id AND m.credential_version=c.version AND m.model_id=? WHERE c.user_id=? AND c.version=? AND c.provider=\'openai\' AND c.status!=\'deleted\' AND c.ciphertext IS NOT NULL')
  .bind(model,user,version).first<{provider:string;id:string;ciphertext:string;iv:string;key_version:number;config:string|null;capabilities_json:string|null}>()
 if(!row)throw new AuthError(409,'CREDENTIAL_CHANGED','接口凭据已更换或删除，未使用其他接口重试')
 const key=await decryptCredential(env,user,row)
 return createEndpoint(env,configOf(row.config),key,send,JSON.parse(row.capabilities_json??'{}').options)
}
export type Endpoint=ReturnType<typeof createEndpoint>

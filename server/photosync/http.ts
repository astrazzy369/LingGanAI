import type {Env} from '../../src/worker/env'
import {createAuth,requireSession,validateOrigin} from '../auth/http'
import {AuthError} from '../auth/errors'
import {publicDownloadOrigin} from '../downloads/http'
import {readJson} from '../http/body'
import {json} from '../http/response'
import {PhotoSyncInbox} from './inbox'
import type {Receiver} from './inbox'

const root='/photosync/',username='linggan'
const baseHeaders={DAV:'1',Allow:'OPTIONS, PROPFIND, HEAD, GET','Cache-Control':'private, no-store'}
const challenge=()=>new Response(null,{status:401,headers:{...baseHeaders,'WWW-Authenticate':'Basic realm="Linggan Studio PhotoSync"'}})
const missing=()=>new Response(null,{status:404,headers:baseHeaders})
const xml=(value:string)=>value.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;').replace(/'/g,'&apos;')
const davItem=(href:string,properties:string)=>`<D:response><D:href>${xml(href)}</D:href><D:propstat><D:prop>${properties}</D:prop><D:status>HTTP/1.1 200 OK</D:status></D:propstat></D:response>`

export async function handlePhotoSyncApi(request:Request,env:Env,requestId:string){
 const auth=createAuth(request,env),session=await requireSession(request,auth)
 const address=new URL(publicDownloadOrigin(request,env))
 const protocol=address.protocol==='https:'?'https':'http'
 const endpoint={protocol,host:address.hostname,port:address.port||(protocol==='https'?'443':'80'),path:root,username}
 const inbox=new PhotoSyncInbox(env)
 const config=(receiver:Receiver|null)=>({...endpoint,mediaJobId:receiver?.media_job_id??null,version:receiver?.version??null})
 if(request.method==='GET')return json(requestId,200,config(await inbox.receiver(session.user.id)))
 if(request.method!=='POST')throw new AuthError(405,'METHOD_NOT_ALLOWED','不支持此请求方式')
 validateOrigin(request,env)
 const {receiver,password}=await inbox.publish(await readJson(request),session.user.id,session.sessionId)
 return json(requestId,200,{...config(receiver),password})
}

function basicPassword(request:Request){
 const encoded=/^Basic ([A-Za-z0-9+/]{12,68}={0,2})$/i.exec(request.headers.get('Authorization')??'')?.[1]
 if(!encoded)return null
 try{return /^linggan:([A-Za-z0-9_-]{1,43})$/.exec(atob(encoded))?.[1]??null}catch{return null}
}

function byteRange(header:string,size:number){
 const match=/^bytes=(\d*)-(\d*)$/.exec(header)
 if(!match||!size||(!match[1]&&!match[2]))return null
 const start=match[1]?Number(match[1]):Math.max(0,size-Number(match[2]))
 const end=match[1]&&match[2]?Math.min(size-1,Number(match[2])):size-1
 return Number.isSafeInteger(start)&&Number.isSafeInteger(end)&&start<=end?{offset:start,length:end-start+1}:null
}

export async function handlePhotoSyncDav(request:Request,env:Env){
 const {pathname}=new URL(request.url)
 const isRoot=pathname===root||pathname===root.slice(0,-1),method=request.method
 if(method==='OPTIONS')return new Response(null,{status:204,headers:baseHeaders})
 if(!['PROPFIND','HEAD','GET'].includes(method))return new Response(null,{status:405,headers:baseHeaders})
 const password=basicPassword(request)
 if(!password)return challenge()
 const inbox=new PhotoSyncInbox(env),receiver=await inbox.authenticate(password)
 if(!receiver)return challenge()
 if(isRoot&&method!=='PROPFIND')return new Response(null,{status:200,headers:baseHeaders})
 const files=await inbox.pair(receiver.user_id,receiver.media_job_id)
 if(!await inbox.stillCurrent(receiver))return challenge()
 const href=(filename:string)=>root+encodeURIComponent(filename)
 const file=files.find(candidate=>href(candidate.filename)===pathname)
 if(!isRoot&&!file)return missing()
 if(method==='PROPFIND'){
  const depth=request.headers.get('Depth')
  if(depth&&!['0','1','infinity'].includes(depth))return new Response(null,{status:400,headers:baseHeaders})
  const directory=davItem(root,'<D:displayname>灵感AI</D:displayname><D:resourcetype><D:collection/></D:resourcetype>')
  const entries=isRoot?(depth==='0'?[]:files):[file!]
  const items=entries.map(entry=>davItem(href(entry.filename),`<D:resourcetype/><D:displayname>${xml(entry.filename)}</D:displayname><D:getcontentlength>${entry.size}</D:getcontentlength><D:getcontenttype>${entry.contentType}</D:getcontenttype><D:getlastmodified>${new Date(entry.createdAt).toUTCString()}</D:getlastmodified>${entry.checksum?`<D:getetag>"${xml(entry.checksum)}"</D:getetag>`:''}`))
  return new Response(`<?xml version="1.0" encoding="utf-8"?><D:multistatus xmlns:D="DAV:">${isRoot?directory:''}${items.join('')}</D:multistatus>`,
   {status:207,headers:{...baseHeaders,'Content-Type':'application/xml; charset=utf-8'}})
 }
 const entry=file!
 const headers=new Headers({...baseHeaders,'Accept-Ranges':'bytes','Content-Type':entry.contentType,
  'Content-Length':String(entry.size),'Last-Modified':new Date(entry.createdAt).toUTCString(),
  'Content-Disposition':`attachment; filename="${entry.filename}"`})
 if(entry.checksum)headers.set('ETag','"'+entry.checksum+'"')
 if(method==='HEAD')return new Response(null,{headers})
 const ifRange=request.headers.get('If-Range')
 const rangeHeader=!ifRange||[headers.get('ETag'),headers.get('Last-Modified')].includes(ifRange)?request.headers.get('Range'):null
 const range=rangeHeader?byteRange(rangeHeader,entry.size):null
 if(rangeHeader&&!range)return new Response(null,{status:416,headers:{...baseHeaders,'Content-Range':`bytes */${entry.size}`}})
 const object=await env.MEDIA.get(entry.objectKey,range?{range}:{})
 if(!object)return missing()
 try{
  const available=await inbox.pair(receiver.user_id,receiver.media_job_id)
  if(!await inbox.stillCurrent(receiver)){await object.body.cancel();return challenge()}
  if(!available.some(candidate=>candidate.objectKey===entry.objectKey)){await object.body.cancel();return missing()}
 }catch(error){await object.body.cancel().catch(()=>{});throw error}
 if(range){
  headers.set('Content-Length',String(range.length))
  headers.set('Content-Range',`bytes ${range.offset}-${range.offset+range.length-1}/${entry.size}`)
 }
 return new Response(object.body as unknown as BodyInit,{status:range?206:200,headers})
}

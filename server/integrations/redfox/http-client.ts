import type { RedFoxClient,RedFoxRankingResponse,RedFoxCommentSubmitResponse,RedFoxCommentResultResponse } from './types'
import { categories } from '../../services/xhs-selection/config'
import { safeHttps,validateRankDate } from './normalizer'
import { noteUrl } from '../../../src/shared/public-note'
import { RedFoxError,businessError,hotspot3801 } from './errors'
import type { HotspotPage, HotspotQuery, HotspotWorkPage, HotspotWorkQuery } from '../../../shared/xhs-hotspots'

interface Options {slot?:(timeout:number)=>Promise<()=>Promise<void>>;apiKey:string;transport?:typeof fetch;now?:()=>Date;timeoutMs?:number;maxBytes?:number;timeZone?:string;beforeRequest?:()=>Promise<void>}
/** Worker-only. The endpoint cannot be set by a browser, environment URL or supplier response. */
export class HttpRedFoxClient implements RedFoxClient {
  #key:string
  #options:Options
  #tail:Promise<unknown>=Promise.resolve()
  constructor(options:Options){this.#key=options.apiKey?.trim();this.#options=options;if(!this.#key)throw new RedFoxError('REDFOX_KEY_MISSING')}
  async getNoteMedia(link:string){
    const url=noteUrl(link)
    const data=object(await this.#request(new URL('https://redfox.hk/story/api/parseWork/videoDownload/xhs'),'POST',{url:url.href}))
    if(!Array.isArray(data.resources))throw new RedFoxError('REDFOX_INVALID_RESPONSE')
    const images=data.resources.filter(r=>r?.type==='image')
    if(data.videoUrl||!images.length||images.length!==data.resources.length)throw new RedFoxError('REDFOX_INVALID_RESPONSE')
    const profile=(data.user??data.author) as Record<string,unknown>|undefined
    const author=[profile?.nickname,profile?.nickName,profile?.name,data.nickname,data.authorName,data.author].find((v):v is string=>typeof v==='string'&&!!v.trim()&&v.length<=200)
    const tags=data.tagList??data.topics
    const topics=Array.isArray(tags)?tags.map(v=>typeof v==='string'?v:v?.name).filter(v=>typeof v==='string'&&v.trim()&&v.length<=64).slice(0,20):[]
    return {author:author?.trim()||'',topics,title:stringField(data.title).trim(),body:stringField(data.desc).trim(),urls:images.map(r=>r.downloadUrl as unknown)}
  }
  async getDailyRanking(input:{rankDate:string;category:string}):Promise<RedFoxRankingResponse>{
    if(!validateRankDate(input.rankDate,this.#options.now?.()??new Date(),this.#options.timeZone??'Asia/Shanghai')||!categories.includes(input.category as typeof categories[number]))throw new RedFoxError('REDFOX_INVALID_INPUT')
    const url=new URL('https://redfox.hk/story/api/cozeSkill/getXhsCozeSkillDataOne')
    url.searchParams.set('rankDate',input.rankDate);url.searchParams.set('category',input.category)
    return this.#enqueue(async()=>{
      const data=await this.#request(url,'GET')
      if(!Array.isArray(data)||data.length>2000||data.some(row=>!row||typeof row!=='object'||Array.isArray(row)))throw new RedFoxError('REDFOX_INVALID_RESPONSE')
      return {code:2000,data:data as Record<string,unknown>[]}
    })
  }
  #enqueue<T>(work:()=>Promise<T>):Promise<T>{const task=this.#tail.then(work);this.#tail=task.catch(()=>undefined);return task}
  async getHotspots(input:HotspotQuery):Promise<HotspotPage>{
    const {keyword,sort,page}=input
    if(typeof keyword!=='string'||keyword.length>100||!['updateTime','hotView'].includes(sort)||!Number.isSafeInteger(page)||page<1)throw new RedFoxError('REDFOX_INVALID_INPUT')
    const url=new URL('https://redfox.hk/story/api/xhsHotWork/hotList')
    return this.#enqueue(async()=>{
      const data=object(await this.#request(url,'POST',{...(keyword.trim()?{keyword:keyword.trim()}:{}),sort,page}))
      const {list,pages,total}=data
      if(!Array.isArray(list)||list.length>2000||!count(pages)||!count(total))throw new RedFoxError('REDFOX_INVALID_RESPONSE')
      return {pages,total,list:list.map(value=>{
        const row=object(value)
        if(typeof row.hotName!=='string'||!row.hotName.trim()||typeof row.hotId!=='string'||!row.hotId)throw new RedFoxError('REDFOX_INVALID_RESPONSE')
        return {hotId:row.hotId,hotName:row.hotName,hotView:metricCount(row.hotView),
          createTime:typeof row.createTime==='string'?row.createTime:'',updateTime:typeof row.updateTime==='string'?row.updateTime:''}
      })}
    })
  }
  async getHotspotWorks({hotId,sort,page}:HotspotWorkQuery):Promise<HotspotWorkPage>{
    if(!taskId(hotId)||!['likeNum','publishTime'].includes(sort)||!Number.isSafeInteger(page)||page<1)throw new RedFoxError('REDFOX_INVALID_INPUT')
    return this.#enqueue(async()=>{
      const endpoint=new URL('https://redfox.hk/story/api/xhsHotWork/hotOpusList')
      const {list,pages,total}=object(await this.#request(endpoint,'POST',{hotId,sort,page}))
      if(!Array.isArray(list)||list.length>2000||!count(pages)||!count(total))throw new RedFoxError('REDFOX_INVALID_RESPONSE')
      return {pages,total,list:list.map(value=>{
        const row=object(value)
        if(!taskId(row.opusId)||(row.hotId!=null&&row.hotId!==hotId))throw new RedFoxError('REDFOX_INVALID_RESPONSE')
        let url:string|null=null
        if(typeof row.url==='string'){try{url=noteUrl(row.url).href}catch{/* Omit an unsupported source link. */}}
        return {opusId:row.opusId,title:stringField(row.title),description:stringField(row.description),nickname:stringField(row.nickname),
          type:stringField(row.type),publishTime:stringField(row.publishTime),url,cover:safeHttps(row.cover)??(Array.isArray(row.images)?safeHttps(row.images[0]):null),
          likeNum:metricCount(row.likeNum),commentNum:metricCount(row.commentNum)}
      })}
    })
  }
  async #request(url:URL,method:'GET'|'POST',body?:unknown):Promise<unknown>{
    let release:(()=>Promise<void>)|undefined
    try{release=await this.#options.slot?.(this.#options.timeoutMs??20000)}catch{throw new RedFoxError('REDFOX_RATE_LIMITED',429)}
    try{await this.#options.beforeRequest?.()}catch(e){await release?.();throw e}
    const controller=new AbortController(),timeoutMs=this.#options.timeoutMs??20000,maxBytes=this.#options.maxBytes??2*1024*1024
    let reader:ReadableStreamDefaultReader<Uint8Array>|undefined
    let timer:ReturnType<typeof setTimeout>|undefined
    const timeout=new Promise<never>((_,reject)=>{timer=setTimeout(()=>{controller.abort();void reader?.cancel().catch(()=>undefined);reject(new RedFoxError('REDFOX_TIMEOUT'))},timeoutMs)})
    const perform=async()=>{
      const response=await (this.#options.transport??fetch)(url,{method,headers:{REDFOX_API_KEY:this.#key,Accept:'application/json',...(method==='POST'&&body!==undefined?{'Content-Type':'application/json'}:{})},...(body?{body:JSON.stringify(body)}:{}),redirect:'manual',signal:controller.signal})
      if(response.status>=300&&response.status<400){void response.body?.cancel().catch(()=>undefined);throw new RedFoxError('REDFOX_REDIRECT_BLOCKED',response.status)}
      if(!response.ok){void response.body?.cancel().catch(()=>undefined);throw new RedFoxError(response.status===401?'REDFOX_AUTH_FAILED':response.status===403?'REDFOX_FORBIDDEN':response.status===429?'REDFOX_RATE_LIMITED':'REDFOX_UNAVAILABLE',response.status)}
      if(Number(response.headers.get('Content-Length')??0)>maxBytes){void response.body?.cancel().catch(()=>undefined);throw new RedFoxError('REDFOX_RESPONSE_TOO_LARGE')}
      reader=response.body?.getReader();if(!reader)throw new RedFoxError('REDFOX_INVALID_RESPONSE')
      const chunks:Uint8Array[]=[];let size=0
      while(true){const part=await reader.read();if(part.done)break;size+=part.value.byteLength;if(size>maxBytes){await reader.cancel();throw new RedFoxError('REDFOX_RESPONSE_TOO_LARGE')}chunks.push(part.value)}
      const bytes=new Uint8Array(size);let at=0;for(const chunk of chunks){bytes.set(chunk,at);at+=chunk.byteLength}
      let parsed:unknown
      try{parsed=JSON.parse(new TextDecoder().decode(bytes))}catch{throw new RedFoxError('REDFOX_INVALID_RESPONSE')}
      if(!parsed||typeof parsed!=='object'||Array.isArray(parsed))throw new RedFoxError('REDFOX_INVALID_RESPONSE')
      const value=parsed as Record<string,unknown>
      if(typeof value.code!=='number')throw new RedFoxError('REDFOX_INVALID_RESPONSE')
      if(value.code===3801&&url.pathname==='/story/api/xhsHotWork/hotOpusList')throw hotspot3801(value.msg||value.message)
      if(value.code!==2000)throw businessError(value.code)
      // Never retain an echoed credential or supplier message in storage, logs or API results.
      if(value.data===undefined)throw new RedFoxError('REDFOX_INVALID_RESPONSE')
      return JSON.parse(JSON.stringify(value.data).split(this.#key).join('[REDACTED]')) as unknown
    }
    try{return await Promise.race([perform(),timeout])}catch(e){if(e instanceof RedFoxError)throw e;throw new RedFoxError(controller.signal.aborted?'REDFOX_TIMEOUT':'REDFOX_NETWORK_ERROR')}finally{clearTimeout(timer);await release?.()}
  }
  async submitComments(input:{opusId:string;dataNum:number}):Promise<RedFoxCommentSubmitResponse>{
    if(!/^[a-fA-F0-9]{24}$/.test(input.opusId)||!Number.isInteger(input.dataNum)||input.dataNum<1||input.dataNum>40)throw new RedFoxError('REDFOX_INVALID_INPUT')
    return this.#enqueue(async()=>{
      const data=object(await this.#request(new URL('https://redfox.hk/story/api/xhs/commentSubmit'),'POST',input))
      if(!taskId(data.taskId)||data.status!=='pending'||typeof data.visibleAfterTime!=='string'||data.visibleAfterTime.length>50)throw new RedFoxError('REDFOX_INVALID_RESPONSE')
      return {code:2000,data:{taskId:data.taskId,status:data.status,visibleAfterTime:data.visibleAfterTime}}
    })
  }
  async getCommentResult(input:{taskId:string}):Promise<RedFoxCommentResultResponse>{
    if(!taskId(input.taskId))throw new RedFoxError('REDFOX_INVALID_INPUT')
    return this.#enqueue(async()=>{
      const url=new URL('https://redfox.hk/story/api/xhs/commentResult')
      url.searchParams.set('taskId',input.taskId)
      const data=object(await this.#request(url,'POST'))
      if(data.taskId!==input.taskId)throw new RedFoxError('REDFOX_TASK_MISMATCH')
      if(!['pending','processing','completed'].includes(String(data.status)))throw new RedFoxError('REDFOX_INVALID_RESPONSE')
      const list=data.commentList??(data.status==='completed'?null:[]),dataNum=data.dataNum??(data.status==='completed'?null:0),received=data.received??(data.status==='completed'?null:0)
      if(!Array.isArray(list)||list.length>2000||list.some(row=>!row||typeof row!=='object'||Array.isArray(row))||!count(dataNum)||!count(received))throw new RedFoxError('REDFOX_INVALID_RESPONSE')
      const fields=['commentId','noteId','content','createTime','likeNum','subCommentCount']
      return {code:2000,data:{taskId:input.taskId,status:String(data.status),dataNum,received,commentList:list.map(row=>Object.fromEntries(fields.filter(key=>key in row).map(key=>[key,row[key]])))}}
    })
  }
}

function object(value:unknown):Record<string,unknown>{if(!value||typeof value!=='object'||Array.isArray(value))throw new RedFoxError('REDFOX_INVALID_RESPONSE');return value as Record<string,unknown>}
function taskId(value:unknown):value is string{return typeof value==='string'&&/^[a-zA-Z0-9_-]{1,128}$/.test(value)}
function count(value:unknown):value is number{return typeof value==='number'&&Number.isSafeInteger(value)&&value>=0}
function stringField(value:unknown){return typeof value==='string'?value:''}
function metricCount(value:unknown){const n=typeof value==='string'&&/^\d+$/.test(value)?Number(value):value;return count(n)?n:null}

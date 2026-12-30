export type PublicFailureCode='DNS_TIMEOUT'|'DNS_UNAVAILABLE'|'UNSAFE_ADDRESS'|'PAGE_TIMEOUT'|'PAGE_UNAVAILABLE'|'UNSUPPORTED_PAGE'|'REDIRECT_REJECTED'|'PLATFORM_ACCESS_RESTRICTED'
export interface NoteImageVersions {primary:string;alternates:string[];liveUrl?:string}
export interface PublicNoteResult{imageVersions?:NoteImageVersions[];status:'success'|'partial'|'blocked'|'unsupported'|'failed';contentSource:'public-page'|'share-text'|'none';title:string;author:string;body:string;topics:string[];images:string[];sourceUrl:string;warnings:string[];failureCode?:PublicFailureCode}
const hosts=['xiaohongshu.com','www.xiaohongshu.com'],shortHosts=['xhslink.com','www.xhslink.com','xhslink.cn','www.xhslink.cn']
export function trustedNoteOrigin(url:URL){return url.protocol==='https:'&&!url.username&&!url.password&&!url.port&&[...hosts,...shortHosts].includes(url.hostname)}
export function noteUrl(value:string):URL{
 if(typeof value!=='string'||value.length>2048||/[\\\x00-\x20\x7f]/.test(value))throw new Error('请提供有效的小红书公开笔记链接')
 const url=new URL(value),short=shortHosts.includes(url.hostname)
 if(url.protocol==='http:'&&short)url.protocol='https:'
 if(!trustedNoteOrigin(url)||!(hosts.includes(url.hostname)&&/^\/(?:explore|discovery\/item)\/[a-f0-9]{24}\/?$/i.test(url.pathname)||short&&/^\/[A-Za-z0-9_-]+(?:\/[A-Za-z0-9_-]+){0,2}\/?$/.test(url.pathname)))throw new Error('仅支持小红书公开笔记或分享短链')
 url.hash='';return url
}
export function noteId(value:string){return /\/(?:explore|discovery\/item)\/([a-f0-9]{24})\/?$/i.exec(new URL(value).pathname)?.[1].toLowerCase()??''}
export function imageSourceUrl(value:string):string{
 if(typeof value!=='string'||value.length>2048||/[\\\x00-\x20\x7f]/.test(value))throw new Error('图片来源地址不受支持')
 const url=new URL(value);if(url.protocol==='http:')url.protocol='https:'
 if(url.protocol!=='https:'||url.username||url.password||url.port||!['sns-web-i10.rednotecdn.com','ci.xiaohongshu.com','sns-img-hw.xhscdn.com','sns-webpic-qc.xhscdn.com','sns-webpic.xhscdn.com','sns-img-bd.xhscdn.com'].includes(url.hostname))throw new Error('图片来源地址不受支持')
 url.hash='';return url.href
}
// Only a video explicitly supplied for the same Live photo is eligible.
export function liveSourceUrl(value:unknown){
 if(typeof value!=='string'||value.length>2048)return
 try{
  const url=new URL(value)
  if(url.protocol==='http:')url.protocol='https:'
  if(url.protocol!=='https:'||url.username||url.password||url.port||!['sns-video-v6.xhscdn.com','sns-video-qc.xhscdn.com','sns-video-bd.xhscdn.com'].includes(url.hostname))return
  url.hash=''
  return url.href
 }catch{return}
}
export function referenceText(data:{title?:string;body?:string;topics?:string[]}):string{
 const value=[data.title??'',data.body??'',(data.topics??[]).map(t=>'#'+t).join(' ')].filter(Boolean).join('\n\n')
 if(Array.from(value).length>6000)throw new Error('参考文字超过6000字符，请先精简并保存素材正文后创建任务；原始资料未被截断')
 return value
}

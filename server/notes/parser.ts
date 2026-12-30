import {imageSourceUrl,noteId,liveSourceUrl,type NoteImageVersions,type PublicNoteResult} from '../../src/shared/public-note'
export const emptyResult=(sourceUrl='',status:PublicNoteResult['status']='failed'):PublicNoteResult=>({status,contentSource:'none',title:'',author:'',body:'',topics:[],images:[],sourceUrl,warnings:[]})
function decode(value:string){return value.replace(/&(?:amp|quot|apos|lt|gt|#\d+|#x[a-f0-9]+);/gi,entity=>{const named:Record<string,string>={'&amp;':'&','&quot;':'"','&apos;':"'",'&lt;':'<','&gt;':'>'};if(named[entity.toLowerCase()])return named[entity.toLowerCase()];const n=entity[2].toLowerCase()==='x'?parseInt(entity.slice(3,-1),16):parseInt(entity.slice(2,-1),10);return n>0&&n<=0x10ffff?String.fromCodePoint(n):''})}
function jsonObject(source:string,start:number):unknown{
 let depth=0,quoted=false,escaped=false,end=-1
 for(let i=start;i<source.length;i++){const c=source[i];if(quoted){if(escaped)escaped=false;else if(c==='\\')escaped=true;else if(c==='"')quoted=false}else if(c==='"')quoted=true;else if(c==='{')depth++;else if(c==='}'&&--depth===0){end=i+1;break}}
 if(end<0)throw new Error('incomplete')
 const raw=source.slice(start,end);let clean='',inside=false,escape=false
 for(let i=0;i<raw.length;i++){const c=raw[i];if(inside){clean+=c;if(escape)escape=false;else if(c==='\\')escape=true;else if(c==='"')inside=false}else if(c==='"'){inside=true;clean+=c}else{const token=/^(undefined|NaN)\b/.exec(raw.slice(i,i+10));if(token){clean+='null';i+=token[0].length-1}else clean+=c}}
 return JSON.parse(clean)
}
export function parsePublicPage(html:string,url:string):PublicNoteResult{
 const result=emptyResult(url),pageTitle=decode(/<title[^>]*>([^<]*)<\/title>/i.exec(html)?.[1]??'')
 if(/登录|安全验证|访问限制|验证码|captcha|access denied/i.test(pageTitle))return {...result,status:'blocked',warnings:['平台要求登录或验证，请手动粘贴公开原文；不会尝试绕过访问限制']}
 const id=noteId(url);let note:any
 if(id)for(const script of html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script\s*>/gi)){
  const assignment=/\bwindow\.__INITIAL_STATE__\s*=\s*(\{)/.exec(script[1]);if(!assignment)continue
  let candidate:any
  try{const state=jsonObject(script[1],assignment.index+assignment[0].lastIndexOf('{')) as any;candidate=state?.note?.noteDetailMap?.[id]?.note??state?.noteData?.data?.noteData}catch{
   // Unrelated state may use Map/Set. Read only the JSON note map; never run JS.
   const map=/"noteDetailMap"\s*:\s*(\{)/.exec(script[1]);if(map)try{candidate=(jsonObject(script[1],map.index+map[0].lastIndexOf('{')) as any)?.[id]?.note}catch{/* Unsupported note data stays unavailable. */}
  }
  if(candidate){const identity=candidate.noteId??candidate.id;if(typeof identity==='string'&&identity.toLowerCase()===id&&(candidate.id===undefined||typeof candidate.id==='string'&&candidate.id.toLowerCase()===id))note=candidate}
 }
 const limit=(value:unknown,max:number,name:string)=>{if(typeof value!=='string'){if(value!==undefined&&value!==null)result.warnings.push(name+'字段格式不正确，请手动核对');return ''}if(Array.from(value).length>max){result.warnings.push(name+'超过保存上限，请手动补充或精简；未截断原文');return ''}return value.trim()}
 if(note){
  const author=[note.user?.nickname,note.user?.nickName].find(value=>typeof value==='string'&&value.trim())??note.user?.nickname??note.user?.nickName
  result.title=limit(note.title,300,'标题');result.author=limit(author,200,'作者');result.body=limit(note.desc,10000,'正文')
  if(note.tagList!=null&&(!Array.isArray(note.tagList)||note.tagList.some((t:any)=>typeof t?.name!=='string'||!t.name.trim())))result.warnings.push('部分话题字段不完整，请核对原文；仅保留可读取话题')
  if(note.imageList!=null&&!Array.isArray(note.imageList))result.warnings.push('图片来源字段格式不正确，请核对原文')
  const tags=[...(Array.isArray(note.tagList)?note.tagList.map((t:any)=>t?.name):[]),...Array.from(result.body.matchAll(/#([^#\n]+?)\[话题\]#/g),m=>m[1])]
  result.topics=[...new Set(tags.filter((t):t is string=>typeof t==='string'&&!!t.trim()).map(t=>t.trim()))].filter(t=>{if(Array.from(t).length<=64)return true;result.warnings.push('部分话题过长，未纳入话题列表');return false}).slice(0,20)
  if(new Set(tags.filter((t):t is string=>typeof t==='string'&&!!t.trim()&&Array.from(t.trim()).length<=64).map(t=>t.trim())).size>20)result.warnings.push('话题超过20项，仅保留前20个不同话题，请核对')
  const sources=new Map<string,NoteImageVersions>()
  for(const image of Array.isArray(note.imageList)?note.imageList:[]){
   const versions=noteImageVersions(image)
   if(!versions){result.warnings.push('部分图片来源不受支持或仅有缩略图，已跳过，请核对后上传清晰参考图');continue}
   if(!sources.has(versions.primary))sources.set(versions.primary,versions)
   if(sources.size>10){result.warnings.push('图片来源超过10项，仅保留前10个不同来源，请核对');break}
  }
  result.images=[...sources.keys()].slice(0,10)
  const versions=[...sources.values()].slice(0,10)
  if(versions.some(v=>v.liveUrl||v.alternates.length))result.imageVersions=versions
  result.contentSource='public-page';result.status=result.body?'success':result.title?'partial':'failed'
  if(note.type==='video')result.warnings.push('仅提取公开视频笔记文字及封面来源，不下载视频')
 }else{
  const meta:Record<string,string>={};for(const match of html.matchAll(/<meta\b[^>]*>/gi)){const attributes:Record<string,string>={};for(const attr of match[0].matchAll(/([\w:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g))attributes[attr[1].toLowerCase()]=decode(attr[2]??attr[3]);const key=attributes.property??attributes.name;if(key&&attributes.content){
   meta[key.toLowerCase()]=attributes.content
   if(key.toLowerCase()==='og:image'&&result.images.length<10){
    try{
     const src=imageSourceUrl(attributes.content)
     if(!result.images.includes(src))result.images.push(src)
    }catch{/* Never import an external metadata image. */}
   }
  }} 
  // Metadata is an unverified summary, never a successful full-body extraction.
  result.title=limit(meta['og:title'],300,'标题');result.body=limit(meta['og:description']??meta.description,10000,'摘要');result.author=limit(meta.author,200,'作者')
  if(result.title||result.body){result.status='partial';result.contentSource='public-page';result.warnings.push('仅读到页面元数据摘要，请核对并手动补齐原文')}
 }
 if(result.status==='failed'){result.contentSource='none';result.warnings.push('未读到对应公开笔记正文，请手动粘贴或上传参考图片')}
 if(result.status==='success'&&result.warnings.length)result.status='partial'
 result.warnings=[...new Set(result.warnings)];return result
}
export function shareFallback(text:string,url:string):PublicNoteResult{
 const body=text.replace(/https?:\/\/[^\s<>"“”]+/gi,'').replace(/复制(?:本条|这条)?(?:链接|内容).*$/gm,'').replace(/\s*复制后直接打开【小红书】[，,]?\s*笔记即刻可见[。.!！]?\s*$/u,'').trim(),result=emptyResult(url,'partial')
 if(body&&Array.from(body).length<=10000){result.body=body;const title=body.split(/\r?\n/)[0];result.title=Array.from(title).length<=300?title:'';result.contentSource='share-text';result.warnings=['这是分享文字中的可见内容，未验证为平台完整原文']}
 return result
}

// Group only within one imageList entry. Never synthesize CDN paths or drop signatures.
function noteImageVersions(image:any):NoteImageVersions|undefined{
 const urls=new Map<string,number>(),preview=new Set<string>()
 function add(value:unknown,rank:number){
  if(typeof value!=='string'||!value)return
  try{
   const url=imageSourceUrl(value.startsWith('//')?'https:'+value:value)
   if(rank<0)preview.add(url)
   else urls.set(url,Math.max(rank,urls.get(url)??0))
  }catch{/* One bad rendition must not discard the other versions. */}
 }
 add(image?.urlPre,-1)
 add(image?.urlOriginal,5);add(image?.originalUrl,5);add(image?.urlDefault,2);add(image?.url,1)
 if(Array.isArray(image?.infoList))for(const entry of image.infoList.slice(0,32)){
  const scene=String(entry?.imageScene??'').toUpperCase()
  add(entry?.url,/(PRV|PREVIEW|THUMB|SMALL)/.test(scene)?-1:/ORIGIN|_HD$/.test(scene)?5:/DTL|DETAIL/.test(scene)?3:0)
 }
 const [primary,...others]=[...urls.keys()].filter(url=>!preview.has(url)).sort((a,b)=>urls.get(b)!-urls.get(a)!)
 if(!primary)return
 const streams=image?.stream?.h264
 const liveUrl=image?.livePhoto===true&&Array.isArray(streams)?streams.slice(0,5).map(v=>liveSourceUrl(v?.masterUrl)).find(Boolean):undefined
 return {primary,alternates:others.slice(0,2),...(liveUrl?{liveUrl}:{})}
}

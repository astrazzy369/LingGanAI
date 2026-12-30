import {cleanNote} from '../../src/shared/note-text'
export type Fields={title:string;body:string;author:string;topics:string[]}
export const rule=2
export function fields(d:Record<string,unknown>):Fields{
 const val=(x:unknown)=>typeof x==='string'?x.trim():''
 return {title:val(d.title),body:val(d.body),author:val(d.author),topics:Array.isArray(d.topics)?d.topics.map(val).filter(Boolean):[]}
}
export function organize(raw:Fields,page?:Fields,share=''){
 // Parse markers independently of delimiters. Keep mentions and meaningful inline text.
 const tags=new Set(raw.topics)
 const marker=/#([^#\r\n]{1,64})\[话题\]#/gu
 function caption(value:string){
  return value.split(/\r?\n/).map(line=>{
   const rest=line.replace(marker,(_,name)=>{if(name.trim())tags.add(name.trim());return ''}).trim()
   if(!rest||/^@\S+(?:\s+@\S+)*$/u.test(rest))return rest
   const first=line.search(marker)
   if(first<0)return line
   const tail=line.slice(first).replace(marker,'').trim()
   if(!tail||/^@\S+(?:\s+@\S+)*$/u.test(tail))return [line.slice(0,first).trimEnd(),tail].filter(Boolean).join('\n')
   return line.replace(marker,'#$1')
  }).join('\n').trim()
 }
 let title=raw.title,body=raw.body,inferred=false
 const first=title.search(marker)
 if(first>=0){
  const tail=caption(title.slice(first))
  title=title.slice(0,first).trim()
  if(tail&&!body.includes(tail))body=[body,tail].filter(Boolean).join('\n')
 }
 const description=caption(body)
 body=''
 const a={topics:[...tags]}
 const boundary=page?.title||share.split(/https?:\/\//)[0].trim().replace(/(?:\.{3}|…)$/,'').trim()
 if(!description||first>=0||/^@/.test(description)){
  const dash=a.topics.length&&title.match(/^([^\r\n]{1,300}?) - ([\s\S]+)$/u)
  const line=title.match(/^([^\n\r]{1,300})[\r\n]+([\s\S]+)$/u)
  const sentence=a.topics.length&&title.match(/^([^\n]{3,35}?[吗呢呀吧！!？?。])\s+(.{4,})$/u)
  const parts=dash||line||sentence
  if(page?.title&&title.startsWith(page.title)&&title!==page.title){
   body=title.slice(page.title.length).replace(/^\s*-?\s*/,'');title=page.title
  }else if(parts){
   title=parts[1].trim();body=parts[2].trim();inferred=!dash
  }else if(boundary&&title.startsWith(boundary+' ')&&boundary.length>=4){
   body=title.slice(boundary.length).trim();title=boundary;inferred=true
  }
 }
 if(Array.from(title).length>300&&!body){body=title;title='';inferred=true}
 body=[body,description].filter((v,i,all)=>v&&all.indexOf(v)===i).join('\n')
 const web=cleanNote(caption(page?.body||''),page?.topics||[])
 const topics=[...new Set([...tags,...web.topics])]
 if(page?.title&&web.body)inferred=false
 const data={title:page?.title||title,body:web.body||body,author:page?.author||raw.author,topics}
 return {data,inferred}
}
export function issues(d:Fields){
 return [!d.title?'缺标题':d.title.includes('[话题]#')||/[\r\n]/.test(d.title)?'标题混入图文':Array.from(d.title).length>40?'标题偏长':'',
 !d.body?(d.topics.length?'未发现独立正文':'缺少正文'):'',!d.author?'缺作者':'',!d.topics.length?'未发现话题':''].filter(Boolean)
}

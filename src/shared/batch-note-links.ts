import {noteId,noteUrl} from './public-note'

// Retain signed query parameters for the fetch, deduplicate on the public note ID.
export function batchNoteLinks(text:string){
 const seen=new Set<string>(),links:string[]=[]
 let repeats=0,invalid=0
 for(const line of text.split(/\r?\n/)){
  if(!line.trim())continue
  const urls=line.match(/https?:\/\/[^\s<>"“”，。；、！？,;（）()【】]+/gi)
  if(!urls){invalid++;continue}
  for(const value of urls){
   try{
    const url=noteUrl(value),key=noteId(url.href)||url.hostname.replace(/^www\./,'')+url.pathname.replace(/\/$/,'')
    if(seen.has(key)){repeats++;continue}
    seen.add(key)
    links.push(url.href)
   }catch{invalid++}
  }
 }
 return {links,repeats,invalid}
}

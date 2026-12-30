/** Preserve inline text, stripping only a suffix of platform topic markers. */
export function cleanNote(body:string,topics:string[]=[]){
 const collected=new Set(topics)
 const marker=/#([^#\r\n]{1,64})\[话题\]#/g
 let start=-1,end=-1
 const suffix:string[]=[]
 for(const match of body.matchAll(marker)){
  if(start<0||body.slice(end,match.index).trim()){
   start=match.index
   suffix.length=0
  }
  end=match.index+match[0].length
  suffix.push(match[1].trim())
 }
 if(start>=0&&!body.slice(end).trim()){
  for(const t of suffix)if(t)collected.add(t)
  body=body.slice(0,start).trimEnd()
 }
 return {body,topics:[...collected]}
}
export function copyParts(result:{title:string;body:string;tags:string[]}){
 const main=[result.title,result.body].filter(Boolean).join('\n\n')
 const topics=result.tags.map(t=>'#'+t.replace(/^#+/,'')).join(' ')
 return {main,topics,all:[main,topics].filter(Boolean).join('\n\n')}
}

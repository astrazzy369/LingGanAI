import {AuthError} from '../auth/errors'

// Recognize only a trailing block. Inline #mentions and URL fragments are not a topic list.
export function pastedTopics(text:string){
 const pattern=/[#＃]([^#＃\r\n]{1,128}?)\[话题\][#＃]|[#＃]([^\s#＃，,。！？!?、；;：:]+)(?:[#＃](?=\s|$))?/gu
 const tags:string[]=[]
 let end=0
 for(const match of text.matchAll(pattern)){
  const gap=text.slice(end,match.index)
  if(/[^\s，,、；;]/u.test(gap))tags.length=0
  if(!tags.length&&match.index&&!/[\s，,。！？!?、；;：:\p{Script=Han}]/u.test(text[match.index-1]))continue
  const tag=(match[1]??match[2]).trim()
  if(tag)tags.push(tag)
  end=match.index+match[0].length
 }
 return /^[\s，,、；;。]*$/u.test(text.slice(end))?tags:[]
}

export function sourceTopics(sourceNote:string,referenceText:string){
 const source=sourceNote?JSON.parse(sourceNote):null
 const raw:string[]=source?.topics?.length?source.topics:pastedTopics(source?.body??referenceText)
 const tags=raw.map(tag=>tag.replace(/^[#＃]+/u,'').trim()).filter(Boolean)
 if(tags.length>20||tags.some(tag=>Array.from(tag).length>64))throw new AuthError(400,'INVALID_RECORD','原文话题最多 20 个，每个最多 64 字，请调整后再生成')
 return tags
}

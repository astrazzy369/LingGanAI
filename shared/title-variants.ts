export const directions=['智能推荐','保留原句式','情绪强化','好奇悬念','痛点解决','真实分享','人群定位','反差对比']
export const titleSize=(text:string)=>[...new Intl.Segmenter('zh',{granularity:'grapheme'}).segment(text)].length
export const titleKey=(title:string)=>title.normalize('NFKC').toLowerCase().replace(/[\s\p{P}]/gu,'')
export function validVariant(text:unknown):text is string{
 return typeof text==='string'&&!!titleKey(text)&&!/[\r\n]/.test(text)&&titleSize(text)<=20&&Array.from(text).length<=120
}

import {categories,canonicalSubject} from './product-creation'
export type Overrides=Record<string,Record<string,string>>
export const general='通用商品'
export const scopeKeys=Object.entries(categories).flatMap(([parent,items])=>[parent,...items.map(item=>parent+' / '+item)])
export const scopeModules=(feature:string)=>['base',...(
 feature==='copywriting'?['full','hot']:feature==='copywriting-personal'?['hot']:
 ['image-observe-plan','image-batch','image-batch-plan','image-analysis','optimizer'].includes(feature)?['full']:[])]
export const scopeId=(area:string,subject:string)=>area==='base'?subject:area+':'+subject
export function subjectKey(label:unknown){
 if(typeof label!=='string')return general
 const clean=label.trim().replace(/\s*[/／>]\s*/g,' / ')
 if(scopeKeys.includes(clean))return clean
 const [name,item]=clean.split(' / ')
 const normalized=canonicalSubject(name,item)
 const key=[normalized.category,normalized.item].filter(Boolean).join(' / ')
 if(scopeKeys.includes(key))return key
 return scopeKeys.find(k=>k.endsWith(' / '+clean))??general
}
export function taskCategory(data:Record<string,unknown>,fallback?:string){
 const choice=(data.imageOptions as {productChoice?:unknown}|undefined)?.productChoice??data.copySubject
 if(choice&&typeof choice==='object'&&'category' in choice&&typeof choice.category==='string'){
  return [choice.category,'item' in choice&&choice.item].filter(Boolean).join(' / ')
 }
 return fallback||String(data.imageCategory??'')
}
export function splitBody(body:string){
 const parts:Record<string,string>={}
 const headers=[...body.matchAll(/^【([A-Za-z][A-Za-z0-9_]*)】[ \t\r]*$/gm)]
 for(const [i,h] of headers.entries())parts[h[1]]=body.slice(h.index!+h[0].length,headers[i+1]?.index).trim()
 return parts
}
export const joinBody=(parts:Record<string,string>)=>Object.entries(parts).map(([name,text])=>'【'+name+'】\n'+text).join('\n')
// A Wenxi shot replaces the entire shared shot, including contradictory camera cues.
export function wenxiShot(overrides:Overrides,subject:string){
 const source=[subject,subject.split(' / ')[0]].find(key=>overrides[key]?.['@wenxi']?.trim())
 return source?{source,text:overrides[source]['@wenxi'].replace(/\r\n?/g,'\n')}:undefined
}
export function resolvedBody(body:string,overrides:Overrides,area:string,subject:string){
 const parts=splitBody(body),sources:Record<string,string>={}
 const keys=[...new Set([general,subject.split(' / ')[0],subject])]
 let changed=false
 for(const section of Object.keys(parts)){
  sources[section]=general
  for(const key of keys){
   const scope=scopeId(area,key),text=overrides[scope]?.[section]
   if(text?.trim()){parts[section]=text;sources[section]=scope;changed=true}
  }
 }
 return {parts,sources,body:changed?joinBody(parts):body}
}

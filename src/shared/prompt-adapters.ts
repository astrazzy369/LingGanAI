import {general,scopeId,type Overrides} from './prompt-scopes'

export const adapterNames:Record<string,string>={
 general:'其他模型',seedream:'Seedream',qwen:'Qwen Image',design:'设计类生图',reason:'深度推理模型',structured:'其他结构化输出模型',gemini:'Gemini',gpt:'GPT',wenxi:'MiniMax 文戏',wuxi:'MiniMax 武戏',
 wan:'Wan',horse:'HappyHorse',kling:'Kling',
 vidu:'Vidu',h3:'MiniMax / 海螺 H3',pixverse:'PixVerse',flux:'FLUX',vivix:'Vivix'
}
// Model IDs come from the verified route, never from a display alias or note.
export function adapterKey(id:string){
 const value=id.toLowerCase()
 if(/^(seedream|dola-seedream)/.test(value))return 'seedream'
 if(value.startsWith('qwen-image-'))return 'qwen'
 if(/^(ideogram|recraft|krea|mai-image)/.test(value))return 'design'
 if(/^(deepseek|kimi|moonshotai|qwen|glm)/.test(value))return 'reason'
 if(/gemini/.test(value))return 'gemini'
 if(/gpt/.test(value))return 'gpt'
 if(/^(tencent|minimax\/)/.test(value))return 'structured'
 if(/minimax|hailuo/.test(value))return /文戏|wenxi/.test(value)?'wenxi':/武戏|wuxi/.test(value)?'wuxi':'h3'
 if(value.startsWith('happyhorse'))return 'horse'
 if(/^(happy)?wan-?/.test(value))return 'wan'
 return ['kling','vidu','pixverse','flux','vivix'].find(k=>value.startsWith(k+'-'))??'general'
}
export interface AdapterRules{
 outfitRules:Record<string,[string,string]>
 productMotion:string
 productExclusions:string
}
export function guidance(overrides:Overrides,area:string,subject:string,requested:string,factory:AdapterRules){
 const parent=subject.split(' / ')[0]
 const candidates=[subject,parent,general].map(k=>scopeId(area,k))
 const source=candidates.find(k=>overrides[k]?.['@focus']?.trim())
 const rules=overrides['@models']
 const adapter=rules&&Object.hasOwn(rules,requested)&&rules[requested]?.trim()?requested:rules?.general?.trim()?'general':undefined
 const preset=overrides[parent]?.['@motion']
 const jewelry=preset==='jewelry-v1'
 const nailLash=preset==='nail-lash-v1'
 const product=jewelry||nailLash||preset==='product-v1'
 const outfitV11=preset==='outfit-v1.1'
 const outfit=outfitV11||preset==='outfit'
 const rule=adapter?rules[adapter]:''
 const replacement=(outfit||product)&&adapter?factory.outfitRules[adapter]:undefined
 let adapted=rule
 if(replacement&&replacement[0]===rule){
  adapted=product&&adapter==='wuxi'
   ? factory.productMotion
   : replacement[1]
  if(product&&(adapter==='wenxi'||adapter==='wuxi'))adapted+=factory.productExclusions
 }
 return {source,focus:source?overrides[source]['@focus']:'',adapter,outfit,outfitV11,product,jewelry,nailLash,rule:adapted}
}

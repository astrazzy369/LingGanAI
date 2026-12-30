export const modelScopes={
 text:'文案生成',topics:'热门标题',images:'图片生成与编辑',vision:'识图分析',video:'Live 图创作'
} as const
export type ModelScope=keyof typeof modelScopes
export type ModelLimits=Partial<Record<ModelScope,string[]>>
export function modelScope(purpose:string,topics=false):ModelScope{
 if(purpose==='text')return topics?'topics':'text'
 if(purpose==='vision'||purpose==='video')return purpose
 return 'images'
}
export function allowedModel(limits:ModelLimits,purpose:string,id:string,topics=false){
 const ids=limits[modelScope(purpose,topics)]
 return ids===undefined||ids.includes(id)
}

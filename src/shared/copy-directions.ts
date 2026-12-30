export const copyDirections = [
  {name:'通用表达',key:'copy-general',help:'适用于大部分商品，保留原有语气与节奏'},
  {name:'情绪导向',key:'copy-emotion',help:'小红书轻情绪种草风'},
  {name:'需求导向',key:'copy-need',help:'围绕商品卖点进行创作'},
  {name:'价格导向',key:'copy-price',help:'以价格为主要卖点进行创作'}
] as const

export const copyDirection = (value:unknown) => copyDirections.find(item=>item.name===value) ?? copyDirections[0]

export function hasCopyBrief(value:unknown){
  const text=String(value??'').trim()
  return !!text&&!/^(?:请|帮我|请帮我)?(?:写|生成|创作)(?:一篇|一段|一个|一条)?(?:小红书)?(?:文案|笔记)[。！!]*$/.test(text)
}

// Legacy drafts can have a reference summary alongside an imported note.
export function usesPastedCopy(data:Record<string,unknown>){
  return data.copySource==='paste'||(!data.copySource&&!data.sourcePostId&&!!String(data.referenceText??'').trim())
}

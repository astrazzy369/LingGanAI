import {multipleCopyPrompt} from '../copywriting/editions'

export function writingInstructions(text:string,writingPolicy:{bodyLimit:number},sharedWriting:boolean,productMode:string,fixedTopics:boolean,copyCount:number){
  const guidelines=[
    text,
    '每篇 body 最多 '+writingPolicy.bodyLimit+' 个可见字符，计入标点与换行。话题另列。',
    sharedWriting?'本轮输入是文字材料。只引用文字中给出的依据。':'',
    productMode==='own-product'?'自有商品金额取自档案中的商品价格栏。缺少报价时省略金额。':'',
    fixedTopics?'应用会填入原文话题。当前每个 tags 字段都给出空数组。':''
  ].filter(Boolean).join('\n')
  return copyCount>1?multipleCopyPrompt(guidelines,copyCount):guidelines
}

export function adaptRetake(messages:{role:string;content:string}[]) {
  const system=messages.find(m=>m.role==='system')
  if (system) system.content+='\n重拍时，逐项遵循用户指定的保留与调整范围。'
}

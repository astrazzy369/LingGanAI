import {copyDirections} from '../../src/shared/copy-directions'
import {AuthError} from '../auth/errors'

const headings=['共用','未关联商品','商品档案','仅有实拍',...copyDirections.map(d=>d.name)]

// The editor stores one version. Only the selected source and direction reach the model.
export function sellingSections(body:string){
 const headers=[...body.matchAll(/^【([^】\r\n]+)】[ \t]*\r?$/gm)]
 const sections=new Map<string,string>()
 for(const [i,h] of headers.entries()){
  const text=body.slice(h.index!+h[0].length,headers[i+1]?.index).trim()
  if(text&&headings.includes(h[1]))sections.set(h[1],text)
 }
 if(headers.length!==headings.length||sections.size!==headings.length||body.slice(0,headers[0].index).trim()){
  throw new AuthError(400,'INVALID_PROMPT','请保留以下独立分段，每段出现一次且正文不能为空：'+headings.join('、'))
 }
 return sections
}

export function sellingRule(body:string,variables:{productMode?:string;productFacts?:string},direction:string){
 const sections=sellingSections(body)
 const source=variables.productMode==='own-product'?(variables.productFacts?.trim()?'商品档案':'仅有实拍'):'未关联商品'
 return [sections.get('共用'),sections.get(source),sections.get(direction)].join('\n')
}

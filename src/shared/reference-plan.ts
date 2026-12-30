export const referenceRoles={composition:'构图灵感',product:'商品外观',model:'模特/穿搭'} as const
export type ReferenceRole=keyof typeof referenceRoles
export interface ReferenceAssignment{role:ReferenceRole;assetId:string;analysisId:string;instructions:string}
export function parseReferencePlan(value:unknown):ReferenceAssignment[]{
 const fail=()=>new Error('参考分工最多3项，每个角色与图片只用一次；请选择图片及成功分析，补充要求最多500字符')
 if(!Array.isArray(value)||value.length>3)throw fail()
 const parsed=value.map(item=>{
  if(!item||typeof item!=='object'||Array.isArray(item)||Object.keys(item).some(k=>!['role','assetId','analysisId','instructions'].includes(k))||!Object.hasOwn(referenceRoles,item.role))throw fail()
  if(!['assetId','analysisId'].every(k=>typeof item[k]==='string'&&/^[A-Za-z0-9_-]{1,100}$/.test(item[k])))throw fail()
  const instructions=item.instructions??'';if(typeof instructions!=='string'||Array.from(instructions).length>500)throw fail()
  return {role:item.role as ReferenceRole,assetId:item.assetId as string,analysisId:item.analysisId as string,instructions:instructions.trim()}
 })
 if(new Set(parsed.map(r=>r.role)).size!==parsed.length||new Set(parsed.map(r=>r.assetId)).size!==parsed.length)throw fail()
 return parsed
}

import {vendorNames,type Vendor} from './model-billing'

export function providerLabel(id?:string|null){
 return id==='openai'?'个人 API':id&&Object.hasOwn(vendorNames,id)?vendorNames[id as Vendor]:id?'已停用渠道':id
}
export function catalogLabel(name:string){return name}
export function credentialLabel(_provider:string|undefined,name:string){return name}
export function credentialTitle(provider:string|undefined,name:string){
 const label=providerLabel(provider)
 return label&&name!==label?label+' · '+name:name
}

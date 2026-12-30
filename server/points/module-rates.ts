import {AuthError} from '../auth/errors'
import {moduleNames,type ModuleRates,type ModelRates} from '../../shared/billing-modules'
import {modelId} from '../providers/openai'
import type {Vendor} from '../../shared/model-billing'

// t is always the tariff version pinned by the call (or the version being quoted).
export const moduleSql="(SELECT config_json FROM model_module_tariffs WHERE version<=t.version ORDER BY version DESC LIMIT 1)"
// Quote the exact model key, including dots, slashes and version suffixes.
const modelPath="'$.modelRates.'||p.provider||'.'||json_quote(p.model_id)"
export const multipleSql=`COALESCE((SELECT COALESCE(
 json_extract(config_json,${modelPath}||'.'||p.billing_module),
 json_extract(config_json,${modelPath}||'.default'),
 json_extract(config_json,'$.'||p.billing_module||'.'||p.provider),
 json_extract(config_json,'$.providerRates.'||p.provider))
 FROM model_module_tariffs WHERE version<=t.version ORDER BY version DESC LIMIT 1),
 t.openai)`

export function parseModules(value:unknown):ModuleRates{
 const check=(x:unknown)=>!!x&&typeof x==='object'&&!Array.isArray(x)
 const invalid=():never=>{throw new AuthError(400,'TARIFF_INVALID','功能倍率须为 0.0001 至 100，最多四位小数，留空继承默认倍率')}
 if(!check(value))return invalid()
 for(const [key,entry] of Object.entries(value as object)){
  if(!Object.hasOwn(moduleNames,key)||!check(entry)||!Object.keys(entry).length)return invalid()
  for(const [v,n] of Object.entries(entry)){
   if(v!=='openai'||typeof n!=='number'||!Number.isSafeInteger(n)||n<1||n>1000000)return invalid()
  }
 }
 return value as ModuleRates
}
export function parseModelRates(value:unknown):ModelRates{
 const record=(x:unknown):x is Record<string,unknown>=>!!x&&typeof x==='object'&&!Array.isArray(x)
 const invalid=():never=>{throw new AuthError(400,'TARIFF_INVALID','请检查服务商、模型和功能。模型倍率须为 0.0001 至 100，最多四位小数')}
 if(!record(value))return invalid()
 for(const [vendor,models] of Object.entries(value)){
  if(vendor!=='openai'||!record(models))return invalid()
  for(const [id,rates] of Object.entries(models)){
   modelId(id)
   if(!record(rates)||!Object.keys(rates).length)return invalid()
   for(const [key,n] of Object.entries(rates)){
    if((key!=='default'&&!Object.hasOwn(moduleNames,key))||typeof n!=='number'||!Number.isSafeInteger(n)||n<1||n>1000000)return invalid()
   }
  }
 }
 return value as ModelRates
}
export function unpackModules<T extends {moduleJson:string|null}>({moduleJson,...row}:T){
 const {modelRates={},providerRates={},...modules}=JSON.parse(moduleJson??'{}')
 return {...row,...parseProviderRates(providerRates),modules:parseModules(modules),modelRates:parseModelRates(modelRates)}
}
export function lockedRate<T extends {provider:Vendor;lockedMultiple:number}>(row:T){
 return {...row,[row.provider]:row.lockedMultiple}
}

export const extraVendors=['openai'] as const
export function parseProviderRates(input:Record<string,unknown>){
 const rates:Partial<Record<typeof extraVendors[number],number>>={}
 for(const vendor of extraVendors){
  const n=input[vendor]
  if(n===undefined)continue
  if(typeof n!=='number'||!Number.isSafeInteger(n)||n<1||n>1000000)throw new AuthError(400,'TARIFF_INVALID','服务商倍率须为 0.0001 至 100，最多四位小数')
  rates[vendor]=n
 }
 return rates
}

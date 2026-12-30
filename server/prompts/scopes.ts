import {adapterNames} from '../../src/shared/prompt-adapters'
import {AuthError} from '../auth/errors'
import {general,scopeId,scopeKeys,scopeModules,splitBody,type Overrides} from '../../src/shared/prompt-scopes'
import {definition} from './engine'
const bad=()=>new AuthError(400,'INVALID_PROMPT','请检查功能、商品类目及提示词分段')
export function scopeModulesCheck(feature:string,area:string,subject:string){
 if(!scopeModules(feature).includes(area)||!scopeKeys.includes(subject))throw bad()
}
export function normalizeOverrides(feature:string,body:string,input:unknown){
 const out:Overrides={}
 if(!input||typeof input!=='object'||Array.isArray(input))throw bad()
 const valid=new Set(scopeModules(feature).flatMap(m=>scopeKeys.map(k=>scopeId(m,k))))
 const base=splitBody(body)
 for(const [key,sections] of Object.entries(input)){
  if(definition(feature).output==='fragment'||key!=='@models'&&!valid.has(key)||!sections||typeof sections!=='object'||Array.isArray(sections))throw bad()
  for(const [name,value] of Object.entries(sections)){
   if(key==='@models'||name==='@focus'){
    if(key==='@models'&&!Object.hasOwn(adapterNames,name)||typeof value!=='string'||value.length>360||/[\r\n]|\$\{|\{\{include:|【[A-Za-z]/.test(value))throw bad()
    if(value.trim()||key==='@models')(out[key]??={})[name]=value.trim()
    continue
   }
   if(name==='@variation'){
    if(feature!=='image-batch-plan'||!['服装穿搭','full:服装穿搭'].includes(key)||value!=='pose-series')throw bad()
    const profile=out[key]??={}
    profile[name]=value
    continue
   }
   if(name==='@motion'){
    const allowed=key==='服装穿搭'?['outfit','outfit-v1.1']:key==='饰品'?['jewelry-v1']:key==='美甲美睫'?['product-v1','nail-lash-v1']:['product-v1']
    if(!feature.startsWith('live')||key.includes(' / ')||typeof value!=='string'||!allowed.includes(value))throw bad()
    const profile=out[key]??={}
    profile[name]=value
    continue
   }
   if(name==='@wenxi'){
    if(feature!=='live-h3'||key===general||typeof value!=='string'||value.length>20000||/^【[A-Za-z]/m.test(value.trim()))throw bad()
    if(value.trim())(out[key]??={})[name]=value.trim()
    continue
   }
   if(key===general||!Object.hasOwn(base,name)||typeof value!=='string'||/^【[A-Za-z][A-Za-z0-9_]*】\s*$/m.test(value.trim()))throw bad()
   if(value.trim())(out[key]??={})[name]=value.trim()
  }
 }
 if(new TextEncoder().encode(JSON.stringify(out)).length>512*1024)throw new AuthError(400,'INVALID_PROMPT','本功能的类目提示词合计超过 512 KiB，请精简后重试')
 return out
}

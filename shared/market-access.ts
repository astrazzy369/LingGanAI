import {membershipLabels,membershipTiers,hasMembership,type MembershipTier} from './membership'
import {moduleAllowed,defaultPolicy,type ModulePolicy,type AccessLevel,type MemberModule} from './module-access'
export type ItemRule={browse?:AccessLevel;unlock?:AccessLevel;use?:AccessLevel;free?:AccessLevel;price?:number}
export type MarketRules={models:Record<string,AccessLevel>;gallery:Record<string,ItemRule>;skills:Record<string,ItemRule>}
export const emptyMarket=():MarketRules=>({models:{},gallery:{},skills:{}})
export const levels:AccessLevel[]=[...membershipTiers,'closed']
export const levelLabel=(t:AccessLevel)=>t==='closed'?'暂停开放':membershipLabels[t]+'起'
export const allows=(tier:MembershipTier,required:AccessLevel='basic')=>required!=='closed'&&hasMembership(tier,required)
export function validMarket(r:any):r is MarketRules{
 const dict=(o:any)=>o&&typeof o==='object'&&!Array.isArray(o)
 return !!dict(r)&&Object.keys(r).length===3&&!!dict(r.models)&&Object.entries(r.models).every(([id,t])=>/^[a-z0-9_-]+\|[^\x00-\x1f]{1,220}$/.test(id)&&levels.includes(t as AccessLevel))&&
 ['skills','gallery'].every(k=>dict(r[k])&&Object.entries(r[k]).every(([id,v])=>
  (k==='gallery'?/^[a-f0-9]{32}$/:/^(?:example-\d+|[a-f0-9-]{32,36})$/).test(id)&&dict(v)&&Object.entries(v as object).every(([field,value])=>
   field==='price'?k==='skills'&&Number.isSafeInteger(value)&&value>=0&&value<=1000000:['browse','unlock','use','free'].includes(field)&&levels.includes(value))))
}
export type Viewer={role:string;membershipTier?:MembershipTier}
export function itemAccess(kind:'gallery'|'skills',user:Viewer,modules:MemberModule[],rule:ItemRule={},price=0,policy:ModulePolicy=defaultPolicy){
 const tier=user.membershipTier??'basic',admin=user.role==='admin'
 const browse=admin||modules.includes(`${kind}Browse`)&&allows(tier,rule.browse)
 const use=admin||browse&&modules.includes('canvas')&&modules.includes(`${kind}Use`)&&allows(tier,rule.use)
 const unlock=admin||use&&modules.includes(`${kind}Unlock`)&&allows(tier,rule.unlock)
 const reason=(action:'Unlock'|'Use')=>{
  const min=membershipTiers.find(t=>moduleAllowed(t,policy,`${kind}${action}`)&&allows(t,rule.browse)&&allows(t,rule.use)&&(action==='Use'||allows(t,rule.unlock)))
  return !min?'暂停开放':hasMembership(tier,min)?'当前账号权限不足':levelLabel(min)
 }
 return {browse,use,unlock,price:rule.free&&allows(tier,rule.free)?0:price,
  useReason:use?'':reason('Use'),unlockReason:unlock?'':reason('Unlock')}
}

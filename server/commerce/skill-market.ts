import type {Env} from '../../src/worker/env'
import {itemAccess,type Viewer} from '../../shared/market-access'
import type {MemberModule} from '../../shared/module-access'
import {membershipLabels} from '../../shared/membership'
import {AuthError} from '../auth/errors'
import {samples} from './samples.mjs'
import {market} from './market'
import {unlock} from './gallery'
import type {workspace} from './runtime/index.mjs'

type Entry={id:string;kind:string;title:string;category:string;nodes:unknown[];mine?:boolean;builtin?:boolean}
type Hub={items:Entry[];likes:string[];level:string}
const denied=(message='当前账号无法使用该技能')=>new AuthError(403,'SKILL_ACCESS',message)
export async function skillMarket(req:Request,env:Env,service:ReturnType<typeof workspace>,user:Viewer&{id:string},modules:MemberModule[],body?:Record<string,unknown>){
 const path='api/hub',canvas=modules.includes('canvas')
 if(!canvas&&!modules.includes('skillsBrowse'))throw denied('技能市场暂未开放')
 const [rules,grants]=await Promise.all([market(env),env.DB.prepare('SELECT skill FROM skill_access WHERE owner=?').bind(user.id).all<{skill:string}>()])
 const owned=new Set(grants.results.map(r=>r.skill))
 function describe(s:Entry){
  // Built-in flows embed one of the six market skills. Protect the same text in both places.
  const linked=s.builtin&&s.kind==='flow'?samples.find(k=>k.kind==='skill'&&s.nodes.some(n=>(n as {label?:string}).label===k.title)):undefined
  if(s.kind!=='skill'&&!linked)return canvas?{...s,lockedReason:'',needsUnlock:false,price:0,unlockId:s.id}:null
  if(s.mine&&!canvas)return null
  const id=linked?.id??s.id,rule=s.mine?undefined:rules.value.skills[id]
  const a=itemAccess('skills',user,modules,rule,0,rules.policy)
  if(!a.browse||linked&&!canvas)return null
  const needsUnlock=!s.mine&&user.role!=='admin'&&!owned.has(id)
  const lockedReason=needsUnlock?a.unlockReason:a.useReason
  return {...s,nodes:needsUnlock||lockedReason?[]:s.nodes,needsUnlock,lockedReason,unlockId:id,price:a.price,revision:rules.version}
 }
 function list(data:Hub){
  return {...data,memberName:membershipLabels[user.membershipTier??'basic'],items:[...data.items,...samples].map(describe).filter(Boolean)}
 }
 const read=async()=>await service.get(path,req) as Hub
 if(!body)return list(await read())
 const {id,action}=body
 if(!canvas)throw denied('当前账号仅可浏览技能市场')
 if(action==='save'&&body.kind==='skill'&&!modules.includes('skillsUse'))throw denied()
 if(action==='unlock'||action==='use'||action==='like'){
  const data=await read()
  const s:Entry|undefined=[...data.items,...samples].find(r=>r.id===id)
  const view=s&&describe(s)
  if(!s||!view)throw denied('条目不可见或已撤回')
  if(action==='unlock'){
   if(s.kind!=='skill'||s.mine||view.lockedReason)throw denied(view.lockedReason||undefined)
   if(!view.needsUnlock)return {charged:0}
   if(body.price!==view.price||body.revision!==rules.version)throw new AuthError(409,'SKILL_CHANGED','技能版本或权限已变动，请刷新后确认')
   return unlock(env,user.id,s.id,rules.version,{version:rules.version,modulesVersion:rules.modulesVersion,skill:{builtin:!!s.builtin}})
  }
  if(action==='use'){
   if(view.lockedReason||view.needsUnlock)throw denied(view.lockedReason||'请先解锁技能')
   return s.builtin?{nodes:s.nodes}:service.post(path,body)
  }
 }
 return list(await service.post(path,body) as Hub)
}

import type {Env} from '../../src/worker/env'
import {parseWashSettings,defaultWashSettings,washModels,beijingWashTime,type WashChoice,type WashSettings} from '../../src/shared/photo-wash'
import {AuthError} from '../auth/errors'
import {validSessionSql} from '../auth/repository'
import {WashService} from './service'
import {publishAndCharge,washPrice} from './points'
import {processWash} from './client'

export async function readAutoWash(env:Env,user:string,value:unknown):Promise<WashChoice|undefined>{
 if(value===undefined)return
 await (await import('../auth/http')).requireUserModule(env,user,'autoWash')
 const v=value as WashChoice
 const invalid=()=>new AuthError(400,'INVALID_WASH','请核对自动洗图的机型、地点及来源信息选项')
 if(!v||!washModels.includes(v.model)||!Number.isSafeInteger(v.expectedPoints)||v.expectedPoints<0||
    Object.keys(v).some(k=>!['model','expectedPoints','location','clearCredentials'].includes(k)))throw invalid()
 let settings:WashSettings
 try{settings=parseWashSettings(defaults(v))}catch{throw invalid()}
 return {model:v.model,expectedPoints:await washPrice(env,user,v.expectedPoints),
  ...(settings.location?{location:settings.location}:{}),...(settings.clearCredentials?{clearCredentials:true}:{})}
}
function defaults(choice:WashChoice):WashSettings{
 return {...defaultWashSettings,model:choice.model,gpsMode:'clear',simulateDetails:true,webp:'convert',
  location:choice.location??null,clearCredentials:choice.clearCredentials??false}
}
const active="EXISTS(SELECT 1 FROM studio_jobs WHERE id=? AND user_id=? AND state='running' AND stop_requested=0)"
// This is a post-process on the existing queue ticket. A media failure must
// never cause a second model submission or invalidate a successful generation.
async function run(env:Env,user:string,fn:(ctx:NonNullable<Env['autoWash']>)=>Promise<boolean>){
 const ctx=env.autoWash
 if(!ctx||ctx.user!==user)return
 try{
  if(!await env.DB.prepare('SELECT 1 WHERE '+active).bind(ctx.job,user).first())return
  if(await fn(ctx)){ctx.success++;return}
 }catch{/* Original is still available. Report failure on the queue ticket. */}
 ctx.failed++
}
export function washGenerated(env:Env,user:string,id:string){
 return run(env,user,async({choice,session})=>{
  const service=new WashService(env,user,session)
  const batch=await service.create({assetIds:[id],settings:defaults(choice),idempotencyKey:'generation_'+id},true)
  const done=batch.items[0]?.status==='pending'?await service.next(batch.id,batch.version,choice.expectedPoints):batch
  return done.items[0]?.status==='success'
 })
}

// Canvas has a separate file namespace. Only publish a copy if the original
// belongs to this user and the same transaction can charge the wash unit.
export function washCanvas(env:Env,user:string,file:string,copy:string,key:string,bytes:Uint8Array){
 return run(env,user,async({choice,session,job})=>{
  const published=()=>env.DB.prepare('SELECT 1 FROM commerce_assets WHERE owner=? AND file=?').bind(user,copy).first()
  if(await published())return true
  const unit=await washPrice(env,user,choice.expectedPoints)
  const result=await processWash(env,bytes,defaults(choice),beijingWashTime(Date.now()))
  if(result.status!=='success'||!copy.endsWith('.'+result.ext))return false
  const saved=await env.MEDIA.put(key,result.bytes,{onlyIf:{etagDoesNotMatch:'*'},httpMetadata:{contentType:result.mime}})
  if(!saved)return !!await published()
  try{
   const receipt=await publishAndCharge(env,user,'canvas-'+copy,unit,(guard,args)=>env.DB.prepare(
    `INSERT OR IGNORE INTO commerce_assets(file,owner) SELECT ?,? WHERE EXISTS(SELECT 1 FROM commerce_assets WHERE file=? AND owner=?)
      AND ${validSessionSql()} AND ${active}`+guard
   ).bind(copy,user,file,user,session,user,Date.now(),job,user,...args))
   return receipt.meta.changes===1
  }finally{
   if(!await published())await env.MEDIA.delete(key)
  }
 })
}

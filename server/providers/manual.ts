import type {ModelOptions} from '../../shared/custom-api'
import {groupForPurpose,modelGroups,type Classification} from '../../shared/model-groups'
import {AuthError} from '../auth/errors'
import {validSessionSql} from '../auth/repository'
import {modelId} from './openai'
import {validPath} from './endpoint'
import type {ProviderRepository} from './repository'

const bad=(s='请检查模型能力或接口参数')=>new AuthError(400,'INVALID_MODEL_OPTIONS',s)
const conflict=()=>new AuthError(409,'VERSION_CONFLICT','接口或模型已变化，请刷新后重试')
export function overrideFor(caps:any):Classification|undefined{
 const o:ModelOptions|undefined=caps.options
 return o?{group:groupForPurpose(o.purposes[0]),purposes:o.purposes,source:'admin'}:undefined
}
function optionsFor(input:unknown):ModelOptions{
 if(!input||typeof input!=='object'||Array.isArray(input))throw bad()
 const x=input as ModelOptions
 const allowed=['protocol','purposes','maxImages','ratios','qualities','seconds','promptStyle','submitPath','statusPath','downloadPath','idField','statusField','resultField','successValues','failureValues','fields','pollSeconds','timeoutSeconds','imageEncoding','stream','firstLast','videoReference','audioReference','textToVideo']
 if(Object.keys(x).some(k=>!allowed.includes(k)))throw bad('包含未支持的模型参数')
 const group=x.protocol==='chat'?'text':['images','chat-image','async-image'].includes(x.protocol)?'images':['video-json','video-openai'].includes(x.protocol)?'video':null
 if(!group||!Array.isArray(x.purposes)||!x.purposes.length||x.purposes.some(p=>!(modelGroups[group].purposes as readonly string[]).includes(p)))throw bad('模型协议与用途不匹配')
 if(!Number.isInteger(x.maxImages)||x.maxImages<0||x.maxImages>100)throw bad('参考图数量无效')
 if(x.maxImages===0&&x.purposes.some(p=>['vision','image_edit'].includes(p)))throw bad('该用途至少需要一张参考图')
 for(const k of ['stream','firstLast','videoReference','audioReference','textToVideo'] as const)if(x[k]!==undefined&&typeof x[k]!=='boolean')throw bad()
 for(const k of ['ratios','qualities','successValues','failureValues'] as const){
  const v=x[k]??[]
  if(!Array.isArray(v)||v.length>100||v.some(s=>typeof s!=='string'||!s||s.length>64||/[\x00-\x1f]/.test(s)))throw bad()
 }
 if(!Array.isArray(x.seconds)||x.seconds.length>180||x.seconds.some(n=>!Number.isSafeInteger(n)||n<1||n>600))throw bad('请检查时长')
 if(group==='video'&&(!x.seconds.length||!x.qualities?.length||(!x.textToVideo&&!x.maxImages&&!x.videoReference)))throw bad('请指定视频输入方式、时长和清晰度')
 if(x.protocol==='video-openai'&&(x.maxImages>1||x.firstLast||x.videoReference||x.audioReference))throw bad('此视频协议仅支持单张参考图')
 if(x.promptStyle&&!['auto','zh','en','h3'].includes(x.promptStyle)||x.imageEncoding&&!['data-url','base64','multipart'].includes(x.imageEncoding))throw bad()
 if(x.submitPath!==undefined&&!validPath(x.submitPath))throw bad('提交路径必须以 / 开头，不含主机名、参数或密钥')
 for(const v of [x.statusPath,x.downloadPath])if(v!==undefined&&(!validPath(v,true)||!v.includes('{id}')))throw bad('查询和下载路径应以 / 开头并包含 {id}')
 const safe=(v:unknown)=>typeof v==='string'&&/^[a-zA-Z0-9_][\w.-]{0,99}$/.test(v)&&!v.split('.').some(p=>['__proto__','prototype','constructor',''].includes(p))
 for(const v of [x.idField,x.statusField,x.resultField])if(v!==undefined&&!safe(v))throw bad()
 if(x.fields!==undefined&&(!x.fields||Array.isArray(x.fields)||typeof x.fields!=='object'||Object.entries(x.fields).some(([k,v])=>!safe(k)||!safe(v))))throw bad()
 if(x.timeoutSeconds!==undefined&&(!Number.isInteger(x.timeoutSeconds)||x.timeoutSeconds<1||x.timeoutSeconds>7200))throw bad('超时范围为 1–7200 秒')
 if(x.pollSeconds!==undefined&&(!Number.isInteger(x.pollSeconds)||x.pollSeconds<1||x.pollSeconds>300))throw bad('查询间隔范围为 1–300 秒')
 return {...x,purposes:[...new Set(x.purposes)],ratios:x.ratios??[],qualities:x.qualities??[]}
}

// A manual model is scoped to one immutable credential revision. A discovery
// refresh cannot replace it. Claim every affected purpose in the same D1 batch.
export async function saveManual(repo:ProviderRepository,b:Record<string,unknown>,remove=false){
 const {env,userId:user,sessionId}=repo
 if(!sessionId||typeof b.credentialId!=='string'||!b.credentialId||!Number.isSafeInteger(b.credentialVersion))throw conflict()
 const version=Number(b.credentialVersion),row=await repo.credential(version)
 if(row.id!==b.credentialId)throw conflict()
 const id=modelId(b.modelId),previous=b.previousId?modelId(b.previousId):id
 const name=typeof b.name==='string'&&b.name.trim()?b.name.trim():id
 if(name.length>200||/[\x00-\x1f]/.test(name))throw bad('请检查模型备注')
 if(b.enabled!==undefined&&typeof b.enabled!=='boolean'||b.makeDefault!==undefined&&typeof b.makeDefault!=='boolean')throw bad()
 const options=remove?undefined:optionsFor(b.options)
 await repo.assertNoSecret([id,name,options])
 const enabled=b.enabled!==false,active=enabled&&options?options.purposes:[]
 const now=Date.now(),token=crypto.randomUUID(),db=env.DB
 const existing=await db.prepare("SELECT model_id,source,capabilities_json FROM provider_models WHERE user_id=? AND credential_version=? AND model_id IN (?,?) AND available=1").bind(user,version,previous,id).all<{model_id:string;source:string;capabilities_json:string}>()
 const old=existing.results.find(x=>x.model_id===previous)
 if((remove||b.previousId)&&!old)throw conflict()
 if(id!==previous&&existing.results.some(x=>x.model_id===id))throw bad('同一接口中已有该模型名称')
 const prior=await db.prepare('SELECT purpose,priority FROM provider_model_mappings WHERE user_id=? AND credential_version=? AND model_id=?').bind(user,version,previous).all<{purpose:string;priority:number}>()
 const touched=[...new Set([...prior.results.map(p=>p.purpose),...active])]
 // Optimistic claim also protects a model without any enabled bindings.
 const result=await db.batch([
  db.prepare(`UPDATE provider_credentials SET last_mutation_id=? WHERE user_id=? AND version=? AND status!='deleted' AND ${validSessionSql()}
    AND COALESCE((SELECT capabilities_json FROM provider_models WHERE user_id=? AND credential_version=? AND model_id=? AND available=1),'')=?
    AND NOT EXISTS (SELECT 1 FROM json_each(?) a WHERE (SELECT count(*) FROM provider_model_mappings WHERE user_id=? AND purpose=a.value AND NOT (credential_version=? AND model_id=?))>=100)`)
   .bind(token,user,version,sessionId,user,now,user,version,previous,old?.capabilities_json??'',JSON.stringify(active),user,version,previous),
  ...(() => {
   const guard='EXISTS (SELECT 1 FROM provider_credentials WHERE user_id=? AND version=? AND last_mutation_id=?)'
   const args=[user,version,token]
   const stmts=[
    db.prepare(`INSERT INTO provider_mapping_revisions(user_id,purpose,version,mutation_id)
      SELECT ?,value,1,? FROM json_each(?) WHERE ${guard} ON CONFLICT(user_id,purpose) DO UPDATE SET version=version+1,mutation_id=excluded.mutation_id`).bind(user,token,JSON.stringify(touched),...args),
    db.prepare(`DELETE FROM provider_model_mappings WHERE user_id=? AND credential_version=? AND model_id=? AND ${guard}`).bind(user,version,previous,...args)
   ]
   if(remove||previous!==id)stmts.push(db.prepare(`UPDATE provider_models SET available=0 WHERE user_id=? AND credential_version=? AND model_id=? AND ${guard}`).bind(user,version,previous,...args))
   if(options){
    stmts.push(db.prepare(`INSERT INTO provider_models(id,user_id,model_id,display_name,credential_version,source,capabilities_json,created_at,updated_at)
     SELECT ?,?,?,?,?,'manual',?,?,? WHERE ${guard}
     ON CONFLICT(user_id,credential_version,model_id) DO UPDATE SET display_name=excluded.display_name,source='manual',available=1,capabilities_json=excluded.capabilities_json,updated_at=excluded.updated_at`)
      .bind(crypto.randomUUID(),user,id,name,version,JSON.stringify({options,enabled}),now,now,...args))
    for(const purpose of active){
     const pos=prior.results.find(p=>p.purpose===purpose)?.priority
     const order=b.makeDefault?'MIN(priority)-1':'MAX(priority)+1'
     stmts.push(db.prepare(`INSERT INTO provider_model_mappings(user_id,purpose,version,model_id,credential_version,direct_use,priority,created_at,updated_at)
      SELECT user_id,purpose,version,?,?,1,COALESCE(?,(SELECT ${order} FROM provider_model_mappings WHERE user_id=? AND purpose=?),0),?,?
      FROM provider_mapping_revisions WHERE user_id=? AND purpose=? AND mutation_id=?`)
      .bind(id,version,b.makeDefault?null:pos??null,user,purpose,now,now,user,purpose,token))
    }
   }
   return stmts
  })()
 ])
 if(!result[0].meta.changes)throw conflict()
 return repo.status()
}

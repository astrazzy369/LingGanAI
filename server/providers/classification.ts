import {transportSettings} from './text-transport'
import {catalogLabel} from '../../shared/provider-display'
import type {Env} from '../../src/worker/env'
import {classify,modelGroups,groupKeys,type DirectoryItem,type Rule,type ModelGroup,type Override} from '../../shared/model-groups'
import {AuthError} from '../auth/errors'
import {validSessionSql} from '../auth/repository'
import {createAuth,requireSession,assertCurrentSession,validateOrigin} from '../auth/http'
import {keys,version} from '../business/schema'
import {readJson} from '../http/body'
import {json} from '../http/response'
import {modelId} from './openai'
import {containsAnySecret,loadProviderSecrets} from './secrets'

type Entry=Pick<DirectoryItem,'id'|'name'|'discoveredAt'|'state'>&{manual:string|null;videoHint:number}&Record<string,unknown>
const purposes=groupKeys.flatMap(g=>modelGroups[g].purposes)
export function toItem(entry:Entry,rules:Rule[]):DirectoryItem{
 const {id,name,state,discoveredAt}=entry
 const verified=purposes.filter(key=>entry[key]===1)
 return {id,name:catalogLabel(name),state,discoveredAt,verified,classification:classify(id,name,entry.manual?JSON.parse(entry.manual):null,verified,rules,!!entry.videoHint)}
}
// Include classification in the existing model snapshot on generation paths.
// The guard is static SQL supplied by the repository, never a user string.
export function classificationSnapshot(guard:string){
 return `(SELECT value_json FROM system_settings WHERE key='model_classification') AS classificationRules,
 (SELECT json_group_array(json_object('id',d.id,'name',d.name,'manual',d.manual,'videoHint',d.videoHint,
 'text',d.text,'vision',d.vision,'image_generation',d.image_generation,'image_edit',d.image_edit,'video',d.video))
 FROM provider_model_directory d WHERE ${guard}) AS classificationRows`
}
export interface ClassificationSnapshot {classificationRules:string;classificationRows:string}
export function readSnapshot(snapshot:ClassificationSnapshot){
 const rules=JSON.parse(snapshot.classificationRules) as Rule[]
 return new Map((JSON.parse(snapshot.classificationRows) as Entry[]).map(m=>[m.id,toItem(m,rules).classification]))
}
export const configSql="SELECT value_json,version FROM system_settings WHERE key='model_classification'"
export async function directory(env:Env,ids?:string[]){
 const query=env.DB.prepare(`SELECT * FROM provider_model_directory d
  WHERE (EXISTS(SELECT 1 FROM provider_models m WHERE m.provider='openai' AND m.model_id=d.id)
    OR EXISTS(SELECT 1 FROM provider_model_catalog c WHERE c.model_id=d.id))`+
  (ids?' AND d.id IN (SELECT value FROM json_each(?))':' ORDER BY discoveredAt DESC,id'))
 const [config,entries]=await env.DB.batch([env.DB.prepare(configSql),ids?query.bind(JSON.stringify([...new Set(ids)])):query])
 const row=config.results[0] as {value_json:string;version:number}|undefined
 if(!row)throw new AuthError(503,'MODEL_DIRECTORY_MISSING','请先完成模型分类库迁移')
 const rules=JSON.parse(String(row.value_json)) as Rule[]
 const items=entries.results.map(r=>toItem(r as Entry,rules))
 return {version:Number(row.version),rules,items}
}
function invalid():never{throw new AuthError(400,'INVALID_CLASSIFICATION','请检查模型分类、能力或匹配规则')}
function group(value:unknown){
 if(typeof value!=='string'||!Object.hasOwn(modelGroups,value))invalid()
 return value as ModelGroup
}
function words(value:unknown){
 if(!Array.isArray(value)||value.length>30)invalid()
 return [...new Set(value.map(w=>{
  if(typeof w!=='string'||!w.trim()||w.length>80||/[\u0000-\u001f]/.test(w))invalid()
  return w.trim()
 }))]
}
function normalizeRule(value:unknown):Rule{
 if(!value||typeof value!=='object'||Array.isArray(value))invalid()
 const row=value as Record<string,unknown>
 keys(row,['group','priority','include','exclude','enabled'])
 const {priority,enabled}=row,include=words(row.include)
 if(!include.length||typeof priority!=='number'||!Number.isInteger(priority)||priority<0||priority>999||typeof enabled!=='boolean')invalid()
 return {group:group(row.group),priority,enabled,include,exclude:words(row.exclude)}
}
function override(value:unknown):Override|null{
 if(value===null)return null
 if(!value||typeof value!=='object'||Array.isArray(value))invalid()
 const row=value as Record<string,unknown>
 keys(row,['group','purposes'])
 const g=group(row.group),allowed:readonly string[]=modelGroups[g].purposes
 if(!Array.isArray(row.purposes)||!row.purposes.length||!row.purposes.every(p=>allowed.includes(p)))invalid()
 return {group:g,purposes:[...new Set<string>(row.purposes)]}
}
export async function handleClassification(request:Request,env:Env,requestId:string){
 const auth=createAuth(request,env),session=await requireSession(request,auth,true)
 if(request.method==='PUT'){
  validateOrigin(request,env)
  const input=await readJson(request)
  const expected=version(input.expectedVersion),now=Date.now()
  let id:string|null=null,manual:Override|null=null,rules:Rule[]|null=null
  let transport=null
  if(input.transport!==undefined){
   keys(input,['expectedVersion','modelId','transport'])
   const mode=input.transport
   if(mode!=='sse'&&mode!=='json'&&mode!=='inherit')return invalid()
   transport=await transportSettings(env)
   if(input.modelId===null){
    if(mode==='inherit')return invalid()
    transport.default=mode
   }else{
    id=modelId(input.modelId)
    const model=(await directory(env,[id])).items.find(x=>x.id===id)
    if(model?.classification.group!=='text')return invalid()
    if(mode==='inherit')delete transport.models[id]
    else transport.models={...transport.models,[id]:mode}
   }
  }else if(input.rules!==undefined){
   keys(input,['expectedVersion','rules'])
   if(!Array.isArray(input.rules)||input.rules.length>100)invalid()
   rules=input.rules.map(normalizeRule).sort((a,b)=>b.priority-a.priority)
   if(containsAnySecret(rules,await loadProviderSecrets(env,session.user.id)))invalid()
  }else{
   keys(input,['expectedVersion','modelId','override'])
   id=modelId(input.modelId)
   manual=override(input.override)
  }
  const changed=env.DB.prepare(`UPDATE system_settings SET version=version+1,updated_at=?,value_json=COALESCE(?,value_json)
   WHERE key='model_classification' AND version=? AND (? IS NULL OR EXISTS(SELECT 1 FROM provider_model_registry WHERE model_id=?))
   AND ${validSessionSql(true)}`).bind(now,rules?JSON.stringify(rules):null,expected,id,id,session.sessionId,session.user.id,now)
  const statements=[changed]
  if(transport)statements.push(env.DB.prepare(`INSERT INTO system_settings(key,value_json,created_at,updated_at)
   SELECT 'text_transport',?,?,? WHERE changes()=1
   ON CONFLICT(key) DO UPDATE SET value_json=excluded.value_json,updated_at=excluded.updated_at,version=system_settings.version+1`)
   .bind(JSON.stringify(transport),now,now))
  else if(id)statements.push(env.DB.prepare('UPDATE provider_model_registry SET override_json=? WHERE model_id=? AND changes()=1').bind(manual?JSON.stringify(manual):null,id))
  statements.push(env.DB.prepare(`INSERT INTO admin_audit_logs(id,admin_user_id,action,target_id,metadata_json,created_at,expires_at)
   SELECT ?,?,'settings.update','model_classification',?,?,? WHERE changes()=1`)
   .bind(crypto.randomUUID(),session.user.id,JSON.stringify({version:expected+1,modelId:id,transport:input.transport,override:manual,ruleCount:rules?.length}),now,now+180*86400000))
  const [result]=await env.DB.batch(statements)
  if(!result.meta.changes)throw new AuthError(409,'VERSION_CONFLICT','分类库已变化，请刷新后重新编辑')
 }else if(request.method!=='GET')throw new AuthError(405,'METHOD_NOT_ALLOWED','不支持此操作')
 const data=await directory(env),today=Math.floor((Date.now()+28800000)/86400000)*86400000-28800000
 const stats={today:0,automatic:0,pending:0,offline:0}
 for(const item of data.items){
  if(item.discoveredAt>=today)stats.today++
  if(item.state==='offline')stats.offline++
  if(item.state!=='active')continue
  if(!item.classification.group)stats.pending++
  else if(item.classification.source!=='admin')stats.automatic++
 }
 await assertCurrentSession(auth,session,true)
 return json(requestId,200,new URL(request.url).searchParams.get('summary')==='1'?{stats}:{...data,stats,transport:await transportSettings(env)})
}

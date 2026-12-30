import {configOf,createEndpoint,endpointConfig} from './endpoint'
import {overrideFor} from './manual'
import type {EndpointConfig,ModelOptions} from '../../shared/custom-api'
import {requireModelNetwork} from './budget'
import {credentialLabel} from '../../shared/provider-display'
import {routeOffset} from './platform'
import {effectiveMinimum} from '../../src/shared/live-settings'
import {runtime} from './runtime'
import {classificationSnapshot,readSnapshot,type ClassificationSnapshot,directory} from './classification'
import {supports,type Classification,canBind,modelGroup,modelGroups,type ModelGroup} from '../../shared/model-groups'
import type {ModelLimits} from '../../shared/model-limits'
import type {Env} from '../../src/worker/env'
import {AuthError} from '../auth/errors'
import {validSessionSql} from '../auth/repository'
import {digest} from '../auth/crypto'
import {decryptCredential,encryptCredential,providerKeyring} from './crypto'
import {directoryOnly,listModels} from './channels'
import {vendorBases} from '../../shared/model-billing'
import {modelId} from './openai'
import {containsSecret} from './redaction'
import {loadProviderSecrets,containsAnySecret} from './secrets'
interface OwnedModel{classification?:Classification;id:string;name:string;source:string;capabilities:Record<string,any>;credentialId:string;credentialVersion:number;keyName:string;keyLast4:string|null}
export interface CredentialRow{config?:string;provider:import('../../shared/model-billing').Vendor;id:string;user_id:string;ciphertext:string|null;iv:string|null;key_version:number|null;key_last4:string|null;version:number;status:string;updated_at:number;last_tested_at:number|null;models_updated_at:number|null;last_error_code:string|null;name:string;is_default:number;creation_fingerprint:string|null}
export const modelEligibility="m.source IN ('api','manual') AND COALESCE(json_extract(m.capabilities_json,'$.enabled'),1)=1"
export const capabilities=()=>Object.fromEntries(['text','vision','image_generation','image_edit','video'].map(key=>[key,{status:'unverified',verifiedAt:null}])) as Record<string,{status:string;verifiedAt:number|null}>
const conflict=()=>new AuthError(409,'VERSION_CONFLICT','凭据、模型或设置已被修改，请刷新后重试')
const missing=()=>new AuthError(404,'NOT_FOUND','API Key不存在或不可访问')
export function expectedVersion(value:unknown){if(typeof value!=='number'||!Number.isSafeInteger(value)||value<0)throw new AuthError(400,'INVALID_VERSION','请提供有效版本');return value}
function validateKey(secret:unknown):asserts secret is string{if(typeof secret!=='string'||!/^\S{8,512}$/.test(secret)||/[^\x21-\x7e]/.test(secret))throw new AuthError(400,'INVALID_API_KEY','请输入8–512位无空格的API Key')}
function keyName(value:unknown){if(typeof value!=='string'||!value.trim()||Array.from(value).length>60||/[\x00-\x1f\x7f]/.test(value))throw new AuthError(400,'INVALID_KEY_NAME','Key名称需为1–60个字符');return value.trim()}
const summary=(row:CredentialRow)=>({...configOf(row.config),provider:row.provider,id:row.id,name:row.name,isDefault:row.is_default===1,configured:!!row.ciphertext&&row.status!=='deleted',last4:configOf(row.config).auth==='none'?null:row.key_last4,version:row.version,status:row.status,updatedAt:row.updated_at,lastTestedAt:row.last_tested_at,modelsUpdatedAt:row.models_updated_at,errorCode:row.last_error_code})
export class ProviderRepository{
 constructor(readonly env:Env,readonly userId:string,readonly sessionId?:string,readonly credentialId?:string){}
 private get sessionGuard(){return this.sessionId===undefined?'1':validSessionSql()}
 private sessionArgs(){return this.sessionId===undefined?[]:[this.sessionId,this.userId,Date.now()]}
 async row(){const row=await this.env.DB.prepare("SELECT *,(SELECT config FROM community_endpoints e WHERE e.user_id=provider_credentials.user_id AND e.version=provider_credentials.version) AS config FROM provider_credentials WHERE provider='openai' AND user_id=? AND "+(this.credentialId?'id=?':'is_default=1')).bind(this.userId,...(this.credentialId?[this.credentialId]:[])).first<CredentialRow>();if(this.credentialId&&!row)throw missing();return row}
 async credential(version?:number){
  if(version&&version>routeOffset)throw missing()
  const row=version===undefined?await this.row():await this.env.DB.prepare("SELECT *,(SELECT config FROM community_endpoints e WHERE e.user_id=provider_credentials.user_id AND e.version=provider_credentials.version) AS config FROM provider_credentials WHERE provider='openai' AND user_id=? AND version=?").bind(this.userId,version).first<CredentialRow>()
  if(version!==undefined&&(!row||this.credentialId&&row.id!==this.credentialId))throw new AuthError(409,'CREDENTIAL_CHANGED','Key已更换或删除，请刷新设置')
  if(!row?.ciphertext||row.status==='deleted')throw new AuthError(409,'PROVIDER_KEY_REQUIRED','请在 API 设置中添加个人密钥并绑定可用模型');return row
 }
 async secret(row:CredentialRow){
  if(row.provider!=='openai'||row.user_id!==this.userId||(this.credentialId&&row.id!==this.credentialId)||row.status==='deleted')throw missing()
  if(row.version>routeOffset)throw missing()
  return decryptCredential(this.env,this.userId,row)
 }
 async revision(){return (await this.env.DB.prepare('SELECT COALESCE(MAX(version),0) AS revision FROM provider_credentials WHERE user_id=?').bind(this.userId).first<{revision:number}>())!.revision}
 async assertNoSecret(value:unknown){if(containsAnySecret(value,await loadProviderSecrets(this.env,this.userId)))throw new AuthError(400,'SECRET_IN_INPUT','资料不能包含已保存的API Key')}
 private async guardPublicMetadata(secret:string){
  const [names,models,catalog]=await Promise.all([this.env.DB.prepare('SELECT name FROM provider_credentials WHERE user_id=?').bind(this.userId).all(),this.env.DB.prepare("SELECT m.model_id,m.display_name FROM provider_models m JOIN provider_credentials c ON c.user_id=m.user_id AND c.version=m.credential_version WHERE m.user_id=? AND m.available=1 AND c.ciphertext IS NOT NULL AND c.status!='deleted'").bind(this.userId).all(),this.env.DB.prepare('SELECT model_id,display_name,evidence_note FROM provider_model_catalog WHERE enabled=1').all()])
  if(containsSecret([names.results,models.results,catalog.results],secret))throw new AuthError(400,'SECRET_IN_INPUT','该Key已出现在名称或模型资料中，请先清除敏感资料')
 }
 async status(){const row=await this.row();let ready=true;try{providerKeyring(this.env)}catch{ready=false}const rows=await this.env.DB.prepare("SELECT *,(SELECT config FROM community_endpoints e WHERE e.user_id=provider_credentials.user_id AND e.version=provider_credentials.version) AS config FROM provider_credentials WHERE provider='openai' AND user_id=? AND status!='deleted' ORDER BY is_default DESC,created_at,id").bind(this.userId).all<CredentialRow>();const {mappings,policy,bindingVersions}=await this.modelState(),ids=new Set(mappings.map(m=>m.modelId))
  const {minimums}=await runtime(this.env)
  const liveMinimums=Object.fromEntries(mappings.filter(m=>m.purpose==='video').map(({modelId:id})=>[id,effectiveMinimum(id,minimums)]))
  const modelLimits=Object.fromEntries(Object.entries(policy.limits).map(([scope,models])=>[scope,models.filter(id=>ids.has(id))]))
  // Keep the quote fields to support creation clients that pin a model or a plan.
  const choices=mappings.map(m=>({...m,hold:0,listHold:0,moduleHolds:undefined,videoHolds:undefined,videoListHolds:undefined}))
  return {provider:'openai',baseUrl:configOf(row?.config).baseUrl,encryptionReady:ready,credential:row?summary(row):{provider:'openai',id:null,name:'默认 Key',isDefault:true,configured:false,last4:null,version:0,status:'pending',updatedAt:null,lastTestedAt:null,modelsUpdatedAt:null,errorCode:null},credentials:rows.results.map(summary),mappings:choices,bindingVersions,modelLimits,liveMinimums}}
 async createKey(nameValue:unknown,secret:unknown,request:unknown,provider:CredentialRow['provider']='openai',input:Partial<EndpointConfig>={}){
  if(provider!=='openai')throw new AuthError(400,'INVALID_PROVIDER','未支持的服务商')
  const config=endpointConfig(this.env,input)
  if(config.auth==='none'){if(secret)throw new AuthError(400,'INVALID_API_KEY','无鉴权时请留空密钥');secret=crypto.randomUUID()}
  validateKey(secret);if(/^sk-admin-/i.test(secret))throw new AuthError(400,'INVALID_KEY','账单密钥仅可用于对账');const name=keyName(nameValue);if(containsSecret([name,config],secret))throw new AuthError(400,'SECRET_IN_INPUT','名称不能包含API Key')
  if(typeof request!=='string'||!/^[A-Za-z0-9_-]{16,128}$/.test(request))throw new AuthError(400,'INVALID_IDEMPOTENCY','请提供有效请求编号')
  await this.assertNoSecret([name,config]);await this.guardPublicMetadata(secret)
  const hash=await digest(this.env.SESSION_PEPPER,'provider-key-create',request),fingerprint=await digest(this.env.SESSION_PEPPER,'provider-key-input',JSON.stringify({name,secret:config.auth==='none'?'':secret,provider,config})),old=await this.env.DB.prepare('SELECT * FROM provider_credentials WHERE user_id=? AND creation_request_hash=?').bind(this.userId,hash).first<CredentialRow>()
  if(old){if(old.creation_fingerprint!==fingerprint)throw new AuthError(409,'IDEMPOTENCY_CONFLICT','请求编号已用于另一份Key配置');return new ProviderRepository(this.env,this.userId,this.sessionId,old.id).status()}
  const id=crypto.randomUUID(),encrypted=await encryptCredential(this.env,this.userId,id,secret,provider),now=Date.now()
  // Atomic MAX allocation and retained tombstones prevent a previously issued
  // execution revision from being reused by any other key owned by this user.
  await this.env.DB.batch([this.env.DB.prepare(`INSERT INTO provider_credentials(provider,id,user_id,ciphertext,iv,key_version,key_last4,version,last_mutation_id,created_at,updated_at,name,is_default,creation_request_hash,creation_fingerprint)
   SELECT ?,?,?,?,?,?,?,COALESCE((SELECT MAX(version) FROM provider_credentials WHERE user_id=?),0)+1,?,?,?,?,CASE WHEN EXISTS(SELECT 1 FROM provider_credentials WHERE user_id=? AND is_default=1) THEN 0 ELSE 1 END,?,?
   WHERE ${this.sessionGuard} AND (SELECT COUNT(*) FROM provider_credentials WHERE user_id=? AND status!='deleted')<20 ON CONFLICT(user_id,creation_request_hash) DO NOTHING`).bind(provider,id,this.userId,encrypted.ciphertext,encrypted.iv,encrypted.keyVersion,config.auth==='none'?null:secret.slice(-4),this.userId,crypto.randomUUID(),now,now,name,this.userId,hash,fingerprint,...this.sessionArgs(),this.userId),this.saveEndpoint(id,config)])
  const stored=await this.env.DB.prepare('SELECT * FROM provider_credentials WHERE user_id=? AND creation_request_hash=?').bind(this.userId,hash).first<CredentialRow>()
  if(!stored)throw new AuthError(409,'KEY_LIMIT','最多保存20个有效API Key，或会话已失效')
  if(stored.creation_fingerprint!==fingerprint)throw new AuthError(409,'IDEMPOTENCY_CONFLICT','请求编号已用于另一份Key配置')
  return new ProviderRepository(this.env,this.userId,this.sessionId,stored.id).status()
 }
 private saveEndpoint(id:string,config:EndpointConfig){
  return this.env.DB.prepare('INSERT INTO community_endpoints(user_id,version,config) SELECT user_id,version,? FROM provider_credentials WHERE id=? AND user_id=? AND changes()=1').bind(JSON.stringify(config),id,this.userId)
 }
 async setKey(secret:unknown,expected:number,input?:Partial<EndpointConfig>){
  const old=await this.row(),config=endpointConfig(this.env,{...configOf(old?.config),...input})
  if(config.auth==='none'){if(secret)throw new AuthError(400,'INVALID_API_KEY','无鉴权时请留空密钥');secret=crypto.randomUUID()}
  await this.assertNoSecret(config)
  if(typeof secret==='string'&&secret&&containsSecret(config,secret))throw new AuthError(400,'SECRET_IN_INPUT','地址不能包含密钥')
  validateKey(secret);if(/^sk-admin-/i.test(secret))throw new AuthError(400,'INVALID_KEY','账单密钥仅可用于对账');await this.guardPublicMetadata(secret);const id=old?.id??crypto.randomUUID(),encrypted=await encryptCredential(this.env,this.userId,id,secret,'openai'),now=Date.now(),mutation=crypto.randomUUID()
  const statement=old?this.env.DB.prepare(`UPDATE provider_credentials SET ciphertext=?,iv=?,key_version=?,key_last4=?,version=(SELECT MAX(version)+1 FROM provider_credentials WHERE user_id=?),status='pending',last_mutation_id=?,last_tested_at=NULL,models_updated_at=NULL,last_error_code=NULL,models_refresh_id=NULL,updated_at=? WHERE id=? AND user_id=? AND version=? AND (status!='deleted' OR (SELECT COUNT(*) FROM provider_credentials active_keys WHERE active_keys.user_id=provider_credentials.user_id AND active_keys.status!='deleted')<20) AND ${this.sessionGuard}`).bind(encrypted.ciphertext,encrypted.iv,encrypted.keyVersion,config.auth==='none'?null:secret.slice(-4),this.userId,mutation,now,id,this.userId,expected,...this.sessionArgs()):this.env.DB.prepare(`INSERT INTO provider_credentials(provider,id,user_id,ciphertext,iv,key_version,key_last4,version,last_mutation_id,created_at,updated_at) SELECT 'openai',?,?,?,?,?,?,COALESCE((SELECT MAX(version) FROM provider_credentials WHERE user_id=?),0)+1,?,?,? WHERE ?=0 AND NOT EXISTS(SELECT 1 FROM provider_credentials WHERE user_id=? AND is_default=1) AND ${this.sessionGuard} ON CONFLICT DO NOTHING`).bind(id,this.userId,encrypted.ciphertext,encrypted.iv,encrypted.keyVersion,config.auth==='none'?null:secret.slice(-4),this.userId,mutation,now,now,expected,this.userId,...this.sessionArgs())
  const result=await this.env.DB.batch([statement,this.saveEndpoint(id,config),...['provider_models','provider_model_mappings'].map(table=>this.env.DB.prepare(`DELETE FROM ${table} WHERE user_id=? AND credential_version=? AND EXISTS(SELECT 1 FROM provider_credentials WHERE user_id=? AND id=? AND last_mutation_id=?)`).bind(this.userId,old?.version??0,this.userId,id,mutation))]);if(result[0].meta.changes!==1)throw conflict();return new ProviderRepository(this.env,this.userId,this.sessionId,id).status()
 }
 async removeKey(expected:number){const row=await this.row();if(!row)throw conflict();const mutation=crypto.randomUUID(),now=Date.now();const result=await this.env.DB.batch([
  this.env.DB.prepare(`UPDATE provider_credentials SET ciphertext=NULL,iv=NULL,key_last4=NULL,key_version=NULL,status='deleted',version=(SELECT MAX(version)+1 FROM provider_credentials WHERE user_id=?),updated_at=?,last_mutation_id=?,models_refresh_id=NULL,last_error_code=NULL WHERE user_id=? AND id=? AND version=? AND ${this.sessionGuard}`).bind(this.userId,now,mutation,this.userId,row.id,expected,...this.sessionArgs()),
  ...['provider_models','provider_model_mappings'].map(table=>this.env.DB.prepare(`DELETE FROM ${table} WHERE user_id=? AND credential_version=? AND EXISTS(SELECT 1 FROM provider_credentials WHERE user_id=? AND id=? AND last_mutation_id=?)`).bind(this.userId,row.version,this.userId,row.id,mutation)),
 ]);if(result[0].meta.changes!==1)throw conflict();return this.status()}
 async refresh(expectedProvider?:CredentialRow['provider']){
  requireModelNetwork(this.env)
  const row=await this.credential()
  if(expectedProvider&&row.provider!==expectedProvider)throw new AuthError(409,'PROVIDER_MISMATCH','请选择对应服务商的 API Key')
  const key=await this.secret(row),refreshId=crypto.randomUUID()
  const started=await this.env.DB.prepare(`UPDATE provider_credentials SET models_refresh_id=? WHERE user_id=? AND id=? AND version=? AND status!='deleted' AND ${this.sessionGuard}`).bind(refreshId,this.userId,row.id,row.version,...this.sessionArgs()).run();if(started.meta.changes!==1)throw conflict()
  try{
   const secrets=await loadProviderSecrets(this.env,this.userId,[key]),timeout=(await runtime(this.env)).times.probe*1000,models=await listModels(row.provider,key,timeout,secrets,undefined,createEndpoint(this.env,configOf(row.config),key,fetch)),now=Date.now(),guard=`EXISTS(SELECT 1 FROM provider_credentials WHERE user_id=? AND id=? AND version=? AND models_refresh_id=? AND status!='deleted') AND ${this.sessionGuard}`,args=()=>[this.userId,row.id,row.version,refreshId,...this.sessionArgs()]
   if(containsAnySecret(models,await loadProviderSecrets(this.env,this.userId,secrets)))throw new AuthError(502,'UNSAFE_PROVIDER_RESPONSE','模型清单包含敏感信息，未保存')
   const statements=[this.env.DB.prepare(`UPDATE provider_models SET available=0,capabilities_json='{}' WHERE user_id=? AND credential_version=? AND source='api' AND model_id NOT IN (SELECT value FROM json_each(?)) AND ${guard}`).bind(this.userId,row.version,JSON.stringify(models.map(m=>m.id)),...args())]
   // Bound the SQL count for large catalogs and preserve the credential/session guard per batch.
   for(let start=0;start<models.length;start+=100){
    const chunk=models.slice(start,start+100).map(m=>[crypto.randomUUID(),m.id,m.name,m.videoProtocol??null,directoryOnly(row.provider,m.id,m.videoProtocol)?1:null])
    statements.push(this.env.DB.prepare(`INSERT INTO provider_models(provider,id,user_id,model_id,display_name,credential_version,source,created_at,updated_at,capabilities_json)
     SELECT ?,json_extract(j.value,'$[0]'),?,json_extract(j.value,'$[1]'),json_extract(j.value,'$[2]'),?,'api',?,?,json_object('videoProtocol',json_extract(j.value,'$[3]'),'directoryOnly',json_extract(j.value,'$[4]'))
     FROM json_each(?) j WHERE ${guard}
     ON CONFLICT(user_id,credential_version,model_id) DO UPDATE SET display_name=excluded.display_name,source='api',capabilities_json=json_patch(CASE WHEN provider_models.available=1 THEN provider_models.capabilities_json ELSE '{}' END,excluded.capabilities_json),available=1,updated_at=excluded.updated_at WHERE provider_models.source!='manual' OR provider_models.available=0`).bind(row.provider,this.userId,row.version,now,now,JSON.stringify(chunk),...args()))
   }
   statements.push(this.env.DB.prepare(`INSERT INTO provider_model_registry(model_id,display_name,discovered_at)
   SELECT model_id,display_name,? FROM provider_models WHERE user_id=? AND credential_version=? AND source='api' AND available=1 AND ${guard}
   ON CONFLICT(model_id) DO UPDATE SET display_name=excluded.display_name WHERE display_name!=excluded.display_name`).bind(now,this.userId,row.version,...args()))
  statements.push(this.env.DB.prepare(`UPDATE provider_credentials SET status='connected',last_tested_at=?,models_updated_at=?,last_error_code=NULL WHERE user_id=? AND id=? AND version=? AND models_refresh_id=? AND status!='deleted' AND ${this.sessionGuard}`).bind(now,now,this.userId,row.id,row.version,refreshId,...this.sessionArgs()))
   const result=await this.env.DB.batch(statements);if(result[result.length-1].meta.changes!==1)throw conflict();return new ProviderRepository(this.env,this.userId,this.sessionId,row.id).models()
  }catch(error){await this.env.DB.prepare("UPDATE provider_credentials SET status='failed',last_tested_at=?,last_error_code=? WHERE user_id=? AND id=? AND version=? AND models_refresh_id=? AND status!='deleted'").bind(Date.now(),error instanceof AuthError?error.code:'PROVIDER_UNAVAILABLE',this.userId,row.id,row.version,refreshId).run();throw error}
 }
 async models(){
  if(this.credentialId)await this.row()
  const credentials=await this.env.DB.prepare("SELECT *,(SELECT config FROM community_endpoints e WHERE e.user_id=provider_credentials.user_id AND e.version=provider_credentials.version) AS config FROM provider_credentials WHERE provider='openai' AND user_id=? AND ciphertext IS NOT NULL AND status!='deleted'"+(this.credentialId?' AND id=?':'')+' ORDER BY is_default DESC,created_at,id').bind(this.userId,...(this.credentialId?[this.credentialId]:[])).all<CredentialRow>()
  const items:Array<{enabled:boolean;options?:ModelOptions;id:string;name:string;source:string;capabilities:Record<string,any>;credentialId:string;credentialVersion:number;keyName:string;keyLast4:string|null}>=[]
  for(const row of credentials.results){
   const result=await this.env.DB.prepare(`SELECT model_id,display_name,source,capabilities_json FROM provider_models m WHERE m.provider='openai' AND user_id=? AND credential_version=? AND available=1 AND m.source IN ('api','manual') ORDER BY EXISTS(SELECT 1 FROM provider_model_mappings x WHERE x.user_id=m.user_id AND x.model_id=m.model_id AND x.credential_version=m.credential_version) DESC,model_id`).bind(this.userId,row.version).all<{model_id:string;display_name:string;source:string;capabilities_json:string}>(),models=result.results.map(r=>{
    const {directoryOnly:preview,...caps}=JSON.parse(r.capabilities_json)
    return {id:r.model_id,options:caps.options,enabled:caps.enabled!==false,directoryOnly:!!preview||caps.enabled===false,name:r.display_name,source:r.source,capabilities:{...capabilities(),...caps}}
   })
   items.push(...models.map(model=>({...model,credentialId:row.id,credentialVersion:row.version,keyName:credentialLabel(row.provider,row.name),keyLast4:row.key_last4})))
  }
  const categories=await this.categories(items.map(m=>m.id))
  return {items:items.map(m=>({...m,classification:overrideFor(m.capabilities)??categories.get(m.id)}))}
 }
 private async categories(ids:string[]){
  if(!ids.length)return new Map<string,Classification>()
  const data=await directory(this.env,ids)
  return new Map(data.items.map(m=>[m.id,m.classification]))
 }
 // Eligibility for actual calls must not depend on a bounded discovery page.
 async model(id:string,version:number,prior?:CredentialRow):Promise<OwnedModel|undefined>{
  const row=prior?.user_id===this.userId&&prior.version===version&&(!this.credentialId||this.credentialId===prior.id)?prior:await this.credential(version)
  const stored=await this.env.DB.prepare(`SELECT model_id,display_name,source,capabilities_json,${classificationSnapshot('d.id=m.model_id')} FROM generation_models m WHERE user_id=? AND credential_version=? AND model_id=? AND available=1 AND ${modelEligibility}`).bind(this.userId,version,id).first<ClassificationSnapshot&{model_id:string;display_name:string;source:string;capabilities_json:string}>()
  if(!stored||row.provider!=='openai')return undefined
  return {id,classification:overrideFor(JSON.parse(stored.capabilities_json))??readSnapshot(stored).get(id),name:stored.display_name,source:stored.source,capabilities:{...capabilities(),...JSON.parse(stored.capabilities_json)},credentialId:row.id,credentialVersion:version,keyName:credentialLabel(row.provider,row.name),keyLast4:row.key_last4}
 }
 async ensureModel(id:string,row:CredentialRow){
  if(!await this.model(id,row.version))throw new AuthError(404,'MODEL_NOT_FOUND','请从当前密钥同步的模型列表中选择')
 }
 async mappings(){return (await this.modelState()).mappings}
 // One snapshot keeps the binding revision in sync with the list, without
 // adding database calls to batch execution (D1 has a per-invocation limit).
 async modelState(){
  const row=await this.env.DB.prepare(`WITH choices AS (
   SELECT x.purpose,x.model_id,x.version,x.credential_version,c.id,c.name,c.key_last4,c.provider,x.direct_use,
    m.display_name,m.capabilities_json AS caps,0 AS published,
    EXISTS(SELECT 1 FROM generation_models m WHERE m.user_id=x.user_id AND m.model_id=x.model_id
     AND m.credential_version=x.credential_version AND m.available=1
     AND COALESCE(json_extract(m.capabilities_json,'$.directoryOnly'),0)=0
     AND (x.direct_use=1 OR json_extract(m.capabilities_json,'$.'||x.purpose||'.status')='verified') AND ${modelEligibility}) AS usable
   FROM generation_mappings x JOIN generation_keys c ON c.user_id=x.user_id AND c.version=x.credential_version
   AND c.provider='openai' AND c.ready=1 AND c.status!='deleted'
   JOIN generation_models m ON m.user_id=x.user_id AND m.credential_version=x.credential_version AND m.model_id=x.model_id
   WHERE x.user_id=? AND x.credential_version<=${routeOffset}
   ORDER BY x.purpose,x.priority,x.credential_version,x.model_id
  )
  SELECT value_json,version,${classificationSnapshot('d.id IN (SELECT model_id FROM choices)')},
   (SELECT json_group_object(purpose,version) FROM provider_mapping_revisions WHERE user_id=?) AS revisions,
   (SELECT json_group_array(json_object('purpose',purpose,'modelId',model_id,'version',version,'credentialVersion',credential_version,
    'displayName',display_name,'caps',caps,'published',published,'provider',provider,'credentialId',id,'keyName',name,'keyLast4',key_last4,'directUse',direct_use,'usable',usable)) FROM choices) AS bindings
   FROM system_settings WHERE key='creation_model_limits'`).bind(this.userId,this.userId).first<ClassificationSnapshot&{value_json:string;version:number;revisions:string;bindings:string}>()
  if(!row)throw new AuthError(503,'MODEL_SETTINGS_MISSING','请先完成模型配置迁移')
  const records=JSON.parse(row.bindings) as Array<{caps:string;published:number;displayName?:string;provider:import('../../shared/model-billing').Vendor;purpose:string;modelId:string;version:number;credentialVersion:number;credentialId:string;keyName:string;keyLast4:string|null;usable:number;directUse:number}>
  const categories=readSnapshot(row)
  const mappings=records.map(({caps,...record})=>{
   const parsed=JSON.parse(caps),options:ModelOptions|undefined=parsed.options
   const category=overrideFor(parsed)??categories.get(record.modelId)
   return {...record,options,enabled:parsed.enabled!==false,keyName:credentialLabel(record.provider,record.keyName),published:false,group:category?.group,usable:record.usable===1&&(record.purpose!=='video'||!!options)&&supports(category,record.purpose),directUse:record.directUse===1}
  })
  return {mappings,bindingVersions:JSON.parse(row.revisions) as Record<string,number>,policy:{limits:JSON.parse(row.value_json) as ModelLimits,version:row.version}}
 }
 private async hasVideo(){
  return this.env.DB.prepare("SELECT 1 FROM provider_models WHERE user_id=? AND source='manual' AND available=1 AND json_extract(capabilities_json,'$.options.purposes[0]')='video' LIMIT 1").bind(this.userId).first()
 }
 async map(purpose:unknown,id:unknown,expected:number,credentialVersion:unknown,directUse=false){
  if(typeof purpose!=='string'||!['text','vision','image_generation','image_edit','video'].includes(purpose)||purpose==='video'&&!await this.hasVideo())throw new AuthError(400,'UNSUPPORTED_CAPABILITY','该用途尚未开放')
  if(typeof credentialVersion!=='number'||!Number.isSafeInteger(credentialVersion)||credentialVersion<1)throw conflict()
  const row=await this.credential(credentialVersion),model=modelId(id),record=await this.model(model,row.version)
  if(!record||record.capabilities[purpose]?.status!=='verified'&&(!directUse||record.source==='catalog'))throw new AuthError(409,'CAPABILITY_UNVERIFIED','请先完成该Key下此模型的实际能力探测')
  const current=(await this.mappings()).filter(m=>m.purpose===purpose)
  if((current[0]?.version??0)!==expected)throw conflict()
  // Legacy single-model clients change the default, preserving any additional bindings.
  const additional=current.slice(1).filter(m=>m.modelId!==model||m.credentialVersion!==row.version)
  return this.replaceBindings(purpose,[{modelId:model,credentialVersion:row.version,directUse},...additional],expected,true)
 }
 async replaceBindings(purpose:unknown,items:unknown,expected:number,legacy=false){
  if(typeof purpose!=='string'||!['text','vision','image_generation','image_edit','video'].includes(purpose)||!Array.isArray(items)||items.length>100)
   throw new AuthError(400,'INVALID_BINDINGS','每个用途最多绑定 100 个模型')
  if(purpose==='video'&&items.length&&!await this.hasVideo())throw new AuthError(400,'UNSUPPORTED_CAPABILITY','请先添加视频模型')
  const models=this.normalizeBindings(items,legacy)
  const categories=await this.categories(models.map(m=>m.id))
  for(const model of models){
   const category=categories.get(model.id)
   if(category&&(category.source==='admin'||category.source==='rule')&&!supports(category,purpose))
    throw new AuthError(400,'MODEL_GROUP_MISMATCH','模型不适用于所选用途')
  }
  return this.commitBindings([{purpose,expected,models}],legacy)
 }
 async replaceGroupBindings(group:unknown,items:unknown,versions:unknown){
  if(typeof group!=='string'||!Object.hasOwn(modelGroups,group)||!Array.isArray(items)||items.length>100||!versions||typeof versions!=='object'||Array.isArray(versions))
   throw new AuthError(400,'INVALID_BINDINGS','请选择有效分组，每组最多绑定 100 个模型')
  if(group==='video'&&items.length&&!await this.hasVideo())throw new AuthError(400,'UNSUPPORTED_CAPABILITY','请先添加视频模型')
  const purposes=modelGroups[group as ModelGroup].purposes
  const bindings=this.normalizeBindings(items,false)
  const rows=await this.env.DB.prepare(`SELECT m.model_id AS id,m.display_name AS name,m.credential_version AS version,m.source,m.capabilities_json AS caps
   FROM provider_models m WHERE m.provider='openai' AND m.user_id=? AND m.available=1 AND ${modelEligibility}
   AND (m.model_id,m.credential_version) IN (SELECT json_extract(value,'$.id'),json_extract(value,'$.version') FROM json_each(?))`)
   .bind(this.userId,JSON.stringify(bindings)).all<{id:string;name:string;version:number;source:string;caps:string}>()
  const categories=await this.categories(bindings.map(b=>b.id))
  const resolved=bindings.map(binding=>{
   const row=rows.results.find(m=>m.id===binding.id&&m.version===binding.version)
   if(!row)throw conflict()
   const model={...row,classification:overrideFor(JSON.parse(row.caps))??categories.get(row.id),capabilities:JSON.parse(row.caps)}
   if(model.capabilities.directoryOnly)throw new AuthError(400,'UNSUPPORTED_CAPABILITY','该模型已列出，当前还没有对应的调用协议')
   const category=modelGroup(model)
   if(category&&category!==group||!purposes.some(p=>canBind(model,p)))
    throw new AuthError(400,'MODEL_GROUP_MISMATCH','模型不适用于所选分组，请重新选择')
   return {model,binding}
  })
  return this.commitBindings(purposes.map(purpose=>({
   purpose,expected:expectedVersion((versions as Record<string,unknown>)[purpose]),
   models:resolved.filter(({model})=>canBind(model,purpose)).map(({binding,model})=>({...binding,direct:Number(model.source!=='catalog')}))
  })))
 }
 private normalizeBindings(items:any[],legacy:boolean){
  const seen=new Set<string>()
  return items.map(item=>{
   if(!item||typeof item!=='object'||!Number.isSafeInteger(item.credentialVersion)||item.credentialVersion<1)
    throw new AuthError(400,'INVALID_BINDINGS','请选择有效的模型和 Key')
   const id=modelId(item.modelId),pair=JSON.stringify([item.credentialVersion,id])
   if(seen.has(pair))throw new AuthError(400,'INVALID_BINDINGS','同一 Key 的模型不能重复绑定')
   seen.add(pair)
   return {id,version:item.credentialVersion,direct:legacy?Number(!!item.directUse):1}
  })
 }
 private async commitBindings(groups:{purpose:string;expected:number;models:{id:string;version:number;direct:number}[]}[],legacy=false){
  const data=JSON.stringify(groups),mutation=crypto.randomUUID(),now=Date.now()
  // Check every revision and credential in one statement. All writes in this
  // D1 batch depend on that claim, including a clear of an empty selection.
  const match=legacy
   ?'COALESCE((SELECT MAX(version) FROM provider_model_mappings WHERE user_id=? AND purpose=g.purpose),0)'
   :'COALESCE((SELECT version FROM provider_mapping_revisions WHERE user_id=? AND purpose=g.purpose),0)'
  const claim=this.env.DB.prepare(`WITH requested AS MATERIALIZED (
    SELECT json_extract(value,'$.purpose') purpose,json_extract(value,'$.expected') expected,json_extract(value,'$.models') models FROM json_each(?)
   ), valid AS MATERIALIZED (
    SELECT 1 WHERE NOT EXISTS(SELECT 1 FROM requested g WHERE g.expected!=${match})
    AND ${this.sessionGuard} AND NOT EXISTS(
     SELECT 1 FROM requested g,json_each(g.models) b WHERE NOT EXISTS(
      SELECT 1 FROM provider_models m JOIN provider_credentials c ON c.user_id=m.user_id AND c.version=m.credential_version
      WHERE c.provider='openai' AND m.provider='openai' AND m.user_id=? AND m.model_id=json_extract(b.value,'$.id') AND m.credential_version=json_extract(b.value,'$.version')
       AND c.ciphertext IS NOT NULL AND c.status!='deleted' AND m.available=1 AND ${modelEligibility}
       AND COALESCE(json_extract(m.capabilities_json,'$.directoryOnly'),0)=0
       AND (m.source='manual' AND g.purpose IN (SELECT value FROM json_each(m.capabilities_json,'$.options.purposes')) OR m.source='api' AND g.purpose!='video')
       AND (json_extract(m.capabilities_json,'$.'||g.purpose||'.status')='verified'
        OR (json_extract(b.value,'$.direct')=1 AND m.source IN ('api','manual')))))
   )
   INSERT INTO provider_mapping_revisions(user_id,purpose,version,mutation_id)
   SELECT ?,g.purpose,MAX(g.expected,COALESCE(r.version,0))+1,? FROM requested g
   LEFT JOIN provider_mapping_revisions r ON r.user_id=? AND r.purpose=g.purpose WHERE EXISTS(SELECT 1 FROM valid)
   ON CONFLICT(user_id,purpose) DO UPDATE SET version=excluded.version,mutation_id=excluded.mutation_id`)
   .bind(data,this.userId,...this.sessionArgs(),this.userId,this.userId,mutation,this.userId)
  const clear=this.env.DB.prepare(`DELETE FROM provider_model_mappings WHERE user_id=? AND purpose IN (
   SELECT purpose FROM provider_mapping_revisions WHERE user_id=? AND mutation_id=?)`).bind(this.userId,this.userId,mutation)
  const insert=this.env.DB.prepare(`INSERT INTO provider_model_mappings(user_id,purpose,version,model_id,credential_version,direct_use,priority,created_at,updated_at)
   SELECT r.user_id,r.purpose,r.version,json_extract(b.value,'$.id'),json_extract(b.value,'$.version'),json_extract(b.value,'$.direct'),b.key,?,?
   FROM provider_mapping_revisions r,json_each(?) g,json_each(g.value,'$.models') b
   WHERE r.user_id=? AND r.purpose=json_extract(g.value,'$.purpose') AND mutation_id=?`).bind(now,now,data,this.userId,mutation)
  const [result]=await this.env.DB.batch([claim,clear,insert])
  if(result.meta.changes!==groups.length)throw conflict()
  return this.mappings()
 }
}

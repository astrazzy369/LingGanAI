import {sellingRule} from './copy-selling'
import {copyDirection} from '../../src/shared/copy-directions'
import type {D1Database} from '@cloudflare/workers-types'
import {validSessionSql} from '../auth/repository'
import {AuthError} from '../auth/errors'
import {upgradeStrategy} from './product-strategy'
import {legacyCategories,strategyFeature} from '../../src/shared/product-creation'
import {normalizeOverrides,scopeModulesCheck} from './scopes'
import {liveDirection,readPhotography,photography,promptPins,type Photography} from './photography'
import {h3Motion} from './h3'
import {productMotion} from './product-motion'
import {outfitMotion,type OutfitSettings} from './outfit'
import {general,wenxiShot,resolvedBody,scopeKeys,scopeModules,subjectKey,type Overrides} from '../../src/shared/prompt-scopes'
import {guidance} from './adapter-rules'
import {adapterKey} from '../../src/shared/prompt-adapters'
import {compile,definition,definitions,includeNames,render} from './engine'
interface TemplateRow{id:string;name:string;active_version_id:string|null;revision:number;updated_at:number}
interface VersionRow{photoId?:string;overrides_json:string;id:string;template_id:string;version_number:number;body:string;fragments_json:string;change_note:string;created_by:string|null;created_at:number;published_at:number|null}
function currentVersion<T extends {body:string;overrides_json?:string|null}>(feature:string,row:T):T{
 if(feature===strategyFeature&&row.body.includes('珠宝首饰'))row.body=JSON.stringify(upgradeStrategy(JSON.parse(row.body)))
 if(row.overrides_json&&row.overrides_json!=='{}'){
  const profiles:Overrides=JSON.parse(row.overrides_json)
  for(const key of Object.keys(profiles)){
   const [area,label]=key.includes(':')?key.split(':'):['',key]
   if(!Object.hasOwn(legacyCategories,label.split(' / ')[0]))continue
   const target=(area?area+':':'')+subjectKey(label)
   if(target!==general)profiles[target]??=profiles[key]
   delete profiles[key]
  }
  row.overrides_json=JSON.stringify(profiles)
 }
 return row
}
const conflict=()=>new AuthError(409,'VERSION_CONFLICT','提示词已被修改，请刷新后重试')
export class PromptRepository{
 constructor(readonly db:D1Database,readonly writeContext?:{sessionId:string;userId:string;credentialVersion?:number}){}
 private writeGuard(){return this.writeContext?` AND ${validSessionSql(true)} AND COALESCE((SELECT MAX(version) FROM provider_credentials WHERE user_id=?),0)=?`:''}
 private writeArgs(now:number){return this.writeContext?[this.writeContext.sessionId,this.writeContext.userId,now,this.writeContext.userId,this.writeContext.credentialVersion??0]:[]}
 async template(feature:string){definition(feature);const row=await this.db.prepare('SELECT * FROM prompt_templates WHERE id=?').bind(feature).first<TemplateRow>();if(!row)throw new AuthError(404,'PROMPT_NOT_FOUND','提示词尚未初始化');return row}
 async list(){return {items:(await this.db.prepare('SELECT t.id AS feature,t.name,t.revision,t.active_version_id AS activeVersionId,t.updated_at AS updatedAt,v.version_number AS versionNumber FROM prompt_templates t LEFT JOIN prompt_versions v ON v.id=t.active_version_id ORDER BY t.id').all()).results.filter(row=>Object.hasOwn(definitions,String(row.feature)))}}
 async detail(feature:string,selected?:string){const row=await this.template(feature),versions=await this.db.prepare('SELECT id,CASE WHEN id=? THEN overrides_json END AS overrides_json,overrides_json!=\'{}\' AS hasOverrides,version_number AS versionNumber,body,change_note AS changeNote,created_by AS createdBy,created_at AS createdAt,published_at AS publishedAt,fragments_json FROM prompt_versions WHERE template_id=? AND (id=? OR id IN (SELECT id FROM prompt_versions WHERE template_id=? ORDER BY version_number DESC LIMIT 200)) ORDER BY version_number DESC').bind(selected??row.active_version_id,feature,row.active_version_id,feature).all<any>();return {feature,name:row.name,revision:row.revision,activeVersionId:row.active_version_id,updatedAt:row.updated_at,variables:definition(feature).variables,sections:definition(feature).sections,versions:versions.results.map(v=>currentVersion(feature,v)).map(({fragments_json,overrides_json,...v})=>({...v,overrides:overrides_json?JSON.parse(overrides_json):undefined,fragments:JSON.parse(fragments_json)}))}}
 async pins(body:string){const pins:Record<string,string>={};for(const name of includeNames(body)){if(!['safety','identity'].includes(name))throw new AuthError(400,'INVALID_PROMPT','共享片段不存在：'+name);const fragment=await this.template('fragment:'+name);if(!fragment.active_version_id)throw new AuthError(400,'INVALID_PROMPT','共享片段尚未发布');pins[name]=fragment.active_version_id}return pins}
 async fragmentBodies(pins:Record<string,string>){const fragments:Record<string,string>={};for(const [name,id] of Object.entries(pins)){const row=await this.db.prepare('SELECT body FROM prompt_versions WHERE id=? AND template_id=?').bind(id,'fragment:'+name).first<{body:string}>();if(!row)throw new AuthError(400,'INVALID_PROMPT','固定的共享片段版本不可用');compile('fragment:'+name,row.body);fragments[name]=row.body}return fragments}
 async version(feature:string,id?:string){return (await this.versionSnapshot(feature,id)).version}
 private async versionSnapshot(feature:string,id?:string){
  definition(feature)
  // A pinned version and its pinned fragments must come from the same snapshot.
  const record=await this.db.prepare(`SELECT v.*,t.active_version_id AS activeId,
    (SELECT active_version_id FROM prompt_templates WHERE id='fragment:photography') AS photoId,
    CASE WHEN v.fragments_json!='{}' THEN (
      SELECT json_group_object(j.key,f.body) FROM json_each(v.fragments_json) j
      JOIN prompt_versions f ON f.id=j.value AND f.template_id='fragment:'||j.key
    ) END AS bodies
    FROM prompt_templates t LEFT JOIN prompt_versions v
      ON v.id=coalesce(?,t.active_version_id) AND v.template_id=t.id WHERE t.id=?`)
   .bind(id??null,feature).first<VersionRow&{activeId:string|null;bodies:string|null}>()
  if(!record)throw new AuthError(404,'PROMPT_NOT_FOUND','提示词尚未初始化')
  if(!(id??record.activeId))throw new AuthError(409,'PROMPT_NOT_PUBLISHED','提示词尚未发布')
  if(!record.id)throw new AuthError(404,'PROMPT_NOT_FOUND','提示词版本不存在')
  const {activeId,bodies,...row}=record
  return {version:currentVersion(feature,row),bodies}
 }
 private async validate(feature:string,body:string,overrides:Overrides,pins?:Record<string,string>){
  const fixed=pins??await this.pins([body,...Object.values(overrides).flatMap(parts=>Object.values(parts))].join('\n'))
  const fragments=await this.fragmentBodies(fixed)
  compile(feature,body,fragments)
  if(Object.keys(overrides).length){
   if(feature==='live-h3')for(const profile of Object.values(overrides)){
    if(profile['@wenxi'])compile(feature,'【i2v】\n'+profile['@wenxi'],fragments)
   }
   const checked=new Set<string>()
   for(const area of scopeModules(feature))for(const subject of scopeKeys){
    const resolved=resolvedBody(body,overrides,area,subject)
    const key=JSON.stringify(resolved.sources)
    if(!checked.has(key)){compile(feature,resolved.body,fragments);checked.add(key)}
   }
  }
  return fixed
 }
 private cachedPhoto?:{id:string;rules:Photography}
 async preview(feature:string,variables:unknown,options:{legacyFull?:boolean;promptPins?:Record<string,string>;photographyId?:string;modelId?:string;adapter?:string;wenxiDirection?:string;outfit?:OutfitSettings & {suffix:string;imageRef:boolean};body?:string;versionId?:string;section?:string;area?:string;subject?:string;overrides?:unknown}={}){
  if(options.body!==undefined&&options.versionId)throw new AuthError(400,'INVALID_PROMPT','请选择已有版本或未保存正文之一')
  const saved=options.body===undefined?await this.versionSnapshot(feature,options.versionId):null
  const version=saved?.version,body=version?.body??options.body!
  if(version&&options.overrides!==undefined)throw new AuthError(400,'INVALID_PROMPT','已保存版本不可临时修改类目')
  const area=options.area??'base',subject=options.subject??subjectKey((variables as any)?.category??(variables as any)?.subject)
  scopeModulesCheck(feature,area,subject)
  const overrides:Overrides=version?JSON.parse(version.overrides_json??'{}'):normalizeOverrides(feature,body,options.overrides??{})
  const effective=resolvedBody(body,overrides,area,subject)
  const requested=options.adapter??adapterKey(options.modelId??'')
  const selected=guidance(overrides,area,subject,requested)
  const shot=feature==='live-h3'&&requested==='wenxi'?wenxiShot(overrides,subject):undefined
  const photoId=feature.startsWith('live')?(options.photographyId??version?.photoId??(!version?(await this.template(photography)).active_version_id:null)):null
  if(selected.outfit||selected.product){
   const vars=variables as {direction?:string}
   const settings=options.outfit
   // Scoped factory preset. Old versions and explicit admin preview edits retain their direction.
   if(settings||!vars?.direction||vars.direction===definition(feature).variables.direction.default){
    const english=feature==='live-h3'
    const parent=subject.split(' / ')[0]
    const current=selected.outfitV11||selected.jewelry||selected.nailLash||selected.product&&!['服装穿搭','饰品','美甲美睫'].includes(parent)
    if(photoId&&current&&this.cachedPhoto?.id!==photoId)this.cachedPhoto={id:photoId,rules:await readPhotography(this.db,photoId)}
    const motion=photoId&&current?liveDirection(this.cachedPhoto!.rules,subject,settings??{},english):selected.outfit?outfitMotion(settings??{},english,selected.outfitV11):productMotion(settings??{},english,selected.jewelry,selected.nailLash?subject:undefined)
    const direction=(settings?.imageRef?'以 @Image 1 为唯一画面参考。':'')+motion+(settings?.suffix??'')
    variables={...vars,direction,...(!english&&settings?{amplitude:settings.motionAmplitude==='moderate'?'适中':'轻柔'}:{})}
   }
  }
  if(shot){
   effective.body='【i2v】\n'+shot.text
   effective.sources.i2v=shot.source
   const direction=(variables as {direction?:string})?.direction
   // The admin sample uses the default gentle motion. Explicit preview edits still win.
   const fallback=direction===definition(feature).variables.direction.default?h3Motion({},true):undefined
   const local=options.wenxiDirection??fallback
   if(local&&!selected.outfit&&!selected.product)variables={...variables as object,direction:local}
  }
  const extra=[selected.focus,selected.rule].filter(Boolean).join(' ')
  const pins=version?JSON.parse(version.fragments_json) as Record<string,string>:await this.pins(effective.body)
  const fragments:Record<string,string>=saved?JSON.parse(saved.bodies??'{}'):await this.fragmentBodies(pins)
  if(saved)for(const name of Object.keys(pins)){
   if(!Object.hasOwn(fragments,name))throw new AuthError(400,'INVALID_PROMPT','固定的共享片段版本不可用')
   compile('fragment:'+name,fragments[name])
  }
  const sections=compile(feature,effective.body,fragments)
  if(extra){
   const parts=sections
   if(feature==='live-h3'){
    // Keep the H3 shot and sound fields intact.
    const marker=/\s+overall_soundscape:/
    parts.i2v=marker.test(parts.i2v)?parts.i2v.replace(marker,match=>' '+extra+match):parts.i2v+' '+extra
   }else if(parts.system)parts.system+='\n'+extra
   else for(const name of Object.keys(parts))parts[name]+='\n'+extra
  }
  const result=render(feature,sections,variables??{},options.section)
  if(feature==='copywriting'||feature==='copywriting-personal'){
   const writing=(variables??{}) as {style?:string;productMode?:string;productFacts?:string}
   const direction=copyDirection(writing.style)
   const keys=area==='full'&&options.legacyFull?[direction.key]:['copy-common','copy-selling',direction.key]
   // Queued tasks keep their captured fragment versions, even after a new publication.
   const active=options.promptPins??await promptPins(this.db)
   const selectedPins=Object.fromEntries(keys.filter(k=>active['fragment:'+k]).map(k=>[k,active['fragment:'+k]]))
   if(Object.keys(selectedPins).length){
    const rules=await this.fragmentBodies(selectedPins)
    Object.assign(pins,selectedPins)
    const selling=rules['copy-selling']?sellingRule(rules['copy-selling'],writing,direction.name):''
    result.messages[0].content+='\n'+[rules['copy-common'],'本次创作方向为'+direction.name+'。',rules[direction.key],selling].filter(Boolean).join('\n')
   }
  }
  const poseSeries=feature==='image-batch-plan'&&overrides[effective.sources.system]?.['@variation']==='pose-series'
  const snapshot={feature,...(photoId?{photographyVersion:photoId}:{}),promptScope:{area,subject,sources:effective.sources,...(poseSeries?{poseSeries}:{}),...(shot?{wenxiSource:shot.source}:{}),focusSource:selected.source,adapter:selected.adapter},versionId:version?.id??null,versionNumber:version?.version_number??null,fragments:pins,...result}
  if(new TextEncoder().encode(JSON.stringify(snapshot)).byteLength>256*1024)throw new AuthError(400,'INVALID_PROMPT','提示词快照超过256KiB')
  return snapshot
 }
 async create(feature:string,body:string,note:string,expected:number,adminId:string,values?:unknown){
  const template=await this.template(feature)
  const existing=values===undefined&&template.active_version_id?JSON.parse((await this.version(feature,template.active_version_id)).overrides_json??'{}'):{}
  const overrides=normalizeOverrides(feature,body,values??existing),pins=await this.validate(feature,body,overrides)
  const id=crypto.randomUUID(),mutation=crypto.randomUUID(),now=Date.now()
  const result=await this.db.batch([
   this.db.prepare(`UPDATE prompt_templates SET revision=revision+1,last_mutation_id=?,updated_at=? WHERE id=? AND revision=?${this.writeGuard()}`).bind(mutation,now,feature,expected,...this.writeArgs(now)),
   this.db.prepare('INSERT INTO prompt_versions(id,template_id,version_number,body,fragments_json,overrides_json,change_note,created_by,created_at) SELECT ?,?,COALESCE(MAX(version_number),0)+1,?,?,?,?,?,? FROM prompt_versions WHERE template_id=? HAVING EXISTS(SELECT 1 FROM prompt_templates WHERE id=? AND last_mutation_id=?)').bind(id,feature,body,JSON.stringify(pins),JSON.stringify(overrides),note,adminId,now,feature,feature,mutation),
   this.db.prepare("INSERT INTO admin_audit_logs(id,admin_user_id,action,target_id,metadata_json,created_at,expires_at) SELECT ?,?,'prompt_draft_created',?,?,?,? WHERE changes()=1").bind(crypto.randomUUID(),adminId,id,JSON.stringify({feature}),now,now+180*86400000),
  ])
  if(result[0].meta.changes!==1)throw conflict();return {versionId:id,revision:expected+1}
 }
 async publish(feature:string,id:string,expected:number,adminId:string,action:'publish'|'rollback'='publish'){
  const version=await this.version(feature,id);await this.validate(feature,version.body,JSON.parse(version.overrides_json??'{}'),JSON.parse(version.fragments_json))
  const mutation=crypto.randomUUID(),now=Date.now(),result=await this.db.batch([
   this.db.prepare(`UPDATE prompt_templates SET active_version_id=?,revision=revision+1,last_mutation_id=?,updated_at=? WHERE id=? AND revision=?${this.writeGuard()}`).bind(id,mutation,now,feature,expected,...this.writeArgs(now)),
   this.db.prepare("INSERT INTO admin_audit_logs(id,admin_user_id,action,target_id,metadata_json,created_at,expires_at) SELECT ?,?,?,?,?,?,? WHERE changes()=1").bind(crypto.randomUUID(),adminId,action==='rollback'?'prompt_version_rolled_back':'prompt_version_published',id,JSON.stringify({feature}),now,now+180*86400000),
   this.db.prepare('UPDATE prompt_versions SET published_at=COALESCE(published_at,?) WHERE id=? AND template_id=? AND EXISTS(SELECT 1 FROM prompt_templates WHERE id=? AND last_mutation_id=?)').bind(now,id,feature,feature,mutation),
  ]);if(result[0].meta.changes!==1)throw conflict();return {activeVersionId:id,revision:expected+1}
 }
}

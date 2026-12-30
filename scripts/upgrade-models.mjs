import {DatabaseSync} from 'node:sqlite'
import {readFileSync} from 'node:fs'
import definitions from '../server/prompts/features.json' with {type:'json'}

// Apply with the local runtime stopped. Use the same table definitions as a new
// install. Retain historical runs, receipts, user work and non-reusable key revisions.
export function upgradeModels(db){
 const current=()=>db.prepare('SELECT max(version) v FROM community_installation').get().v
 if(current()===3)return
 if(current()===2)return upgradeEndpoints(db)
 if(current()!==1)throw Error('不支持的社区版存储版本')
 const schema=new DatabaseSync(':memory:')
 try{
  schema.exec(readFileSync(new URL('../migrations/0001_schema.sql',import.meta.url),'utf8'))
  const definition=name=>schema.prepare('SELECT sql FROM sqlite_master WHERE name=?').get(name).sql
  db.exec('PRAGMA foreign_keys=OFF; BEGIN IMMEDIATE')
  if(current()!==1)throw Error('存储版本已变化')
  // Revoked entries have no secret, provider name, or active model. Keeping the
  // revision prevents old queued requests from picking up a new credential.
  db.exec(`DELETE FROM provider_model_mappings AS x WHERE x.purpose='video' OR NOT EXISTS(
    SELECT 1 FROM provider_credentials k JOIN provider_models m ON m.user_id=k.user_id AND m.credential_version=k.version
     WHERE k.provider='openai' AND k.status!='deleted' AND m.provider='openai' AND k.user_id=x.user_id
       AND k.version=x.credential_version AND m.model_id=x.model_id);
   DELETE FROM provider_model_registry WHERE model_id IN (SELECT model_id FROM provider_models WHERE provider!='openai')
     AND model_id NOT IN (SELECT model_id FROM provider_models WHERE provider='openai');
   DELETE FROM provider_models WHERE provider!='openai';
   DROP VIEW IF EXISTS billing_issues;`)
  for(const name of ['generation_mappings','generation_keys','generation_models'])db.exec('DROP VIEW IF EXISTS '+name)
  const rebuild=(name,columns='*',source=columns)=>{
   db.exec('CREATE TEMP TABLE keep_rows AS SELECT '+source+' FROM '+name)
   db.exec('DROP TABLE '+name)
   db.exec(definition(name))
   db.exec('INSERT INTO '+name+(columns==='*'?'':' ('+columns+')')+' SELECT * FROM keep_rows; DROP TABLE temp.keep_rows')
   for(const index of schema.prepare("SELECT sql FROM sqlite_master WHERE type='index' AND tbl_name=? AND sql IS NOT NULL").all(name))db.exec(index.sql)
  }
  // A retired credential is never translated into a working key for another vendor.
  const retired=db.prepare("SELECT id,user_id,version,created_at FROM provider_credentials WHERE provider!='openai'").all()
  db.exec("DELETE FROM provider_credentials WHERE provider!='openai'")
  rebuild('provider_credentials')
  const tombstone=db.prepare(`INSERT INTO provider_credentials(id,user_id,provider,version,status,last_mutation_id,created_at,updated_at,name,is_default)
    VALUES(?,?,'retired',?,'deleted','retired',?,?,'已移除',0)`)
  for(const row of retired)tombstone.run(row.id,row.user_id,row.version,row.created_at,Date.now())
  db.exec(`UPDATE provider_credentials AS k SET is_default=1 WHERE k.provider='openai' AND k.status!='deleted'
    AND NOT EXISTS(SELECT 1 FROM provider_credentials d WHERE d.user_id=k.user_id AND d.is_default=1)
    AND k.version=(SELECT min(version) FROM provider_credentials a WHERE a.user_id=k.user_id AND a.provider='openai' AND a.status!='deleted')`)
  rebuild('provider_models')
  rebuild('provider_runs')
  rebuild('model_receipts')
  rebuild('model_tariffs','version,enabled,fx,per_yuan,max_points,created_at')
  db.exec("DELETE FROM local_image_channels WHERE kind NOT IN ('openai','custom')")
  rebuild('local_image_channels')
  for(const name of ['generation_keys','generation_mappings','generation_models'])db.exec(definition(name))

  // Remove only untouched, factory-installed obsolete templates. Keep the
  // history of locally edited templates without publishing them to the editor.
  for(const {id} of db.prepare("SELECT id FROM prompt_templates WHERE id LIKE 'live-%'").all()){
   if(Object.hasOwn(definitions,id))continue
   const edited=db.prepare("SELECT 1 FROM prompt_versions WHERE template_id=? AND (created_by IS NOT NULL OR version_number!=1 OR id!=?)").get(id,'craft-community-'+id)
   if(edited){
    db.prepare('UPDATE prompt_templates SET active_version_id=NULL WHERE id=?').run(id)
   }else{
    db.prepare('DELETE FROM prompt_versions WHERE template_id=?').run(id)
    db.prepare('DELETE FROM prompt_templates WHERE id=?').run(id)
   }
  }
  if(db.prepare('PRAGMA foreign_key_check').get()||db.prepare('PRAGMA quick_check').get().quick_check!=='ok')throw Error('模型配置升级校验失败')
  db.prepare('INSERT INTO community_installation VALUES(2,?)').run(Date.now())
  db.exec('COMMIT')
 }catch(error){
  if(db.isTransaction)db.exec('ROLLBACK')
  throw error
 }finally{
  db.exec('PRAGMA foreign_keys=ON')
  schema.close()
 }
 upgradeEndpoints(db)
}

function upgradeEndpoints(db){
 const schema=new DatabaseSync(':memory:')
 try{
  schema.exec(readFileSync(new URL('../migrations/0001_schema.sql',import.meta.url),'utf8'))
  db.exec('BEGIN IMMEDIATE')
  db.exec('DROP VIEW IF EXISTS generation_mappings')
  for(const name of ['community_endpoints','community_image_tasks','generation_mappings']){
   if(!db.prepare('SELECT 1 FROM sqlite_master WHERE name=?').get(name))
    db.exec(schema.prepare('SELECT sql FROM sqlite_master WHERE name=?').get(name).sql)
  }
  db.prepare("INSERT INTO community_installation VALUES(3,?)").run(Date.now())
  if(db.prepare('PRAGMA foreign_key_check').get()||db.prepare('PRAGMA quick_check').get().quick_check!=='ok')throw Error('接口配置升级校验失败')
  db.exec('COMMIT')
 }catch(e){if(db.isTransaction)db.exec('ROLLBACK');throw e}
 finally{schema.close()}
}

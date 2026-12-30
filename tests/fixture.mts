import assert from 'node:assert/strict'
import {DatabaseSync} from 'node:sqlite'
import {readFileSync} from 'node:fs'
import {digest,randomToken} from '../server/auth/crypto'
import {sessionCookie} from '../server/auth/http'
import {handleProviders} from '../server/providers/http'
import {ProviderRepository} from '../server/providers/repository'
import type {Env} from '../src/worker/env'

// Exercise the real queries, authentication, Origin and CSRF checks without a network.
export function fixture(){
 const db=new DatabaseSync(':memory:')
 for(const source of ['migrations/0001_schema.sql','migrations/0002_defaults.sql','server/providers/community-limits.sql'])
  db.exec(readFileSync(new URL('../'+source,import.meta.url),'utf8'))
 const DB={prepare(sql:string){
  const statement=db.prepare(sql)
  let args:any[]=[]
  return {
   bind(...params:any[]){args=params;return this},
   async first(key?:string){const row=statement.get(...args);return row?(key?row[key]:row):null},
   async all(){
    const results=statement.all(...args)
    return {results,meta:{changes:db.prepare('SELECT changes() n').get()!.n}}
   },
   async run(){return this.all()}
  }
 },async batch(stmts:any[]){
  db.exec('BEGIN')
  try{
   const results=[]
   for(const stmt of stmts)results.push(await stmt.run())
   db.exec('COMMIT')
   return results
  }catch(error){db.exec('ROLLBACK');throw error}
 }}
 const origin='http://127.0.0.1:3998'
 const env={DB,COMMUNITY_OFFLINE:'0',APP_ENV:'local',AUTH_ORIGINS:origin,SESSION_PEPPER:randomToken(),
  MFA_ENCRYPTION_KEY:randomToken(),PROVIDER_ENCRYPTION_KEYS:JSON.stringify({'1':randomToken()}),PROVIDER_KEY_VERSION:'1'} as unknown as Env
 async function account(user:string,role='user'){
  const sid=crypto.randomUUID(),token=randomToken()
  db.prepare('INSERT INTO users(id,email,password_hash,role,email_verified_at,mfa_secret_ciphertext,created_at,updated_at) VALUES(?,?,?,?,1,?,1,1)')
    .run(user,user+'@example.invalid','disabled',role,role==='admin'?'fixture':null)
  db.prepare('INSERT INTO sessions(id,user_id,token_hash,auth_version,mfa_verified,expires_at,created_at) VALUES(?,?,?,1,?,?,1)')
    .run(sid,user,await digest(env.SESSION_PEPPER,'session',token),Number(role==='admin'),Date.now()+3600000)
  const csrf=await digest(env.SESSION_PEPPER,'csrf',token)
  function request(path:string,method='GET',body?:object,headers:Record<string,string>={}){
   return new Request(origin+'/api/v1/'+path,{method,body:body&&JSON.stringify(body),
    headers:{'Content-Type':'application/json',Cookie:sessionCookie+'='+token,Origin:origin,'X-CSRF-Token':csrf,...headers}})
  }
  async function call(path='',method='GET',body?:object,headers?:Record<string,string>){
   const response=await handleProviders(request('providers'+path,method,body,headers),env,crypto.randomUUID())
   assert.ok(response?.ok)
   const result=await response.json()
   return result.data
  }
  return {call,request,sid,repo:new ProviderRepository(env,user,sid)}
 }
 const run=(id:string,user:string,model:string,provider:string,capability:string,feature:string,revision=1)=>{
  db.prepare(`INSERT INTO provider_runs(id,user_id,provider,model_id,credential_version,kind,capability,feature,idempotency_key,input_fingerprint,status,deadline_at,created_at,updated_at,tariff_version)
   VALUES(?,?,?,?,?,'text',?,?,?,?,'submitted',?,1,1,1)`).run(id,user,provider,model,revision,capability,feature,id,id,Date.now()+3600000)
 }
 return {env,db,account,run}
}


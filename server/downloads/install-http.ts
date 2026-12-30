import type {Env} from '../../src/worker/env'
import {createAuth,requireSession,validateOrigin,assertCurrentSession} from '../auth/http'
import {validSessionSql} from '../auth/repository'
import {AuthError} from '../auth/errors'
import {readJson} from '../http/body'
import {json} from '../http/response'
import {keys} from '../business/schema'
import {parseShortcutInstallUrls} from '../../src/shared/shortcut-installation'
import {shortcutInstallation} from './installation'
export async function handleShortcutInstallation(request:Request,env:Env,requestId:string){
 if(new URL(request.url).pathname!=='/api/v1/admin/shortcut-installation')return null
 const auth=createAuth(request,env),session=await requireSession(request,auth,true)
 if(request.method==='GET'){
  const result=await shortcutInstallation(env)
  await assertCurrentSession(auth,session,true)
  return json(requestId,200,result)
 }
 if(request.method!=='POST')throw new AuthError(405,'METHOD_NOT_ALLOWED','不支持此请求方式')
 validateOrigin(request,env);await auth.throttle('shortcut-install-settings',session.user.id,30,3600000)
 const body=await readJson(request,2048);keys(body,['value','expectedVersion']);if(!Number.isSafeInteger(body.expectedVersion)||Number(body.expectedVersion)<0)throw new AuthError(400,'INVALID_VERSION','请提供当前设置版本')
 let value;try{value=parseShortcutInstallUrls(body.value)}catch(e){throw new AuthError(400,'INVALID_SHORTCUT_LINK',(e as Error).message)}
 const now=Date.now(),version=Number(body.expectedVersion),results=await env.DB.batch([
  env.DB.prepare(`INSERT INTO system_settings(key,value_json,version,created_at,updated_at) SELECT 'shortcut_install_urls',?,1,?,? WHERE (?=0 OR EXISTS(SELECT 1 FROM system_settings WHERE key='shortcut_install_urls')) AND ${validSessionSql(true)} ON CONFLICT(key) DO UPDATE SET value_json=excluded.value_json,version=system_settings.version+1,updated_at=excluded.updated_at WHERE system_settings.version=?`).bind(JSON.stringify(value),now,now,version,session.sessionId,session.user.id,now,version),
  env.DB.prepare("INSERT INTO admin_audit_logs(id,admin_user_id,action,target_id,metadata_json,created_at,expires_at) SELECT ?,?,'shortcut_installation_updated','shortcut_install_urls',?,?,? WHERE changes()=1").bind(crypto.randomUUID(),session.user.id,JSON.stringify({singleConfigured:!!value.single,batchConfigured:!!value.batch,version:version+1}),now,now+180*86400000)
 ])
 if(results[0].meta.changes!==1)throw new AuthError(409,'VERSION_CONFLICT','设置或登录已变化，请读取最新版本；当前输入已保留')
 return json(requestId,200,await shortcutInstallation(env))
}

import type {ActiveSession,AuthService} from './service'
import {AuthError,invalidCredentials} from './errors'
import {verifyPassword} from './password'
import {createTotpSeed,verifyTotp} from './totp'
import {seal,unseal} from './crypto'
import {validSessionSql} from './repository'

export async function manageMfa(auth:AuthService,session:ActiveSession,step:string,password:string,code:string){
 const {env}=auth,db=env.DB,{row,sessionId}=session,now=auth.now()
 if(row.role!=='user')throw new AuthError(403,'MFA_REQUIRED','管理员必须保留身份验证器')
 await auth.throttle('mfa-settings',row.id,10,900000)
 if((step==='disable')!==!!row.mfa_secret_ciphertext)throw new AuthError(409,'MFA_CHANGED','绑定状态已变化，请刷新设置')
 if(step!=='confirm'&&!await verifyPassword(password,row.password_hash))throw invalidCredentials()
 if(step==='start'){
  const seed=createTotpSeed()
  const result=await db.prepare(`INSERT INTO mfa_enrollments(user_id,session_id,auth_version,ciphertext,expires_at)
   SELECT ?,?,?,?,? WHERE ${validSessionSql()}
   ON CONFLICT(user_id) DO UPDATE SET session_id=excluded.session_id,auth_version=excluded.auth_version,ciphertext=excluded.ciphertext,expires_at=excluded.expires_at`)
   .bind(row.id,sessionId,row.auth_version,await seal(env.MFA_ENCRYPTION_KEY,row.id,seed),now+300000,sessionId,row.id,now).run()
  if(!result.meta.changes)throw invalidCredentials()
  return {uri:'otpauth://totp/Studio:'+encodeURIComponent(row.email)+'?issuer=Studio&secret='+seed+'&digits=6&period=30'}
 }
 const enabling=step==='confirm'
 const cipher=enabling?await db.prepare('SELECT ciphertext FROM mfa_enrollments WHERE user_id=? AND session_id=? AND auth_version=? AND expires_at>?')
  .bind(row.id,sessionId,row.auth_version,now).first<string>('ciphertext'):row.mfa_secret_ciphertext
 if(!cipher)throw new AuthError(409,'MFA_EXPIRED','二维码已过期，请重新绑定')
 const counter=await verifyTotp(await unseal(env.MFA_ENCRYPTION_KEY,row.id,cipher),code,now,enabling?-1:row.mfa_last_counter)
 if(counter===null)throw new AuthError(400,'INVALID_TOTP','动态码无效或已用过，请等待下一组')
 const condition=enabling?'mfa_secret_ciphertext IS NULL AND EXISTS(SELECT 1 FROM mfa_enrollments WHERE user_id=? AND session_id=? AND ciphertext=? AND expires_at>?)':'mfa_secret_ciphertext=? AND mfa_last_counter<?'
 const [changed]=await db.batch([
  db.prepare(`UPDATE users SET mfa_secret_ciphertext=?,mfa_last_counter=?,auth_version=auth_version+1,updated_at=?
   WHERE id=? AND role='user' AND auth_version=? AND ${condition} AND ${validSessionSql()}`)
   .bind(enabling?cipher:null,enabling?counter:-1,now,row.id,row.auth_version,...(enabling?[row.id,sessionId,cipher,auth.now()]:[cipher,counter]),sessionId,row.id,auth.now()),
  db.prepare("INSERT INTO auth_events(id,user_id,event,created_at,expires_at) SELECT ?,?,?,?,? WHERE changes()=1").bind(crypto.randomUUID(),row.id,enabling?'mfa_enabled':'mfa_disabled',now,now+30*86400000),
  db.prepare('DELETE FROM mfa_enrollments WHERE user_id=? AND session_id=? AND changes()=1').bind(row.id,sessionId)
 ])
 if(!changed.meta.changes)throw new AuthError(409,'MFA_CHANGED','绑定信息已变化，请重新登录')
 return {updated:true}
}

import type {AuthService} from './service'
import type {UserRow} from './repository'
import type {EmailProvider} from '../email/provider'
import {emailProvider} from '../email/provider'
import {AuthError} from './errors'
import {digest,equal,generateCode} from './crypto'

type Check={challenge?:string;trustCookie?:string}
export async function browserProof(auth:AuthService,request:Request,user:Pick<UserRow,'id'|'auth_version'>){
 const days=auth.env.MAIL_POLICY?.deviceMemoryDays??30,ttl=days*86400
 const key=auth.env.SESSION_PEPPER,now=auth.now()
 const device=await digest(key,'browser',JSON.stringify([user.id,user.auth_version,request.headers.get('X-Studio-Device')?.slice(0,64)]))
 const name='__Host-studio-known-'+(await digest(key,'known-name',user.id)).slice(0,16)
 const known=request.headers.get('Cookie')?.split(';').map(v=>v.trim()).find(v=>v.startsWith(name+'='))?.slice(name.length+1)
 const [end,signature]=known?.split('.')??[]
 const sign=(until:string)=>digest(key,'trusted-device',device+'|'+until+(days===30?'':'|'+days))
 const verified=!!(end&&signature&&Number(end)>now&&equal(signature,await sign(end)))
 const until=String(now+ttl*1000)
 const trustCookie=name+'='+until+'.'+await sign(until)+'; HttpOnly; Secure; Path=/; SameSite=Lax; Max-Age='+ttl
 return {device,verified,trustCookie}
}
export async function deviceEmail(auth:AuthService,request:Request,user:UserRow,code:string,provider?:EmailProvider):Promise<Check>{
 const {env}=auth,now=auth.now(),db=env.DB
 // A development server without a delivery binding cannot send real mail.
 if(env.APP_ENV==='local'&&env.LOCAL_ADMIN_PASSWORD_ONLY==='1')return {}
 if(env.MAIL_POLICY?.deviceEmail===false)return {}
 const minutes=env.MAIL_POLICY?.codeMinutes??5
 if(!env.MAIL_POLICY&&!provider&&env.APP_ENV==='local'&&env.EMAIL_MODE!=='cloudflare')return {}
 const {device,verified,trustCookie}=await browserProof(auth,request,user)
 if(verified)return {}
 const key=env.SESSION_PEPPER
 const hash=(id:string,value:string)=>digest(key,'login-code:'+id+':'+device,value)
 const withTotp=!!user.mfa_secret_ciphertext
 const required=(message:string,retry=60)=>new AuthError(428,withTotp?'LOGIN_BOTH':'LOGIN_EMAIL',message,retry)
 if(code){
  const row=await db.prepare(`UPDATE login_email_challenges SET attempts=attempts+1 WHERE user_id=? AND device_hash=? AND auth_version=?
   AND delivered=1 AND expires_at>? AND consumed_at IS NULL AND attempts<5 RETURNING id,code_hash`)
   .bind(user.id,device,user.auth_version,now).first<{id:string;code_hash:string}>()
  if(!row||!equal(row.code_hash,await hash(row.id,code)))throw required('邮箱验证码错误或已过期，请检查后重试',0)
  return {challenge:row.id,trustCookie}
 }
 const mail=provider??emailProvider(env,new URL(request.url).hostname)
 const recent=await db.prepare('SELECT created_at FROM login_email_challenges WHERE user_id=? AND device_hash=? AND created_at>? AND delivered=1 AND consumed_at IS NULL')
  .bind(user.id,device,now-60000).first<number>('created_at')
 if(recent)throw required('请使用刚收到的邮箱验证码',Math.ceil((recent+60000-now)/1000))
 await auth.throttle('device-email',user.id,5,900000)
 const id=crypto.randomUUID(),value=generateCode()
 const result=await db.prepare(`INSERT INTO login_email_challenges(id,user_id,auth_version,device_hash,code_hash,created_at,expires_at) VALUES(?,?,?,?,?,?,?)
  ON CONFLICT(user_id,device_hash) DO UPDATE SET id=excluded.id,code_hash=excluded.code_hash,created_at=excluded.created_at,expires_at=excluded.expires_at,attempts=0,delivered=0,consumed_at=NULL
  WHERE login_email_challenges.created_at<=? OR login_email_challenges.consumed_at IS NOT NULL`)
  .bind(id,user.id,user.auth_version,device,await hash(id,value),now,now+minutes*60000,now-60000).run()
 if(!result.meta.changes)throw required('验证码正在发送，请稍候')
 const sent=await mail.sendVerificationCode({email:user.email,code:value,purpose:'device_login',expiresInMinutes:minutes}).catch(()=>({accepted:false}))
 await db.batch([
  db.prepare(sent.accepted?'UPDATE login_email_challenges SET delivered=1 WHERE id=?':'DELETE FROM login_email_challenges WHERE id=?').bind(id),
  db.prepare("INSERT INTO email_events(id,email_hash,purpose,status,created_at,expires_at) VALUES(?,?,'device_login',?,?,?)").bind(crypto.randomUUID(),await digest(key,'email-log',user.email),sent.accepted?'accepted':'failed',now,now+30*86400000)
 ])
 if(!sent.accepted)throw new AuthError(503,'EMAIL_FAILED','新设备验证码发送失败，请稍后重试')
 throw required('检测到新设备，验证码已发送至登录邮箱，'+minutes+' 分钟内有效')
}

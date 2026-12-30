import {resolveMailEnv} from '../email/settings'
import {manageMfa} from './mfa'
import {allowedModules,dependencies,apiModule,defaultPolicy,isModulePolicy,type MemberModule} from '../../shared/module-access'
import { readJson } from '../http/body'
import type { Env } from '../../src/worker/env'
import { json } from '../http/response'
import { emailProvider, isLocalHost } from '../email/provider'
import { AuthService, localAdminPasswordOnly, type ActiveSession } from './service'
import { digest, equal, randomToken } from './crypto'
import { AuthError } from './errors'
import {validSessionSql} from './repository'
import {validLimit,type LimitKey} from '../settings/limits'

export const sessionCookie = '__Host-community_session'
// Retain only the authenticated IDs for this request, never the cookie or user record.
const actors=new WeakMap<Request,{id:string;sessionId:string;admin:boolean}>()
export function authenticatedRequestOwner(request:Request){return actors.get(request)?.id}
export function isAdminApiPath(path:string){
 return path==='/api/v1/admin'||path.startsWith('/api/v1/admin/')
}
export async function verifyPrivateResponse(request:Request,env:Env){
 const actor=actors.get(request)
 if(isAdminApiPath(new URL(request.url).pathname)&&!actor?.admin)throw new AuthError(403,'FORBIDDEN','没有管理员权限')
 // Admin writes can return sensitive data too, including newly issued cards.
 if(!actor||(!actor.admin&&!['GET','HEAD'].includes(request.method)))return
 const current=await env.DB.prepare(`SELECT 1 AS ok WHERE ${validSessionSql(actor.admin)}`)
  .bind(actor.sessionId,actor.id,Date.now()).first()
 if(!current)throw new AuthError(401,'AUTH_REQUIRED','会话已失效，请重新登录')
}
export function cookieToken(request: Request) {
  return request.headers.get('Cookie')?.split(';').map(s => s.trim()).find(s => s.startsWith(sessionCookie + '='))?.slice(sessionCookie.length + 1) ?? ''
}
function cookie(token: string, maxAge = 604800) { return `${sessionCookie}=${token}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${maxAge}` }
export function validateOrigin(request: Request, env: Env, jsonRequired = true) {
  const url = new URL(request.url), origin = request.headers.get('Origin')
  const origins = env.AUTH_ORIGINS?.split(',').map(s => s.trim()).filter(Boolean) ?? []
  if (!origin || !origins.includes(origin) || request.headers.get('Sec-Fetch-Site') === 'cross-site') throw new AuthError(403, 'ORIGIN_REJECTED', '请求来源不被允许')
  if (env.APP_ENV !== 'local' && (url.protocol !== 'https:' || origins.some(o => !o.startsWith('https://')))) throw new AuthError(503, 'AUTH_NOT_READY', '账户服务尚未配置')
  if (jsonRequired && !request.headers.get('Content-Type')?.toLowerCase().startsWith('application/json')) throw new AuthError(415, 'JSON_REQUIRED', '请使用 JSON 请求')
}
const body=(request:Request)=>readJson(request,16384)

const text = (data: Record<string, unknown>, key: string, max = 512) => typeof data[key] === 'string' && data[key].length <= max ? data[key] as string : ''
export function createAuth(request: Request, env: Env, mail = false, defer?: (job:Promise<unknown>)=>void) {
  const host = new URL(request.url).hostname
  return new AuthService(env, {
    request,
    ip: env.APP_ENV === 'local' && isLocalHost(host) ? 'loopback' : request.headers.get('CF-Connecting-IP') || 'unavailable',
    emailProvider: mail ? emailProvider(env, host) : undefined,
    defer: mail ? defer ?? (job=>{void job.catch(()=>{})}) : undefined,
  })
}
export async function accessFor(auth:AuthService,user:Pick<ActiveSession['user'],'role'|'membershipTier'> & {id?:string;membershipExpiresAt?:number|null}) {
  const {value}=await auth.repo.setting('membership_modules',defaultPolicy)
  if (!isModulePolicy(value)) throw new AuthError(503,'MEMBERSHIP_UNAVAILABLE','用户配置暂时无法读取')
  const permitted=allowedModules(user,value,auth.now())
  if(user.role==='admin'||!user.id)return permitted
  const blocked=await auth.env.DB.prepare('SELECT blocked_modules_json FROM users WHERE id=?').bind(user.id).first<string>('blocked_modules_json')
  if(!blocked)return []
  const excluded=JSON.parse(blocked) as string[]
  return permitted.filter(key=>!excluded.includes(key)&&!dependencies[key]?.some(k=>excluded.includes(k))&&
    !(excluded.includes('canvas')&&/^(canvas|gallery|skills)/.test(key))&&
    !(key==='imageEdit'&&excluded.includes('images'))&&!(key==='autoWash'&&excluded.includes('wash')))
}
export async function requireUserModule(env:Env,id:string,feature:MemberModule){
 const user=await env.DB.prepare('SELECT id,role,membership_tier membershipTier,membership_expires_at membershipExpiresAt FROM member_access WHERE id=?').bind(id).first<Pick<ActiveSession['user'],'role'|'id'|'membershipTier'|'membershipExpiresAt'>>()
 if(!user||!(await accessFor(new AuthService(env),user)).includes(feature))throw new AuthError(403,'MODULE_FORBIDDEN','当前账号无此功能权限')
}
export async function requireModule(auth:AuthService,session:Pick<ActiveSession,'user'>,feature:MemberModule) {
  if(session.user.role==='admin')return
  if ((await accessFor(auth,session.user)).includes(feature))return
  const expired=session.user.membershipExpiresAt!==null && session.user.membershipExpiresAt<=auth.now()
  throw new AuthError(403,expired?'MEMBERSHIP_EXPIRED':'MODULE_FORBIDDEN',expired?'账号权限已过期，请联系管理员':'当前账号没有使用权限')
}
async function checkSession(request: Request, auth: AuthService, admin: boolean) {
  const session = await auth.session(cookieToken(request))
  if (!session) throw new AuthError(401, 'AUTH_REQUIRED', '请先登录')
  // A tab may still show the previous account. Only the server session grants access.
  const expected=request.headers.get('X-Studio-Account')
  if(expected!==null&&expected!==session.user.id)throw new AuthError(409,'ACCOUNT_CHANGED','账户已变化，请重新打开工作台')
  if (admin && session.user.role !== 'admin') throw new AuthError(403, 'FORBIDDEN', '没有管理员权限')
  if (!['GET', 'HEAD'].includes(request.method) && !equal(request.headers.get('X-CSRF-Token') || '', session.csrfToken)) throw new AuthError(403, 'CSRF_REJECTED', '安全校验失败，请刷新后重试')
  const feature=apiModule(new URL(request.url).pathname)
  if(feature)await requireModule(auth,session,feature)
  return session
}
// The entry check must not mark a handler as authorized for response delivery.
// Each handler still verifies its own grant. No session or token is cached.
export function checkAdminEntry(request: Request, auth: AuthService) {
  return checkSession(request,auth,true)
}
export async function requireSession(request: Request, auth: AuthService, admin = false) {
  admin=admin||isAdminApiPath(new URL(request.url).pathname)
  const session=await checkSession(request,auth,admin)
  actors.set(request,{id:session.user.id,sessionId:session.sessionId,admin})
  return session
}
export async function assertCurrentSession(auth:AuthService,session:ActiveSession,admin=false){
 const active=await auth.env.DB.prepare(`SELECT 1 AS valid WHERE ${validSessionSql(admin)}`).bind(session.sessionId,session.user.id,auth.now()).first()
 if(!active)throw new AuthError(401,'AUTH_REQUIRED','会话已失效，请重新登录')
}
function pagingInteger(params:URLSearchParams,key: string, fallback: number, min: number, max: number) {
  const values = params.getAll(key)
  if (values.length === 0) return fallback
  const value = values[0]!
  const number = Number(value)
  if (values.length !== 1 || !/^\d+$/.test(value) || !Number.isSafeInteger(number) || number < min || number > max) {
    throw new AuthError(400, 'INVALID_INVITE_PAGINATION', '邀请码分页参数不正确')
  }
  return number
}
async function adminRoute(path: string, request: Request, auth: AuthService, session: ActiveSession) {
  const db = auth.env.DB
  if (path === '/api/v1/admin/auth-status' && request.method === 'GET') return { user: session.user }
  if (path === '/api/v1/admin/invites') {
    if (request.method === 'GET') {
      const params = new URL(request.url).searchParams
      const projection = 'SELECT id,code_last4,max_uses,used_count,expires_at,revoked_at,created_at FROM invite_codes ORDER BY created_at DESC,id DESC'
      // Keep existing clients on their array contract; paginated callers opt in.
      if (!params.has('offset') && !params.has('limit')) return (await db.prepare(projection + ' LIMIT 100').all()).results
      const offset = pagingInteger(params,'offset', 0, 0, 1000000)
      const limit = pagingInteger(params,'limit', 20, 1, 100)
      const rows = (await db.prepare(projection + ' LIMIT ? OFFSET ?').bind(limit + 1, offset).all()).results
      return { items: rows.slice(0, limit), nextOffset: rows.length > limit ? offset + limit : null }
    }
    if (request.method === 'POST') {
      const input=await body(request),maxUses=Number(input.maxUses??1),now=auth.now()
      const fields=['expiresInMinutes','expiresInHours','expiresAt'].filter(key=>Object.hasOwn(input,key))
      if(fields.length>1||!Number.isInteger(maxUses)||maxUses<1||maxUses>1000)throw new AuthError(400,'INVALID_INVITE_POLICY','请设置一种有效期限和 1–1000 次使用次数')
      const field=fields[0]??'expiresInHours'
      const value=field==='expiresInHours'?Number(input.expiresInHours??168):input[field]
      if(typeof value!=='number'||!Number.isSafeInteger(value)||value<=0)throw new AuthError(400,'INVALID_INVITE_POLICY','请填写有效期限')
      const expiresAt=field==='expiresAt'?value:now+value*(field==='expiresInMinutes'?60000:3600000)
      if(expiresAt<=now||expiresAt>now+30*86400000)throw new AuthError(400,'INVALID_INVITE_POLICY','截止时间应在未来 30 天内')
      const id=crypto.randomUUID(),code=randomToken()
      const created=await db.batch([
        db.prepare(`INSERT INTO invite_codes(id,code_hash,code_last4,max_uses,expires_at,created_by,created_at) SELECT ?,?,?,?,?,?,? WHERE ${validSessionSql(true)}`).bind(id, await digest(auth.env.SESSION_PEPPER, 'invite', code), code.slice(-4), maxUses, expiresAt, session.user.id, now,session.sessionId,session.user.id,now),
        db.prepare('INSERT INTO admin_audit_logs(id,admin_user_id,action,target_id,created_at,expires_at) SELECT ?,?,?,?,?,? WHERE changes()=1').bind(crypto.randomUUID(), session.user.id, 'invite_created', id, now, now + 180 * 86400000),
      ])
      if(created[0].meta.changes!==1){await assertCurrentSession(auth,session,true);throw new AuthError(409,'AUTH_CHANGED','邀请未创建，请重新登录')}
      return { id, code, maxUses, expiresAt }
    }
  }
  const uses=/^\/api\/v1\/admin\/invites\/([^/]{1,128})\/redemptions$/.exec(path)
  if(uses&&request.method==='GET'){
    const params=new URL(request.url).searchParams,offset=pagingInteger(params,'offset',0,0,1000000),limit=pagingInteger(params,'limit',20,1,100)
    const [counts,rows]=await db.batch<Record<string,unknown>>([
      db.prepare('SELECT used_count,(SELECT count(*) FROM invite_redemptions WHERE invite_id=i.id) AS recorded FROM invite_codes i WHERE id=?').bind(uses[1]),
      db.prepare('SELECT r.user_id AS userId,u.email,r.redeemed_at AS redeemedAt FROM invite_redemptions r JOIN users u ON u.id=r.user_id WHERE r.invite_id=? ORDER BY r.redeemed_at DESC,r.user_id LIMIT ? OFFSET ?').bind(uses[1],limit+1,offset)
    ])
    const count=counts.results[0]
    if(!count)throw new AuthError(404,'NOT_FOUND','邀请码不存在')
    return {items:rows.results.slice(0,limit),nextOffset:rows.results.length>limit?offset+limit:null,unattributed:Math.max(0,Number(count.used_count)-Number(count.recorded))}
  }
  const revoke = /^\/api\/v1\/admin\/invites\/([a-f0-9-]{36})\/revoke$/.exec(path)
  if (revoke && request.method === 'POST') {
    const now=auth.now();await db.batch([
      db.prepare(`UPDATE invite_codes SET revoked_at=? WHERE id=? AND ${validSessionSql(true)}`).bind(now, revoke[1],session.sessionId,session.user.id,now),
      db.prepare("INSERT INTO admin_audit_logs(id,admin_user_id,action,target_id,created_at,expires_at) SELECT ?,?,'invite_revoked',?,?,? WHERE changes()=1").bind(crypto.randomUUID(), session.user.id, revoke[1], now, now + 180 * 86400000),
    ])
    await assertCurrentSession(auth,session,true)
    return { revoked: true }
  }
  if (path === '/api/v1/admin/settings') {
    if (request.method === 'GET') return { registrationMode: await auth.repo.setting('registration_mode','invite_only'), authLimits: await auth.repo.setting('auth_limits',{}), downloadMaxDownloads: await auth.repo.setting('download_max_downloads',10) }
    if (request.method === 'POST') {
      const input = await readJson(request,262144), key = text(input,'key'), version = Number(input.expectedVersion)
      if (!Number.isInteger(version) || version < 0) throw new AuthError(400,'INVALID_SETTING','请提供配置版本')
      let value: string
      if (key === 'registration_mode' && typeof input.value === 'string' && ['open','invite_only'].includes(input.value)) value = JSON.stringify(input.value)
      else if(key==='download_max_downloads'&&typeof input.value==='number'&&Number.isInteger(input.value)&&input.value>=1&&input.value<=100)value=JSON.stringify(input.value)
      else if(['upload_max_bytes','task_open_limit'].includes(key)&&validLimit(key as LimitKey,input.value))value=JSON.stringify(input.value)
      else if (key === 'auth_limits' && input.value && typeof input.value === 'object' && !Array.isArray(input.value)) {
        const seconds = Number((input.value as Record<string, unknown>).sendIntervalSeconds)
        if (!Number.isInteger(seconds) || seconds < 60 || seconds > 3600) throw new AuthError(400,'INVALID_SETTING','发送间隔应为 60–3600 秒')
        value = JSON.stringify({ sendIntervalSeconds: seconds })
      } else throw new AuthError(400,'INVALID_SETTING','不支持此配置')
      const now=auth.now(),result = await db.batch([
        db.prepare(`INSERT INTO system_settings(key,value_json,version,created_at,updated_at) SELECT ?,?,1,?,? WHERE (?=0 OR EXISTS(SELECT 1 FROM system_settings WHERE key=?)) AND ${validSessionSql(true)}
          ON CONFLICT(key) DO UPDATE SET value_json=excluded.value_json,version=system_settings.version+1,updated_at=excluded.updated_at WHERE system_settings.version=?`)
          .bind(key,value,now,now,version,key,session.sessionId,session.user.id,now,version),
        db.prepare("INSERT INTO admin_audit_logs(id,admin_user_id,action,target_id,metadata_json,created_at,expires_at) SELECT ?,?,'setting_changed',?,?,?,? WHERE changes()=1")
          .bind(crypto.randomUUID(),session.user.id,key,value,now,now+180*86400000),
      ])
      if (result[0].meta.changes !== 1){await assertCurrentSession(auth,session,true);throw new AuthError(409,'VERSION_CONFLICT','配置已被修改，请刷新后重试')}
      return { updated: true, version: version + 1 }
    }
  }
  throw new AuthError(404,'NOT_FOUND','接口不存在或尚未开放')
}
export async function handleAuth(request: Request, env: Env, requestId: string, defer?: (job:Promise<unknown>)=>void): Promise<Response | null> {
  const path = new URL(request.url).pathname
  const isAdmin = isAdminApiPath(path)
  const actions: Record<string,string> = {
    '/api/v1/auth/mfa/start':'POST','/api/v1/auth/mfa/confirm':'POST','/api/v1/auth/mfa/disable':'POST',
    '/api/v1/auth/config':'GET','/api/v1/auth/me':'GET','/api/v1/auth/register/request-code':'POST',
    '/api/v1/auth/register':'POST','/api/v1/auth/login':'POST','/api/v1/auth/logout':'POST',
    '/api/v1/auth/password/forgot/request-code':'POST','/api/v1/auth/password/forgot/reset':'POST',
    '/api/v1/auth/password/change':'POST','/api/v1/auth/sessions/revoke-all':'POST',
  }
  if (!actions[path] && !isAdmin) return null
  if (actions[path] && request.method !== actions[path]) {
    const response = json(requestId,405,null,'METHOD_NOT_ALLOWED','不支持此请求方式');response.headers.set('Allow',actions[path]);return response
  }
  if (!['GET','HEAD'].includes(request.method)) validateOrigin(request,env)
  if (!isAdmin && ['/request-code','/login','/register','/config'].some(end=>path.endsWith(end))) env=await resolveMailEnv(env)
  const auth = createAuth(request,env,path.endsWith('/request-code'),defer)
  if (isAdmin) {
    const session=await requireSession(request,auth,true),result=await adminRoute(path,request,auth,session)
    if(['GET','HEAD'].includes(request.method))await assertCurrentSession(auth,session,true)
    return json(requestId,200,result)
  }
  if (path.endsWith('/config')) {
    let available = true
    try { emailProvider(env,new URL(request.url).hostname) } catch { available = false }
    return json(requestId,200,{ localAdminPasswordOnly:localAdminPasswordOnly(env),registrationMode:(await auth.repo.setting('registration_mode','invite_only')).value,emailAvailable:available,deviceEmail:available&&(env.MAIL_POLICY?.deviceEmail??env.EMAIL_MODE==='cloudflare'),deviceMemoryDays:env.MAIL_POLICY?.deviceMemoryDays??30,localEmail:env.APP_ENV==='local' && env.EMAIL_MODE==='console' && isLocalHost(new URL(request.url).hostname) })
  }
  if (path.endsWith('/me')) {
    const session = await requireSession(request,auth)
    return json(requestId,200,{ user:{...session.user,modules:await accessFor(auth,session.user)},csrfToken:session.csrfToken })
  }
  if (path.startsWith('/api/v1/auth/mfa/')){
    const session=await requireSession(request,auth),input=await body(request),step=path.split('/').at(-1)!
    const result=await manageMfa(auth,session,step,text(input,'currentPassword'),text(input,'totp',6))
    const response=json(requestId,200,result)
    response.headers.set('Cache-Control','private, no-store')
    if(step!=='start')response.headers.set('Set-Cookie',cookie('',0))
    return response
  }
  if (path.endsWith('/logout') || path.endsWith('/revoke-all') || path.endsWith('/password/change')) {
    const session = await requireSession(request,auth)
    if (path.endsWith('/revoke-all')) {
      await env.DB.prepare('UPDATE sessions SET revoked_at=? WHERE user_id=? AND id!=? AND revoked_at IS NULL').bind(auth.now(),session.user.id,session.sessionId).run()
      return json(requestId,200,{revoked:true})
    }
    if (path.endsWith('/password/change')) {
      const input=await body(request)
      await auth.changePassword(session,text(input,'currentPassword'),text(input,'password'))
    } else await env.DB.prepare('UPDATE sessions SET revoked_at=? WHERE id=?').bind(auth.now(),session.sessionId).run()
    const response=json(requestId,200,{updated:true});response.headers.set('Set-Cookie',cookie('',0));return response
  }
  const input = await body(request)
  if (path.endsWith('/request-code')) {
    const purpose=path.includes('/register/')?'register':'password_reset'
    return json(requestId,202,await auth.requestCode(text(input,'email',254),purpose,text(input,'inviteCode',128)))
  }
  if (path.endsWith('/forgot/reset')) {
    await auth.resetPassword({email:text(input,'email',254),code:text(input,'code',6),password:text(input,'password')})
    const response=json(requestId,200,{updated:true});response.headers.set('Set-Cookie',cookie('',0));return response
  }
  const result=path.endsWith('/register')
    ? await auth.register({referral:text(input,'referral',24),email:text(input,'email',254),password:text(input,'password'),code:text(input,'code',6),inviteCode:text(input,'inviteCode',128)})
    : await auth.login({email:text(input,'email',254),password:text(input,'password'),totp:text(input,'totp',6),emailCode:text(input,'emailCode',6),admin:input.admin===true})
  const response=json(requestId,200,{user:{...result.user,modules:await accessFor(auth,result.user)},csrfToken:result.csrfToken});response.headers.set('Set-Cookie',cookie(result.token));if('trustCookie' in result&&result.trustCookie)response.headers.append('Set-Cookie',result.trustCookie);return response
}

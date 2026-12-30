import {browserProof,deviceEmail} from './login-email'
import {loginContext} from './devices'
import type { Env } from '../../src/worker/env'
import type { EmailProvider } from '../email/provider'
import { AuthRepository, type UserRow } from './repository'
import { digest, equal, randomToken, unseal } from './crypto'
import { hashPassword, validPassword, verifyPassword } from './password'
import { verifyTotp } from './totp'
import { AuthError, invalidCode, invalidCredentials } from './errors'

export function normalizeEmail(input: unknown): string {
  if (typeof input !== 'string') throw new AuthError(400, 'INVALID_EMAIL', '请输入有效邮箱')
  const email = input.trim().toLowerCase()
  if (email.length > 254 || !/^[a-z0-9.!#$%&'*+\-/=?^_`{|}~]+@[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+$/.test(email)) throw new AuthError(400, 'INVALID_EMAIL', '请输入有效邮箱')
  return email
}
export const publicUser = (user: UserRow) => ({ id: user.id, email: user.email, role: user.role, ...(user.effective_tier?{membershipTier:user.effective_tier,membershipExpiresAt:user.effective_expiry??null}:user.card_premium_until&&user.card_premium_until>Date.now()?{membershipTier:'premium' as const,membershipExpiresAt:user.card_premium_until}:{membershipTier:user.membership_tier??'standard',membershipExpiresAt:user.membership_expires_at??null}), mfaEnabled: !!user.mfa_secret_ciphertext })
export interface AuthOptions { request?:Request; now?: () => number; sleep?: (ms: number) => Promise<void>; emailProvider?: EmailProvider; ip?: string; defer?: (job:Promise<unknown>)=>void }
export interface RegistrationInput { email: string; password: string; code: string; referral?:string; inviteCode?: string }
export function localAdminPasswordOnly(env:Env){
 return env.APP_ENV==='local'&&env.LOCAL_ADMIN_PASSWORD_ONLY==='1'
}
export interface LoginInput { email: string; password: string; admin?: boolean; totp?: string; emailCode?:string }
export interface ActiveSession { user: ReturnType<typeof publicUser>; row: UserRow; sessionId: string; csrfToken: string }
const sessionDuration = 7 * 86400000
const accepted = (retryAfter = 60) => ({ accepted: true, retryAfter })

export class AuthService {
  readonly repo: AuthRepository
  readonly now: () => number
  private readonly sleep: (ms: number) => Promise<void>
  constructor(readonly env: Env, private readonly options: AuthOptions = {}) {
    if (!env.SESSION_PEPPER || env.SESSION_PEPPER.length < 32) throw new AuthError(503, 'AUTH_NOT_READY', '账户服务尚未配置')
    this.repo = new AuthRepository(env.DB,localAdminPasswordOnly(env)); this.now = options.now ?? Date.now
    this.sleep = options.sleep ?? (ms => new Promise(resolve => setTimeout(resolve, ms)))
  }
  async throttle(scope: string, subject: string, maximum: number, window: number) {
    const count = await this.repo.rate(await digest(this.env.SESSION_PEPPER, `rate:${scope}`, subject), this.now(), window)
    if(count>maximum && scope.startsWith('login-')){
      const start=await this.env.DB.prepare('SELECT window_start FROM auth_rate_limits WHERE key_hash=?').bind(await digest(this.env.SESSION_PEPPER, 'rate:'+scope, subject)).first<number>('window_start')
      throw new AuthError(429,'RATE_LIMITED',scope==='login-ip'?'当前网络登录请求过于频繁':'动态码验证过于频繁',Math.max(1,Math.ceil(((start??this.now())+window-this.now())/1000)))
    }
    if (count > maximum) throw new AuthError(429, 'RATE_LIMITED', '操作过于频繁，请稍后重试', Math.ceil(window / 1000))
    return count
  }
  async requestCode(emailInput: string, purpose: 'register' | 'password_reset', inviteCode = '') {
    const email = normalizeEmail(emailInput)
    if (!this.options.emailProvider) throw new AuthError(503, 'EMAIL_NOT_READY', '邮件服务尚未启用')
    const limits = (await this.repo.setting('auth_limits', {})).value as Record<string, number>
    const interval = Math.max(60, Math.min(3600, Number(limits.sendIntervalSeconds) || 60))
    await this.throttle('mail-ip', this.options.ip || 'local', 10, 600000)
    let inviteId: string | null = null
    if (purpose === 'register' && (await this.repo.setting('registration_mode', 'invite_only')).value !== 'open') {
      const invite = await this.repo.invite(await digest(this.env.SESSION_PEPPER, inviteCode.startsWith('LGI.')?'invite-email:'+email:'invite', inviteCode), this.now())
      if (!invite) throw new AuthError(400, 'INVALID_INVITE', '邀请码无效、已过期或已用尽')
      inviteId = invite.id
    }
    await this.throttle('mail-email', email, 1, interval * 1000)
    const user=await this.repo.userByEmail(email)
    const issuedAt=this.now(),id=crypto.randomUUID()
    const job=this.deliverCode(email,purpose,inviteId,issuedAt,id,user)
    if(this.options.defer)this.options.defer(job.catch(()=>{console.warn('[AUTH_MAIL] delivery bookkeeping failed')}))
    else await job
    return accepted(interval)
  }
  private async deliverCode(email:string,purpose:'register'|'password_reset',inviteId:string|null,issuedAt:number,id:string,user:UserRow|null){
    if(purpose==='register'?!!user:!user||user.status!=='active')return
    const code=(await import('./crypto')).generateCode()
    const hash=await digest(this.env.SESSION_PEPPER,`code:${purpose}:${email}:${id}`,code)
    const issued=await this.env.DB.batch([
      this.env.DB.prepare(`INSERT INTO email_codes(id,email_normalized,purpose,invite_id,code_hash,expires_at,created_at,auth_version)
        SELECT ?,?,?,?,?,?,?,? WHERE (?='register' OR EXISTS(SELECT 1 FROM users WHERE id=? AND auth_version=? AND status='active')) AND NOT EXISTS(SELECT 1 FROM email_codes WHERE email_normalized=? AND purpose=? AND created_at>?)`)
        .bind(id,email,purpose,inviteId,hash,issuedAt+(this.env.MAIL_POLICY?.codeMinutes??5)*60000,issuedAt,purpose==='password_reset'?user!.auth_version:null,purpose,user?.id??null,user?.auth_version??null,email,purpose,issuedAt),
      this.env.DB.prepare(`UPDATE email_codes SET consumed_at=? WHERE email_normalized=? AND purpose=? AND created_at<?
        AND consumed_at IS NULL AND EXISTS(SELECT 1 FROM email_codes WHERE id=?)`).bind(this.now(),email,purpose,issuedAt,id),
    ])
    if(issued[0].meta.changes!==1)return
    let result:{accepted:boolean;providerMessageId?:string}
    try{result=await this.options.emailProvider!.sendVerificationCode({email,code,purpose,expiresInMinutes:this.env.MAIL_POLICY?.codeMinutes??5})}catch{result={accepted:false}}
    const now=this.now()
    await this.env.DB.prepare('INSERT INTO email_events(id,email_hash,purpose,status,provider_message_id,created_at,expires_at) VALUES(?,?,?,?,?,?,?)')
      .bind(crypto.randomUUID(),await digest(this.env.SESSION_PEPPER,'email-log',email),purpose,result.accepted?'accepted':'failed',result.providerMessageId??null,now,now+30*86400000).run()
    if(result.accepted)await this.env.DB.prepare(`UPDATE email_codes SET delivered_at=? WHERE id=? AND consumed_at IS NULL AND expires_at>?
      AND NOT EXISTS(SELECT 1 FROM email_codes WHERE email_normalized=? AND purpose=? AND created_at>?)`)
      .bind(now,id,now,email,purpose,issuedAt).run()
  }
  private async checkCode(email: string, purpose: 'register' | 'password_reset', supplied: string) {
    if (typeof supplied !== 'string' || !/^\d{6}$/.test(supplied)) throw invalidCode()
    const row = await this.repo.attemptCode(email, purpose, this.now())
    if (!row || !equal(row.code_hash, await digest(this.env.SESSION_PEPPER, `code:${purpose}:${email}:${row.id}`, supplied))) throw invalidCode()
    return row
  }
  private async token() {
    const token = randomToken()
    return { token, tokenHash: await digest(this.env.SESSION_PEPPER, 'session', token), csrfToken: await digest(this.env.SESSION_PEPPER, 'csrf', token) }
  }
  async register(input: RegistrationInput) {
    const email = normalizeEmail(input.email)
    if (!validPassword(input.password)) throw new AuthError(400, 'INVALID_PASSWORD', '密码长度应为 8–20 个字符')
    await this.throttle('register-ip', this.options.ip || 'local', 20, 600000)
    const code = await this.checkCode(email, 'register', input.code)
    const mode = (await this.repo.setting('registration_mode', 'invite_only')).value
    const invite = input.inviteCode ? await this.repo.invite(await digest(this.env.SESSION_PEPPER, input.inviteCode.startsWith('LGI.')?'invite-email:'+email:'invite', input.inviteCode), this.now()) : null
    if (mode !== 'open' && (!invite || invite.id !== code.invite_id)) throw new AuthError(400, 'INVALID_INVITE', '邀请码无效、已过期或已用尽')
    const passwordHash = await hashPassword(input.password), id = crypto.randomUUID(), credentials = await this.token(), now = this.now()
    const referral=input.referral?.trim().toUpperCase()
    if(referral&&!await this.env.DB.prepare(`SELECT 1 FROM member_profiles p JOIN users u ON u.id=p.user_id WHERE p.code=? AND u.status='active'
     AND (SELECT config->>'enabled' FROM campaign_rules ORDER BY version DESC LIMIT 1)=1`).bind(referral).first())
      throw new AuthError(400,'INVALID_REFERRAL','推广码不可用，请核对后重试或清空推广码继续注册')
    const success = await this.repo.register({referral,device:await loginContext(this.env,this.options.request,id), id, email, passwordHash, code, inviteId: code.invite_id, now, sessionId: crypto.randomUUID(), tokenHash: credentials.tokenHash, expires: now + sessionDuration })
    if (!success) throw new AuthError(400, 'REGISTRATION_FAILED', '注册未完成，请检查验证码与邀请码或前往登录')
    const trustCookie=this.options.request&&(this.env.MAIL_POLICY?.deviceEmail??this.env.EMAIL_MODE==='cloudflare')
      ?(await browserProof(this,this.options.request,{id,auth_version:1})).trustCookie:undefined
    return { trustCookie,user: { id, email, role: 'user' as const, membershipTier:'basic' as const, mfaEnabled: false }, token: credentials.token, csrfToken: credentials.csrfToken, expires: now + sessionDuration }
  }
  async login(input: LoginInput) {
    const email = normalizeEmail(input.email)
    await this.throttle('login-ip', this.options.ip || 'local', 50, 900000)
    const key = await digest(this.env.SESSION_PEPPER,'rate:password-errors',email)
    const window = 900000
    const lock = await this.env.DB.prepare('SELECT count,window_start FROM auth_rate_limits WHERE key_hash=? AND window_start>?').bind(key,this.now()-window).first<{count:number;window_start:number}>()
    const locked = (start:number) => new AuthError(429,'PASSWORD_LOCKED','密码连续错误次数过多',Math.max(1,Math.ceil((start+window-this.now())/1000)))
    if(lock && lock.count>=10) throw locked(lock.window_start)
    const attempt = (lock?.count??0)+1
    await this.sleep(Math.min(800, (attempt - 1) * 100))
    const user = await this.repo.userByEmail(email)
    // Always run the same KDF for syntactically valid passwords, including absent accounts.
    const candidate = user?.password_hash ?? '$argon2id$v=19$m=19456,t=2,p=1$AAAAAAAAAAAAAAAAAAAAAA$AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA'
    const valid = await verifyPassword(input.password, candidate)
    if(!valid || !user){
      const at=this.now()
      const failure=await this.env.DB.prepare(`INSERT INTO auth_rate_limits(key_hash,window_start,count) VALUES(?,?,1)
        ON CONFLICT(key_hash) DO UPDATE SET count=CASE WHEN excluded.window_start-window_start>=900000 THEN 1 ELSE min(count+1,10) END,
        window_start=CASE WHEN excluded.window_start-window_start>=900000 OR count=9 THEN excluded.window_start ELSE window_start END
        RETURNING count,window_start`).bind(key,at).first<{count:number;window_start:number}>()
      if(failure && failure.count>=10)throw locked(failure.window_start)
      throw invalidCredentials()
    }
    if(user?.role==='admin'&&this.env.APP_ENV==='production'&&(this.env as Env & {ACCESS_VERIFIED_OWNER?:string}).ACCESS_VERIFIED_OWNER!==email)throw invalidCredentials()
    if (!user || !valid || user.status !== 'active' || !user.email_verified_at || input.admin && user.role !== 'admin') throw invalidCredentials()
    let counter: number | null = null
    const emailCheck=this.options.request?await deviceEmail(this,this.options.request,user,input.emailCode??'',this.options.emailProvider):{}
    if ((user.role==='admin'&&!localAdminPasswordOnly(this.env))||user.mfa_secret_ciphertext) {
      if(!input.totp&&this.options.request&&user.mfa_secret_ciphertext)throw new AuthError(428,'LOGIN_TOTP','请输入身份验证器中的 6 位动态码')
      if (!user.mfa_secret_ciphertext) throw invalidCredentials()
      await this.throttle('login-mfa',email,10,900000)
      let seed: string
      try { seed = await unseal(this.env.MFA_ENCRYPTION_KEY, user.id, user.mfa_secret_ciphertext) } catch { throw invalidCredentials() }
      counter = await verifyTotp(seed, input.totp || '', this.now(), user.mfa_last_counter)
      if (counter === null) throw invalidCredentials()
    }
    const credentials = await this.token(), now = this.now()
    if (!await this.repo.login(user, crypto.randomUUID(), credentials.tokenHash, now + sessionDuration, now, counter,await loginContext(this.env,this.options.request,user.id),emailCheck.challenge,key,await digest(this.env.SESSION_PEPPER,'rate:login-mfa',email))) throw invalidCredentials()
    return { trustCookie:emailCheck.trustCookie,user: publicUser(user), token: credentials.token, csrfToken: credentials.csrfToken, expires: now + sessionDuration }
  }
  async session(token: string): Promise<ActiveSession | null> {
    if (!/^[A-Za-z0-9_-]{43}$/.test(token)) return null
    const row = await this.repo.session(await digest(this.env.SESSION_PEPPER, 'session', token), this.now())
    if(row?.role==='admin'&&this.env.APP_ENV==='production'&&(this.env as Env & {ACCESS_VERIFIED_OWNER?:string}).ACCESS_VERIFIED_OWNER!==row.email.trim().toLowerCase())return null
    return row ? { user: publicUser(row), row, sessionId: row.session_id, csrfToken: await digest(this.env.SESSION_PEPPER, 'csrf', token) } : null
  }
  async resetPassword(input: { email: string; code: string; password: string }) {
    const email = normalizeEmail(input.email)
    if (!validPassword(input.password)) throw new AuthError(400, 'INVALID_PASSWORD', '密码长度应为 8–20 个字符')
    await this.throttle('reset-ip', this.options.ip || 'local', 20, 600000)
    const code = await this.checkCode(email, 'password_reset', input.code), user = await this.repo.userByEmail(email)
    if (!user || !await this.repo.reset(user, code, await hashPassword(input.password), this.now())) throw invalidCode()
    return { updated: true }
  }
  async changePassword(session: ActiveSession, current: string, next: string) {
    await this.throttle('password-change', session.user.id, 5, 900000)
    if (!await verifyPassword(current, session.row.password_hash)) throw invalidCredentials()
    if (!validPassword(next)) throw new AuthError(400, 'INVALID_PASSWORD', '密码长度应为 8–20 个字符')
    if (!await this.repo.changePassword(session.row, await hashPassword(next), this.now(),session.sessionId)) throw new AuthError(409, 'AUTH_CHANGED', '账户信息已更新，请重新登录')
    return { updated: true }
  }
}

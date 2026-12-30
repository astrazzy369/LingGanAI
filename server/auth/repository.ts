import {recordDevice,type LoginContext} from './devices'
import type { D1Database } from '@cloudflare/workers-types'
import {databaseNowMs} from '../http/sql-time'

// Reused at the commit boundary; an earlier HTTP authentication check is insufficient.
export function validSessionSql(admin=false){return `EXISTS(SELECT 1 FROM sessions s JOIN users u ON u.id=s.user_id
 WHERE s.id=? AND u.id=? AND s.revoked_at IS NULL AND s.expires_at>MAX(?,${databaseNowMs}) AND s.auth_version=u.auth_version
 AND u.status='active' AND u.email_verified_at IS NOT NULL
 AND ((u.role!='admin' AND u.mfa_secret_ciphertext IS NULL) OR (s.mfa_verified=1 AND u.mfa_secret_ciphertext IS NOT NULL) OR (u.role='admin' AND s.mfa_verified=0 AND s.id GLOB 'dev-password:*')) ${admin?"AND u.role='admin'":''})`}

export interface UserRow {
  blocked_modules_json?:string
  effective_tier?:import('../../shared/membership').MembershipTier
  effective_expiry?:number|null
  membership_tier:import('../../shared/membership').MembershipTier
  card_premium_until?:number|null
  membership_expires_at?:number|null
  id: string; email: string; password_hash: string; role: 'user' | 'admin'; status: string
  email_verified_at: number | null; auth_version: number; mfa_secret_ciphertext: string | null; mfa_last_counter: number
}
export interface CodeRow {
  id: string; email_normalized: string; purpose: string; code_hash: string; invite_id: string | null
  expires_at: number; attempts: number; max_attempts: number; auth_version: number|null
}
export class AuthRepository {
  constructor(readonly db: D1Database, private readonly localPasswordOnly=false) {}
  userByEmail(email: string) { return this.db.prepare('SELECT u.*,m.membership_tier effective_tier,m.membership_expires_at effective_expiry FROM users u JOIN member_access m ON m.id=u.id WHERE u.email=?').bind(email).first<UserRow>() }
  async setting(key: string, fallback: unknown): Promise<{ value: unknown; version: number }> {
    const row = await this.db.prepare('SELECT value_json,version FROM system_settings WHERE key=?').bind(key).first<{ value_json: string; version: number }>()
    return row ? { value: JSON.parse(row.value_json), version: row.version } : { value: fallback, version: 0 }
  }
  invite(hash: string, now: number) {
    return this.db.prepare('SELECT id FROM invite_codes WHERE code_hash=? AND revoked_at IS NULL AND expires_at>? AND used_count<max_uses').bind(hash, now).first<{ id: string }>()
  }
  async rate(key: string, now: number, window: number): Promise<number> {
    const row = await this.db.prepare(`INSERT INTO auth_rate_limits(key_hash,window_start,count) VALUES(?,?,1)
      ON CONFLICT(key_hash) DO UPDATE SET count=CASE WHEN ?-window_start>=? THEN 1 ELSE count+1 END,
      window_start=CASE WHEN ?-window_start>=? THEN ? ELSE window_start END RETURNING count`).bind(key, now, now, window, now, window, now).first<{ count: number }>()
    return row!.count
  }
  async attemptCode(email: string, purpose: string, now: number) {
    return this.db.prepare(`UPDATE email_codes SET attempts=attempts+1 WHERE id=(SELECT id FROM email_codes
      WHERE email_normalized=? AND purpose=? AND delivered_at IS NOT NULL AND consumed_at IS NULL
      ORDER BY created_at DESC,id DESC LIMIT 1) AND consumed_at IS NULL AND expires_at>? AND attempts<max_attempts RETURNING *`)
      .bind(email, purpose, now).first<CodeRow>()
  }
  async register(input: { referral?:string;id: string; email: string; passwordHash: string; code: CodeRow; inviteId: string | null; now: number; sessionId: string; tokenHash: string; expires: number; device?:LoginContext }) {
    const event=crypto.randomUUID()
    const x = input
    const result = await this.db.batch([
      this.db.prepare(`INSERT INTO users(member_plan,id,email,password_hash,email_verified_at,created_at,updated_at)
        SELECT 'basic',?,?,?,?,?,? WHERE NOT EXISTS(SELECT 1 FROM users WHERE email=?)
        AND EXISTS(SELECT 1 FROM email_codes WHERE id=? AND email_normalized=? AND purpose='register' AND invite_id IS ?
          AND code_hash=? AND consumed_at IS NULL AND delivered_at IS NOT NULL AND attempts<=max_attempts AND expires_at>?)
        AND (COALESCE((SELECT json_extract(value_json,'$') FROM system_settings WHERE key='registration_mode'),'invite_only')='open'
          OR EXISTS(SELECT 1 FROM invite_codes WHERE id=? AND used_count<max_uses AND revoked_at IS NULL AND expires_at>?))`)
        .bind(x.id, x.email, x.passwordHash, x.now, x.now, x.now, x.email, x.code.id, x.email, x.inviteId, x.code.code_hash, x.now, x.inviteId, x.now),
      ...(x.referral?[this.db.prepare(`INSERT INTO referral_links(buyer,owner,joined)
       SELECT ?,p.user_id,? FROM member_profiles p JOIN users u ON u.id=p.user_id
       WHERE changes()=1 AND p.code=? AND u.status='active' AND p.user_id<>?
       AND (SELECT config->>'enabled' FROM campaign_rules ORDER BY version DESC LIMIT 1)=1`).bind(x.id,x.now,x.referral,x.id)]:[]),
      this.auditStatement(x.id,'registered',x.now,event),
      this.db.prepare("UPDATE invite_codes SET used_count=used_count+1 WHERE id=? AND EXISTS(SELECT 1 FROM users WHERE id=?) AND COALESCE((SELECT json_extract(value_json,'$') FROM system_settings WHERE key='registration_mode'),'invite_only')!='open'").bind(x.inviteId, x.id),
      this.db.prepare('INSERT INTO invite_redemptions(user_id,invite_id,redeemed_at) SELECT ?,?,? WHERE changes()=1').bind(x.id,x.inviteId,x.now),
      this.db.prepare('UPDATE email_codes SET consumed_at=? WHERE id=? AND EXISTS(SELECT 1 FROM users WHERE id=?)').bind(x.now, x.code.id, x.id),
      this.db.prepare('INSERT INTO sessions(id,user_id,token_hash,auth_version,created_at,expires_at) SELECT ?,?,?,1,?,? WHERE EXISTS(SELECT 1 FROM users WHERE id=?)')
        .bind(x.sessionId, x.id, x.tokenHash, x.now, x.expires, x.id),
      ...recordDevice(this.db,x.device,x.id,x.sessionId,event,x.now),
      // Allocate with registration, including invite signups. Retry a random number collision inside the transaction.
      ...['INSERT OR IGNORE','INSERT'].map(op=>this.db.prepare(`${op} INTO member_profiles(user_id)
        SELECT id FROM users WHERE id=? AND NOT EXISTS(SELECT 1 FROM member_profiles WHERE user_id=?)`).bind(x.id,x.id)),
    ])
    return result[0].meta.changes === 1
  }
  async login(user: UserRow, sessionId: string, tokenHash: string, expires: number, now: number, mfaCounter: number | null,device?:LoginContext,challenge?:string,passwordKey?:string,mfaKey?:string) {
    const local=this.localPasswordOnly&&user.role==='admin'&&!user.mfa_secret_ciphertext&&mfaCounter===null
    if(local)sessionId='dev-password:'+sessionId
    const event=crypto.randomUUID()
    const result = await this.db.batch([
      this.db.prepare(`INSERT INTO sessions(id,user_id,token_hash,auth_version,created_at,expires_at,mfa_verified)
        SELECT ?,id,?,auth_version,?,?,${mfaCounter===null?0:1} FROM users WHERE id=? AND password_hash=? AND auth_version=? AND status='active'
        AND email_verified_at IS NOT NULL AND ((role!='admin' AND mfa_secret_ciphertext IS NULL) OR (mfa_secret_ciphertext IS NOT NULL AND mfa_last_counter<?) ${local?"OR (role='admin' AND mfa_secret_ciphertext IS NULL)":""})
        AND (? IS NULL OR EXISTS(SELECT 1 FROM login_email_challenges c WHERE c.id=? AND c.user_id=users.id AND c.auth_version=users.auth_version AND delivered=1 AND consumed_at IS NULL AND attempts<=5 AND expires_at>?))`)
        .bind(sessionId, tokenHash, now, expires, user.id, user.password_hash, user.auth_version, mfaCounter ?? -1,challenge??null,challenge??null,now),
      this.auditStatement(user.id,'login',now,event),
      ...recordDevice(this.db,device,user.id,sessionId,event,now),
      this.db.prepare(`UPDATE users SET last_login_at=?,mfa_last_counter=CASE WHEN mfa_secret_ciphertext IS NOT NULL THEN coalesce(?,mfa_last_counter) ELSE mfa_last_counter END
        WHERE id=? AND EXISTS(SELECT 1 FROM sessions WHERE id=?)`).bind(now, mfaCounter, user.id, sessionId),
      ...(passwordKey?[this.db.prepare('DELETE FROM auth_rate_limits WHERE key_hash IN (?,?) AND EXISTS(SELECT 1 FROM sessions WHERE id=? AND user_id=?)').bind(passwordKey,mfaKey??passwordKey,sessionId,user.id)]:[]),
      ...(challenge?[this.db.prepare('UPDATE login_email_challenges SET consumed_at=? WHERE id=? AND EXISTS(SELECT 1 FROM sessions WHERE id=? AND user_id=?)').bind(now,challenge,sessionId,user.id)]:[]),
    ])
    return result[0].meta.changes === 1
  }
  session(hash: string, now: number) {
    return this.db.prepare(`SELECT u.*,m.membership_tier effective_tier,m.membership_expires_at effective_expiry,s.id AS session_id FROM sessions s JOIN users u ON u.id=s.user_id JOIN member_access m ON m.id=u.id
      WHERE ${this.localPasswordOnly?'1':"s.id NOT GLOB 'dev-password:*'"} AND s.token_hash=? AND s.revoked_at IS NULL AND s.expires_at>? AND s.auth_version=u.auth_version
      AND u.status='active' AND u.email_verified_at IS NOT NULL
      AND ((u.role!='admin' AND u.mfa_secret_ciphertext IS NULL) OR (s.mfa_verified=1 AND u.mfa_secret_ciphertext IS NOT NULL) OR (u.role='admin' AND s.mfa_verified=0 AND s.id GLOB 'dev-password:*'))`).bind(hash, now).first<UserRow & { session_id: string }>()
  }
  async reset(user: UserRow, code: CodeRow, passwordHash: string, now: number) {
    const result = await this.db.batch([
      this.db.prepare(`UPDATE users SET password_hash=?,auth_version=auth_version+1,updated_at=? WHERE id=? AND status='active' AND auth_version=?
        AND EXISTS(SELECT 1 FROM email_codes WHERE id=? AND email_normalized=users.email AND purpose='password_reset'
          AND auth_version=users.auth_version AND consumed_at IS NULL AND delivered_at IS NOT NULL AND code_hash=? AND expires_at>? AND attempts<=max_attempts)`)
        .bind(passwordHash, now, user.id, user.auth_version, code.id, code.code_hash, now),
      this.auditStatement(user.id,'password_reset',now),
      this.consumeResetCodes(user,passwordHash,now),
      this.db.prepare('UPDATE sessions SET revoked_at=? WHERE user_id=? AND EXISTS(SELECT 1 FROM users WHERE id=? AND password_hash=?)').bind(now, user.id, user.id, passwordHash),
    ])
    return result[0].meta.changes === 1
  }
  async changePassword(user: UserRow, passwordHash: string, now: number, sessionId:string) {
    const result = await this.db.batch([
      this.db.prepare(`UPDATE users SET password_hash=?,auth_version=auth_version+1,updated_at=? WHERE id=? AND auth_version=? AND password_hash=? AND status='active' AND ${validSessionSql()}`)
        .bind(passwordHash, now, user.id, user.auth_version, user.password_hash,sessionId,user.id,now),
      this.auditStatement(user.id,'password_changed',now),
      this.consumeResetCodes(user,passwordHash,now),
      this.db.prepare('UPDATE sessions SET revoked_at=? WHERE user_id=? AND EXISTS(SELECT 1 FROM users WHERE id=? AND password_hash=?)').bind(now, user.id, user.id, passwordHash),
    ])
    return result[0].meta.changes === 1
  }
  private consumeResetCodes(user:UserRow,passwordHash:string,now:number){return this.db.prepare("UPDATE email_codes SET consumed_at=? WHERE email_normalized=? AND purpose='password_reset' AND consumed_at IS NULL AND EXISTS(SELECT 1 FROM users WHERE id=? AND auth_version=? AND password_hash=?)").bind(now,user.email,user.id,user.auth_version+1,passwordHash)}
  private auditStatement(userId:string,event:string,now:number,id:string=crypto.randomUUID()){
    return this.db.prepare('INSERT INTO auth_events(id,user_id,event,created_at,expires_at) SELECT ?,?,?,?,? WHERE changes()=1')
      .bind(id,userId,event,now,now+30*86400000)
  }
}

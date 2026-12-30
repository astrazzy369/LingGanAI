import type { D1Database } from '@cloudflare/workers-types'
export async function cleanupAccounts(db:D1Database,now=Date.now()):Promise<void>{
 await db.batch([
  db.prepare('DELETE FROM sessions WHERE expires_at<=?').bind(now),
  db.prepare('DELETE FROM email_codes WHERE expires_at<=?').bind(now),
  db.prepare('DELETE FROM auth_rate_limits WHERE window_start<?').bind(now-86400000),
  ...['login_email_challenges','mfa_enrollments','email_events','auth_events','admin_audit_logs','login_devices','account_alerts','admin_confirmations','admin_changes'].map(table=>db.prepare(`DELETE FROM ${table} WHERE expires_at<=?`).bind(now)),
 ])
}

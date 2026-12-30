import type { Env } from '../../src/worker/env'
import type { MailStatus } from '../../src/shared/mail-service'
import type { ActiveSession } from '../auth/service'
import { AuthError } from '../auth/errors'
import { validSessionSql } from '../auth/repository'
import { digest } from '../auth/crypto'
import { waitMs } from '../providers/runtime'
import { loadMail, configuredEnv, readiness, ready, parseConfig, type MailRecord } from '../email/settings'

const day = 86400000
const conflict = () => new AuthError(409,'VERSION_CONFLICT','邮件配置已更新，请重新读取后核对')
function tested(record: MailRecord, admin: string) {
  return record.test?.status === 'accepted' && record.test.admin === admin && record.test.at > Date.now()-day
}
export async function mailService(env: Env, session: ActiveSession): Promise<MailStatus> {
  const {record,version} = await loadMail(env)
  const {draft,active,test,retryAt} = record
  return {
    version,draft,active,retryAt,...readiness(env),
    mode:active?.provider ?? env.EMAIL_MODE ?? 'disabled',sender:active?.from ?? env.EMAIL_FROM ?? '',
    test:test ? {at:test.at,status:test.status} : null,
    canPublish:ready(env,draft) && tested(record,session.user.id)
  }
}

async function commit(env: Env, session: ActiveSession, version: number, record: MailRecord, action: string, changingChannel = false) {
  const {DB:db} = env, now = Date.now(), {from,...policy} = record.draft
  const args = [session.sessionId,session.user.id,now]
  const value = JSON.stringify(record)
  const write = version === 0 ?
    db.prepare(`INSERT INTO system_settings(key,value_json,version,created_at,updated_at)
      SELECT 'mail_service',?,1,?,? WHERE ${validSessionSql(true)} ON CONFLICT(key) DO NOTHING`).bind(value,now,now,...args) :
    db.prepare(`UPDATE system_settings SET value_json=?,version=version+1,updated_at=?
      WHERE key='mail_service' AND version=? AND ${validSessionSql(true)}`).bind(value,now,version,...args)
  // A previous channel's opt-ins must not come back into effect when switching providers again.
  const [result] = await db.batch([
    write,
    db.prepare(`INSERT INTO admin_audit_logs(id,admin_user_id,action,target_id,metadata_json,created_at,expires_at)
      SELECT ?,?,?,'mail_service',?,?,? WHERE changes()=1`)
      .bind(crypto.randomUUID(),session.user.id,'mail_service_'+action,JSON.stringify(policy),now,now+180*day),
    ...(changingChannel ? [db.prepare(`UPDATE alert_mail_policy SET channel='off',login_since=NULL,usage_since=NULL,
      cost_since=NULL,version=version+1 WHERE id=1 AND changes()=1`)] : [])
  ])
  if (result.meta.changes !== 1) throw conflict()
}

export async function changeMail(env: Env, session: ActiveSession, body: Record<string,unknown>, action:'save'|'test'|'publish') {
  const {version,record} = await loadMail(env)
  if (body.version !== version) throw conflict()
  const now = Date.now()
  if (action === 'save') {
    const draft = parseConfig(body.draft)
    if (draft.provider !== record.draft.provider || draft.from !== record.draft.from) record.test = null
    record.draft = draft
    await commit(env,session,version,record,action)
  } else {
    const draft = parseConfig(record.draft)
    if (!version || !ready(env,draft)) throw new AuthError(409,'EMAIL_NOT_READY','请先保存草稿并配置发信通道和已验证的发件域名')
    if (action === 'publish') {
      if (!tested(record,session.user.id) || body.received !== true)
        throw new AuthError(409,'MAIL_TEST_REQUIRED','请用当前管理员账号测试，并确认已在邮箱收到测试邮件')
      const switching = draft.provider !== (record.active?.provider ?? env.EMAIL_MODE)
      record.active = draft
      await commit(env,session,version,record,action,switching)
    } else {
      if (now < record.retryAt) throw new AuthError(429,'MAIL_TEST_LIMIT','请稍后再发送测试邮件',Math.ceil((record.retryAt-now)/1000))
      const target = session.user.email
      const channel = configuredEnv(env,draft)
      const timeout = await waitMs(env,'mail')
      // Reserve the version before reaching the network. Only the requesting admin can receive this message.
      record.retryAt = now+60000
      record.test = {at:now,admin:session.user.id,status:'pending'}
      await commit(env,session,version,record,action)
      const text = '这是一封灵感AI 邮件服务测试邮件。收到此邮件后，请返回管理后台确认收件。测试不会修改当前发信配置。'
      let timer: ReturnType<typeof setTimeout> | undefined
      let accepted = false
      try {
        const result = await Promise.race([
          channel.EMAIL!.send({from:draft.from,to:target,subject:'【灵感AI】邮件服务测试',text,html:'<p>'+text+'</p>'}),
          new Promise<never>((_,reject)=>{timer=setTimeout(()=>reject(new Error('MAIL_TIMEOUT')),timeout)})
        ])
        accepted = !!result.messageId
      } catch { /* No resubmission, recipient or raw upstream errors in logs. */ }
      finally { clearTimeout(timer) }
      const at = Date.now()
      record.test.status = accepted ? 'accepted' : 'unknown'
      await env.DB.batch([
        env.DB.prepare(`INSERT INTO email_events(id,email_hash,purpose,status,created_at,expires_at)
          VALUES(?,?,'service_test',?,?,?)`).bind(crypto.randomUUID(),await digest(env.SESSION_PEPPER,'email-log',target),accepted?'accepted':'failed',at,at+30*day),
        env.DB.prepare(`UPDATE system_settings SET value_json=?,version=version+1,updated_at=?
          WHERE key='mail_service' AND version=?`).bind(JSON.stringify(record),at,version+1)
      ])
    }
  }
  return mailService(env,session)
}

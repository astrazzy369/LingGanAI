import {protectMail} from './recipient'
import type { Env } from '../../src/worker/env'
import { mailDefaults, type MailConfig, type MailStatus } from '../../src/shared/mail-service'
import { AuthError } from '../auth/errors'
import { waitMs } from '../providers/runtime'

export interface MailRecord {
  draft: MailConfig
  active: MailConfig | null
  test: (NonNullable<MailStatus['test']> & { admin: string }) | null
  retryAt: number
}

export function parseConfig(input: unknown): MailConfig {
  const c = input as MailConfig
  if (!c || !['cloudflare','resend','tencent'].includes(c.provider) || typeof c.from !== 'string' ||
      typeof c.deviceEmail !== 'boolean' || !Number.isSafeInteger(c.codeMinutes) ||
      c.codeMinutes < 1 || c.codeMinutes > 30 || !Number.isSafeInteger(c.deviceMemoryDays) ||
      c.deviceMemoryDays < 1 || c.deviceMemoryDays > 90)
    throw new AuthError(400,'INVALID_SETTING','验证码有效期应为 1–30 分钟，设备记忆应为 1–90 天，请填写整数')
  const from = c.from.trim()
  if (from && (from.length > 254 || !/^[a-z0-9_+%-]+(?:\.[a-z0-9_+%-]+)*@(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,63}$/i.test(from)))
    throw new AuthError(400,'INVALID_SETTING','请填写有效的发件邮箱')
  return {provider:c.provider,from,codeMinutes:c.codeMinutes,deviceEmail:c.deviceEmail,deviceMemoryDays:c.deviceMemoryDays}
}

export async function loadMail(env: Env) {
  const row = await env.DB.prepare("SELECT version,value_json FROM system_settings WHERE key='mail_service'")
    .first<{version:number;value_json:string}>()
  const record: MailRecord = row ? JSON.parse(row.value_json) :
    {draft:{...mailDefaults,from:env.EMAIL_FROM ?? ''},active:null,test:null,retryAt:0}
  return {record,version:row?.version ?? 0}
}

export function readiness(env: Env) {
  const verifiedDomain = env.EMAIL_DOMAIN_VERIFIED === 'true' ? env.EMAIL_FROM?.split('@')[1]?.toLowerCase() ?? '' : ''
  return {verifiedDomain,sesBudget:env.SES_BUDGET?.(),bindings:{tencent:env.EMAIL_MODE==='tencent'&&!!env.EMAIL?.send,cloudflare:env.EMAIL_MODE!=='tencent'&&!!env.EMAIL?.send,resend:!!env.RESEND_API_KEY?.trim()}}
}
export function ready(env: Env, config: MailConfig) {
  const {verifiedDomain,bindings} = readiness(env)
  return (config.provider!=='tencent'||config.from===env.EMAIL_FROM) && !!verifiedDomain && bindings[config.provider] && config.from.split('@')[1]?.toLowerCase() === verifiedDomain
}

// Bind the chosen transport to this request only. Do not mutate the worker's shared bindings.
export function configuredEnv(env: Env, config: MailConfig): Env {
  const binding: Env['EMAIL'] = !ready(env,config) ? undefined : config.provider !== 'resend' ? env.EMAIL : {
    async send({from,to,subject,text,html}) {
      const response = await fetch('https://api.resend.com/emails',{
        method:'POST',redirect:'error',headers:{Authorization:'Bearer '+env.RESEND_API_KEY!.trim(),'Content-Type':'application/json'},
        body:JSON.stringify({from,to:[to],subject,text,html}),signal:AbortSignal.timeout(await waitMs(env,'mail'))
      })
      if (!response.ok) throw new Error('MAIL_NOT_ACCEPTED')
      const {id} = await response.json() as {id?:string}
      if (!id || typeof id !== 'string') throw new Error('MAIL_NOT_ACCEPTED')
      return {messageId:id}
    }
  }
  return protectMail({...env,MAIL_POLICY:config,EMAIL_MODE:config.provider,EMAIL_FROM:config.from,EMAIL:binding})
}
export async function resolveMailEnv(env: Env): Promise<Env> {
  if (env.MAIL_POLICY) return protectMail(env)
  const {record} = await loadMail(env)
  return record.active ? configuredEnv(env,parseConfig(record.active)) : protectMail(env)
}

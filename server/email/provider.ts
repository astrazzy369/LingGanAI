import {protectMail} from './recipient'
import type { Env } from '../../src/worker/env'
import { AuthError } from '../auth/errors'

export interface VerificationMail { email: string; code: string; purpose: 'register' | 'password_reset' | 'device_login'; expiresInMinutes: number }
export interface EmailProvider { sendVerificationCode(input: VerificationMail): Promise<{ accepted: boolean; providerMessageId?: string }> }
export function isLocalHost(host: string) { return ['127.0.0.1', 'localhost', '[::1]'].includes(host) }
export function verificationTemplate(input: VerificationMail) {
  const action = input.purpose === 'register' ? '注册灵感AI' : input.purpose==='device_login'?'灵感AI 新设备登录':'重置灵感AI 密码'
  return { subject: `${action}验证码`, text: `你的验证码是 ${input.code}，${input.expiresInMinutes} 分钟内有效。如非本人操作，请忽略。`, html: `<h1>${action}</h1><p>你的验证码是 <strong>${input.code}</strong>，${input.expiresInMinutes} 分钟内有效。</p><p>如非本人操作，请忽略。</p>` }
}
export class CloudflareEmailProvider implements EmailProvider {
  constructor(private readonly binding: NonNullable<Env['EMAIL']>, private readonly from: string) {}
  async sendVerificationCode(input: VerificationMail) {
    const result = await this.binding.send({ from: this.from, to: input.email, ...verificationTemplate(input) })
    return { accepted: true, providerMessageId: result.messageId }
  }
}
export function emailProvider(env: Env, hostname: string): EmailProvider {
  if (env.APP_ENV === 'local' && env.EMAIL_MODE === 'console' && isLocalHost(hostname)) {
    return { async sendVerificationCode(input) {
      if(env.COMMUNITY_VERIFICATION){
        const result=await env.COMMUNITY_VERIFICATION.fetch(new Request('http://verification.internal/code',{method:'POST',body:JSON.stringify(input)}))
        if(!result.ok)throw new AuthError(503,'EMAIL_UNAVAILABLE','本机验证码暂不可用')
        return {accepted:true}
      }
      console.log(`[LOCAL VERIFICATION] ${input.purpose} ${input.email}: ${input.code} (${input.expiresInMinutes} minutes)`)
      return { accepted: true }
    } }
  }
  if ((env.EMAIL_MODE === 'cloudflare'||env.EMAIL_MODE === 'resend'||env.EMAIL_MODE === 'tencent') && env.EMAIL && env.EMAIL_FROM && env.EMAIL_DOMAIN_VERIFIED === 'true') return new CloudflareEmailProvider(protectMail(env).EMAIL!, env.EMAIL_FROM)
  throw new AuthError(503, 'EMAIL_NOT_READY', '邮件服务尚未启用，请稍后再试')
}

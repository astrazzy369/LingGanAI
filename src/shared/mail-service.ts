export type MailVendor = 'cloudflare' | 'resend' | 'tencent'
export interface MailConfig {
  provider: MailVendor
  from: string
  codeMinutes: number
  deviceEmail: boolean
  deviceMemoryDays: number
}
export interface MailStatus {
  version: number
  draft: MailConfig
  active: MailConfig | null
  mode: string
  sender: string
  verifiedDomain: string
  sesBudget?: {used:number;ceiling:number;enabled:boolean;reported:number;outside:number;remaining:number;safe:number;ok:number;stale:boolean;failed:number;cert:null|{at:number;valid:boolean;items:{name:string;expires:number}[]}}
  bindings: Record<MailVendor, boolean>
  test: { at: number; status: 'pending' | 'accepted' | 'unknown' } | null
  canPublish: boolean
  retryAt: number
}
export const vendorNames = { cloudflare: 'Cloudflare', resend: 'Resend', tencent: '腾讯云 SES' }
export const mailDefaults: MailConfig = {
  provider: 'cloudflare', from: '', codeMinutes: 5, deviceEmail: true, deviceMemoryDays: 30
}

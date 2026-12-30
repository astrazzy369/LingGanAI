import { metricKeys, type Metric, type Metrics, type Note } from '../../../shared/xhs-selection'

export function normalizeMetric(input: unknown): Metric {
  const raw = typeof input === 'string' || typeof input === 'number' ? String(input) : null
  const unknown: Metric = { raw, value: null, precision: 'unknown' }
  if (raw == null) return unknown
  const clean = raw.trim().replace(/,/g, '')
  const m = /^(约)?(\d+(?:\.\d+)?)([wW万千亿kK]?)(\+)?$/.exec(clean)
  if (!m) return unknown
  const factor = ({w:10000,万:10000,千:1000,k:1000,亿:100000000} as Record<string,number>)[m[3].toLowerCase()] ?? 1
  const value = Number(m[2]) * factor
  if (!Number.isSafeInteger(value)) return unknown
  return { raw, value, precision: m[4] ? 'lower_bound' : m[1] || m[3] ? 'approximate' : 'exact' }
}
export function normalizeMetrics(input: unknown): Metrics {
  const a = input && typeof input==='object' ? input as Record<string,unknown> : {}
  const values = [a.useLikeCount,a.useCommentCount,a.collectedCount,a.useShareCount,a.interactiveCount,a.addLikeCount,a.addCommentCount,a.addCollectedCunt??a.addCollectedCount,a.addShareCount,a.addInteractiveount??a.addInteractiveCount]
  return Object.fromEntries(metricKeys.map((key,i)=>[key,normalizeMetric(values[i])])) as Metrics
}
export function safeHttps(value: unknown): string | null {
  if(typeof value!=='string' || value.length>4096) return null
  try { const u=new URL(value); return u.protocol==='https:' && !u.username && !u.password && !u.port ? u.href : null } catch {return null}
}
export async function normalizeNote(raw: Record<string,unknown>, sample=false): Promise<Note> {
  const safe=safeHttps(raw.photoJumpUrl)
  if(!safe) throw new Error('INVALID_NOTE_URL')
  const url=new URL(safe)
  if(!['www.xiaohongshu.com','xiaohongshu.com','xhslink.com','www.xhslink.com'].includes(url.hostname)) throw new Error('INVALID_NOTE_HOST')
  url.hash=''; url.search=''
  const external=/^\/(?:explore|discovery\/item)\/([a-f\d]{24})\/?$/i.exec(url.pathname)?.[1]??null
  const hash = external ? '' : Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(url.href)))).map(x=>x.toString(16).padStart(2,'0')).join('')
  const str=(v:unknown,max=4000)=>typeof v==='string'?v.slice(0,max):''
  return { id:external??`url_${hash}`,external_note_id:external,title:str(raw.title,300),description:str(raw.desc),cover_url:safeHttps(raw.coverUrl),note_url:url.href,
    author_name:str(raw.userName,200),author_avatar_url:safeHttps(raw.userHeadUrl),author_profile_url:safeHttps(raw.userJumpUrl),fans:normalizeMetric(raw.fans),public_time:str(raw.publicTime,100)||null,sample }
}
function dateInZone(now:Date,timeZone:string) { return new Intl.DateTimeFormat('en-CA',{timeZone,year:'numeric',month:'2-digit',day:'2-digit'}).format(now) }
export function businessYesterday(now=new Date(), timeZone='Asia/Shanghai') { return new Date(Date.parse(dateInZone(now,timeZone)+'T00:00:00Z')-86400000).toISOString().slice(0,10) }
export function validateRankDate(value:string,now=new Date(),timeZone='Asia/Shanghai') {
  if(!/^\d{4}-\d{2}-\d{2}$/.test(value))return false
  const time=Date.parse(value+'T00:00:00Z')
  if(!Number.isFinite(time)||new Date(time).toISOString().slice(0,10)!==value)return false
  const days=(Date.parse(dateInZone(now,timeZone)+'T00:00:00Z')-time)/86400000
  return days>=0 && days<30
}

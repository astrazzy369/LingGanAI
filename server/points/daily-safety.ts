import type {D1Database} from '@cloudflare/workers-types'
import {AuthError} from '../auth/errors'
import {safetyMetrics,safetyMaximum,type SafetyMetric} from '../../shared/daily-safety'
type Database={DB:D1Database}
export const defaultDailyModelLimit=20
export const safetyDay=(now=Date.now())=>new Date(now+8*3600000).toISOString().slice(0,10)
export function safetyReservation(env:Database,subject:string,operation:string,amounts:Partial<Record<SafetyMetric,number>>,now=Date.now(),guard={sql:'1=1',args:[] as (string|number|null)[]}){
 const requested=Object.entries(amounts) as [SafetyMetric,number][]
 if(requested.some(([metric,n])=>!Object.hasOwn(safetyMetrics,metric)||!Number.isSafeInteger(n)||n<0||n>safetyMaximum(metric)))throw new Error('INVALID_SAFETY_RESERVATION')
 const values=requested.filter(([,n])=>n>0)
 if(!values.length)throw new Error('INVALID_SAFETY_RESERVATION')
 const day=safetyDay(now)
 return env.DB.prepare(`WITH requested(metric,amount) AS (VALUES ${values.map(()=>'(?,?)').join(',')})
 INSERT OR IGNORE INTO daily_safety_usage(operation,metric,day,subject,amount,created_at)
 SELECT ?,r.metric,?,?,r.amount,? FROM requested r
 WHERE ${guard.sql} AND NOT EXISTS (
 SELECT 1 FROM requested q LEFT JOIN daily_safety_limits l ON l.metric=q.metric WHERE l.metric IS NULL
 OR l.global_mode='paused' OR l.user_mode='paused'
 OR (l.global_mode='custom' AND q.amount>l.global_limit-COALESCE((SELECT SUM(u.amount) FROM daily_safety_usage u WHERE u.day=? AND u.metric=q.metric),0))
 OR (l.user_mode='custom' AND q.amount>l.user_limit-COALESCE((SELECT SUM(u.amount) FROM daily_safety_usage u WHERE u.day=? AND u.metric=q.metric AND u.subject=?),0)))`)
 .bind(...values.flatMap(([m,n])=>[m,n!]),operation,day,subject,now,...guard.args,day,day,subject)
}
export async function reserveDaily(env:Database,subject:string,amounts:Partial<Record<SafetyMetric,number>>){
 const now=Date.now()
 // Check the personal limit and book both counters atomically, even for concurrent nodes.
 const guard=amounts.model_calls?{
  sql:`COALESCE((SELECT SUM(amount) FROM daily_safety_usage WHERE day=? AND subject=? AND metric='model_calls'),0)+?
       <= COALESCE((SELECT daily_limit FROM community_model_limits WHERE user_id=?),?)`,
  args:[safetyDay(now),subject,amounts.model_calls,subject,defaultDailyModelLimit]
 }:undefined
 const result=await safetyReservation(env,subject,crypto.randomUUID(),amounts,now,guard).run()
 if(!result.meta.changes)throw new AuthError(429,'DAILY_SAFETY_LIMIT','已达到每日调用或用量上限，请检查 API 设置或北京时间次日重试')
}

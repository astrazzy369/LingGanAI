import type {Env} from '../../src/worker/env'
import {validSessionSql} from '../auth/repository'
import {AuthError} from '../auth/errors'
import {safetyDay, defaultDailyModelLimit} from '../points/daily-safety'

// Explicit opt-in is required. Do not change the credential state or consume budget in offline mode.
export function requireModelNetwork(env:Env & {COMMUNITY_OFFLINE?:string}){
 if(env.COMMUNITY_OFFLINE!=='0')throw new AuthError(409,'COMMUNITY_OFFLINE','社区版处于离线模式，未向供应商发送请求。请在本机启用联网模式。')
}

// The limit is measured in attempted model calls, never in tokens, money or site credits.
export async function readModelBudget(env:Env,user:string){
 const row=await env.DB.prepare(`SELECT
   COALESCE((SELECT daily_limit FROM community_model_limits WHERE user_id=?),?) AS dailyLimit,
   COALESCE((SELECT SUM(amount) FROM daily_safety_usage WHERE day=? AND subject=? AND metric='model_calls'),0) AS used`)
  .bind(user,defaultDailyModelLimit,safetyDay(),user).first<{dailyLimit:number;used:number}>()
 if(!row)throw new AuthError(503,'BUDGET_UNAVAILABLE','暂时无法读取每日调用上限')
 return {...row,remaining:Math.max(0,row.dailyLimit-row.used)}
}

export async function saveModelBudget(env:Env,user:string,session:string,limit:unknown){
 if(typeof limit!=='number'||!Number.isSafeInteger(limit)||limit<0||limit>10000)
  throw new AuthError(400,'INVALID_BUDGET','每日调用上限必须是 0 到 10000 的整数')
 const result=await env.DB.prepare(`INSERT INTO community_model_limits(user_id,daily_limit)
  SELECT ?,? WHERE ${validSessionSql()}
  ON CONFLICT(user_id) DO UPDATE SET daily_limit=excluded.daily_limit`)
  .bind(user,limit,session,user,Date.now()).run()
 if(!result.meta.changes)throw new AuthError(401,'SESSION_EXPIRED','会话已失效，请重新登录')
 return readModelBudget(env,user)
}

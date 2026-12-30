import {requireModelNetwork} from '../providers/budget'
import {safetyDay,defaultDailyModelLimit} from './daily-safety'
import type {Env} from '../../src/worker/env'
import {AuthError} from '../auth/errors'
import type {Vendor} from '../../shared/model-billing'

export async function tariff(env:Env){
 const row=await env.DB.prepare('SELECT version FROM model_tariffs ORDER BY version DESC LIMIT 1').first<{version:number}>()
 if(!row)throw new AuthError(503,'SETUP_REQUIRED','请先完成本地数据库初始化')
 return row
}

// Recheck ownership immediately before dispatch. Daily limits are reserved at the
// transport boundary so a local validation failure does not use a model call.
export async function checkPersonalModel(env:Env,user:string,id:string){
 requireModelNetwork(env)
 // Check the budget before sending reference files. reserveDaily is still the final atomic guard.
 const ready=await env.DB.prepare(`SELECT COALESCE(g.paused,0) paused,
   COALESCE((SELECT SUM(amount) FROM daily_safety_usage WHERE day=? AND subject=p.user_id AND metric='model_calls'),0)
    >=COALESCE((SELECT daily_limit FROM community_model_limits WHERE user_id=p.user_id),?) AS capped
   FROM provider_runs p JOIN generation_keys k ON k.user_id=p.user_id AND k.version=p.credential_version
     AND k.provider=p.provider AND k.ready=1 AND k.status!='deleted'
   LEFT JOIN image_guard_state g ON p.provider=g.provider AND p.model_id=g.model
     AND p.capability IN ('image_generation','image_edit')
   WHERE p.id=? AND p.user_id=? AND p.status='submitted' AND p.provider='openai' AND p.capability IN ('text','vision','image_edit','image_generation','video')`).bind(safetyDay(),defaultDailyModelLimit,id,user).first<{paused:number;capped:number}>()
 if(!ready)throw new AuthError(409,'CALL_NO_LONGER_VALID','个人凭据或任务已变化，未提交模型请求')
 if(ready.capped)throw new AuthError(429,'DAILY_SAFETY_LIMIT','已达到每日调用上限，请检查 API 设置或北京时间次日重试')
 if(ready.paused)throw new AuthError(409,'IMAGE_MODEL_PAUSED','当前图片模型已暂停，请更换模型')
}

export interface Charge{
 id:string;user_id:string;provider:Vendor;external:string;micros:number;quota?:number;unit?:number
}
export async function book(env:Env,c:Charge){
 if(c.provider!=='openai'||!c.external||!Number.isSafeInteger(c.micros)||c.micros<0)return false
 const [r]=await env.DB.batch([env.DB.prepare(`INSERT OR IGNORE INTO model_receipts(run_id,user_id,provider,external_id,currency,micros,quota,unit,tariff_version,points,state,created_at)
 SELECT id,user_id,provider,?,?,?,?,?,tariff_version,NULL,'record',? FROM provider_runs
 WHERE id=? AND user_id=? AND provider=? AND status!='submitted' AND charge_cny_micros=? AND billing_request=? AND COALESCE(charge_basis,'receipt')='receipt'`)
 .bind(c.external,'CNY',c.micros,c.quota??null,c.unit??null,Date.now(),
  c.id,c.user_id,c.provider,c.micros,c.external),
  env.DB.prepare('INSERT OR IGNORE INTO billing_evidence SELECT * FROM receipt_evidence WHERE run_id=?').bind(c.id)
 ])
 return !!r.meta.changes
}

// A verified receipt is informational, including late supplier callbacks.
export async function settle(env:Env,id:string){
 await env.DB.prepare("UPDATE model_receipts SET state='record',points=NULL WHERE run_id=? AND state='pending'").bind(id).run()
}

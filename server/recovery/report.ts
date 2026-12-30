import type {Env} from '../../src/worker/env'
import {grace} from './checkpoint'

// An outlier is a reason to check the bill, never evidence of repeated submissions.
// Compare against the original quote or a frequently observed single-image receipt.
export async function recoveryReport(env:Env,url:URL){
 const search=(url.searchParams.get('q')??'').trim().slice(0,100)
 const page=Math.min(10000,Math.max(0,Number.parseInt(url.searchParams.get('page')??'0')||0))
 const filters:Record<string,string>={active:"phase IN ('waiting','reading')",manual:"phase='manual'",paid:"cost>0 AND status!='succeeded'",held:"wallet='held'",unusual:"unusual=1",done:"phase='done'"}
 const tab=url.searchParams.get('tab')??''
 const where=Object.hasOwn(filters,tab)?filters[tab]:'1'
 const sql=`WITH quotes AS (
 SELECT run_id,count(*) posts,max(returned_images) returned,max(requested_images) requested,min(estimate_micros) estimate FROM model_call_attempts GROUP BY run_id
 ), typical AS (
 SELECT p.provider,p.model_id,p.capability,r.micros,count(*) samples,
 row_number() OVER(PARTITION BY p.provider,p.model_id,p.capability ORDER BY count(*) DESC,r.micros DESC) priority
 FROM provider_runs p JOIN model_receipts r ON r.run_id=p.id AND r.user_id=p.user_id LEFT JOIN quotes a ON a.run_id=p.id
 WHERE p.status='succeeded' AND p.capability IN ('image_edit','image_generation') AND p.output_count=1 AND r.micros>0
 AND coalesce(a.returned,1)=1 GROUP BY p.provider,p.model_id,p.capability,r.micros HAVING count(*)>=3
 ), records AS (
 SELECT p.id,p.provider,p.model_id model,p.feature,p.status,p.capability,p.created_at created,substr(p.user_id,1,8) owner,
 coalesce(d.reason,v.error_code,p.error_code) reason,coalesce(r.micros,CASE WHEN p.charge_basis='receipt' THEN p.charge_cny_micros END) cost,
 h.state wallet,h.amount,h.paid,coalesce(d.attempts,v.content_attempts,0) attempts,a.posts,a.returned,a.requested,
 coalesce(nullif(a.estimate,0),t.micros) baseline,
 CASE WHEN a.estimate>0 THEN 'quote' WHEN t.micros>0 THEN 'history' END basis,
 CASE WHEN v.provider_id IS NOT NULL AND v.status IN ('polling','saving') AND v.error_code IS NOT NULL THEN CASE WHEN v.status='saving' THEN 'reading' ELSE 'waiting' END
 WHEN d.state IN ('waiting','reading') THEN d.state
 WHEN p.status='succeeded' THEN CASE WHEN d.attempts>0 OR v.content_attempts>1 OR json_extract(tr.metadata,'$.recoveryCount')>0 THEN 'done' ELSE 'normal' END
 ELSE 'manual' END phase,
 CASE WHEN d.cleaned=0 THEN d.source WHEN v.provider_id IS NOT NULL THEN 'video' WHEN tr.plan_response IS NOT NULL THEN 'plan' END source,
 CASE WHEN d.cleaned=0 THEN d.expires_at WHEN v.status IN ('polling','saving') THEN v.deadline_at END expires,
 CASE WHEN d.state='waiting' THEN d.next_at WHEN v.status='polling' THEN v.next_poll_at END next,
 CASE WHEN p.status='unknown_provider_state' AND h.state='held' THEN coalesce(p.completed_at+${grace},h.created_at+86400000) END releaseAfter
 FROM provider_runs p LEFT JOIN delivery_recovery d ON d.run_id=p.id LEFT JOIN video_jobs v ON v.id=p.id AND v.user_id=p.user_id
 LEFT JOIN image_run_trace tr ON tr.run_id=p.id LEFT JOIN model_receipts r ON r.run_id=p.id AND r.user_id=p.user_id
 LEFT JOIN model_holds h ON h.run_id=p.id AND h.user_id=p.user_id LEFT JOIN quotes a ON a.run_id=p.id
 LEFT JOIN typical t ON t.provider=p.provider AND t.model_id=p.model_id AND t.capability=p.capability AND t.priority=1
 WHERE (p.status!='submitted' OR d.state='reading' OR v.error_code IS NOT NULL OR h.state='held' AND p.deadline_at<?)
 AND (?='' OR instr(lower(p.id||' '||p.model_id||' '||p.provider||' '||p.user_id||' '||coalesce(p.provider_request_id,'')||' '||coalesce(p.error_code,'')),lower(?))>0)
 ), flags AS (
 SELECT *,CASE WHEN (baseline>0 AND cost>=2*baseline) OR returned>coalesce(requested,1) THEN 1 ELSE 0 END unusual FROM records
 ), visible AS (SELECT * FROM flags WHERE phase!='normal' OR unusual=1 OR wallet='held')
 `
 const query=(s:string)=>env.DB.prepare(sql+s).bind(Date.now(),search,search)
 const [counts,rows]=await env.DB.batch([
  query(`SELECT count(*) total,count(*) FILTER(WHERE phase IN ('waiting','reading')) active,
   count(*) FILTER(WHERE cost>0 AND status!='succeeded') paid,count(*) FILTER(WHERE wallet='held') held,
   count(*) FILTER(WHERE phase='manual') manual,count(*) FILTER(WHERE phase='done') done,count(*) FILTER(WHERE unusual=1) unusual FROM visible`),
  query(`SELECT * FROM visible WHERE ${where} ORDER BY phase IN ('waiting','reading') DESC,
   CASE WHEN phase IN ('waiting','reading') THEN expires END,created DESC,id LIMIT 31 OFFSET ${page*30}`)
 ])
 return {counts:counts.results[0],items:rows.results.slice(0,30),more:rows.results.length>30}
}

import {redfoxSlot} from '../../providers/concurrency'
import {waitMs} from '../../providers/runtime'
import type { Env } from '../../../src/worker/selection-env'
import type { RedFoxClient } from '../../integrations/redfox/types'
import {reserveDaily} from '../../points/daily-safety'
import { HttpRedFoxClient } from '../../integrations/redfox/http-client'
import { RedFoxError } from '../../integrations/redfox/errors'
import { normalizeNote,normalizeMetrics,validateRankDate } from '../../integrations/redfox/normalizer'
import { enabledCategories,rankingBudget,maximumRetries,retryBackoff } from './config'
import { SelectionError } from './auth'
import type { Note,Metrics } from '../../../shared/xhs-selection'

export interface SyncResult {status:string;jobId:string;rankDate:string;category:string;received:number;stored:number;rejected:number;duplicates:number}
const rawFields=['title','desc','coverUrl','photoJumpUrl','publicTime','fans','userHeadUrl','userJumpUrl','userName']
const metricFields=['addCollectedCunt','addCollectedCount','addCommentCount','addInteractiveount','addInteractiveCount','addLikeCount','addShareCount','collectedCount','interactiveCount','useCommentCount','useLikeCount','useShareCount']
function restrictedRaw(row:Record<string,unknown>){
  const raw:Record<string,unknown>={}
  for(const name of rawFields){const value=row[name];if(typeof value==='string'||typeof value==='number')raw[name]=String(value).slice(0,name==='desc'?4000:name.toLowerCase().includes('url')?4096:300)}
  if(row.anaAdd&&typeof row.anaAdd==='object'&&!Array.isArray(row.anaAdd))raw.anaAdd=Object.fromEntries(metricFields.filter(key=>key in (row.anaAdd as object)).map(key=>{const v=(row.anaAdd as Record<string,unknown>)[key];return [key,typeof v==='string'?v.slice(0,100):typeof v==='number'?v:null]}))
  return raw
}
export function businessDate(now:Date,timeZone='Asia/Shanghai'){return new Intl.DateTimeFormat('en-CA',{timeZone,year:'numeric',month:'2-digit',day:'2-digit'}).format(now)}
export async function syncRanking(env:Env,input:{rankDate:string;category:string},injected?:Pick<RedFoxClient,'getDailyRanking'>,now=new Date()):Promise<SyncResult>{
  if(env.APP_ENV!=='local'||env.XHS_LIVE_TEST_ENABLED!=='true')throw new SelectionError('LIVE_TEST_DISABLED',403,'请显式启用 local 单赛道测试')
  return executeRanking(env,input,injected,now,1)
}
export async function recoverInterrupted(env:Env,at:number){
  await env.DB.batch([
    env.DB.prepare("UPDATE xhs_api_usage SET status='uncertain',provider_status='LOCAL_WORKER_INTERRUPTED' WHERE status='reserved' AND sync_job_id IN (SELECT id FROM xhs_sync_jobs WHERE sample=0 AND status='running' AND coalesce(started_at,created_at)<?)").bind(at-Math.max(120000,await waitMs(env,'radar')+60000)),
    env.DB.prepare("UPDATE xhs_sync_jobs SET status='uncertain',retryable=0,error_code='LOCAL_WORKER_INTERRUPTED',error_message_safe='此前任务中断，结果不确定；不会重复调用',finished_at=?,updated_at=? WHERE sample=0 AND status='running' AND coalesce(started_at,created_at)<?").bind(at,at,at-Math.max(120000,await waitMs(env,'radar')+60000))
  ])
}
export async function executeRanking(env:Env,input:{rankDate:string;category:string},injected:Pick<RedFoxClient,'getDailyRanking'>|undefined,now:Date,targetAttempt:number):Promise<SyncResult>{
  if(!Number.isInteger(targetAttempt)||targetAttempt<1||targetAttempt>1+maximumRetries(env.XHS_SYNC_MAX_RETRIES_PER_CATEGORY))throw new SelectionError('INVALID_ATTEMPT',400,'尝试次数超出配置')
  const backoff=retryBackoff(env.XHS_SYNC_RETRY_BACKOFF_SECONDS)
  if(!validateRankDate(input.rankDate,now,env.XHS_SYNC_TIMEZONE??'Asia/Shanghai'))throw new SelectionError('INVALID_RANK_DATE',400,'榜单日期必须为近30天内的有效日期')
  if(!enabledCategories(env.XHS_ENABLED_CATEGORIES).includes(input.category))throw new SelectionError('CATEGORY_DISABLED',400,'赛道未启用或名称无效')
  const maxCalls=rankingBudget(env.XHS_SYNC_MAX_RANKING_CALLS_PER_DAY),db=env.DB
  const jobId=`ranking:${input.rankDate}:${input.category}`,requestId=crypto.randomUUID(),at=now.getTime()
  const result=(status:string,received=0,stored=0,rejected=0,duplicates=0):SyncResult=>({status,jobId,...input,received,stored,rejected,duplicates})
  await recoverInterrupted(env,at)
  await db.prepare("INSERT OR IGNORE INTO xhs_sync_jobs(id,job_type,rank_date,category,status,request_id,sample,created_at,updated_at) VALUES(?,'ranking_sync',?,?,'queued',?,0,?,?)").bind(jobId,input.rankDate,input.category,requestId,at,at).run()
  const old=await db.prepare('SELECT * FROM xhs_sync_jobs WHERE id=?').bind(jobId).first<Record<string,any>>()
  if(old?.status==='success')return result('skipped',old.received_count,old.result_count,old.rejected_count,old.duplicate_count)
  if(old?.status==='running')return result('in_progress')
  if(old?.attempt_count>=targetAttempt||old?.status==='uncertain')return result('attempt_already_used')
  if(old?.attempt_count!==targetAttempt-1)return result('stale_delivery')
  const day=businessDate(now,env.XHS_SYNC_TIMEZONE)
  if(await db.prepare('SELECT 1 FROM xhs_sync_circuits WHERE business_date=?').bind(day).first()){
    await db.prepare("UPDATE xhs_sync_jobs SET status='blocked_circuit',updated_at=? WHERE id=? AND status NOT IN ('success','running','uncertain')").bind(at,jobId).run()
    return result('blocked_circuit')
  }
  const source=injected??new HttpRedFoxClient({slot:ms=>redfoxSlot(env,'radar',ms),timeoutMs:await waitMs(env,'radar'),apiKey:env.REDFOX_API_KEY??'',timeZone:env.XHS_SYNC_TIMEZONE,beforeRequest:()=>reserveDaily(env,'system:redfox',{redfox_calls:1})})
  const claim=await db.prepare("UPDATE xhs_sync_jobs SET status='running',attempt_count=?,request_id=?,started_at=?,updated_at=? WHERE id=? AND (status IN ('queued','deferred_budget_limit') OR (status='expired' AND attempt_count=0)) AND attempt_count=? AND NOT EXISTS(SELECT 1 FROM xhs_sync_jobs active WHERE active.sample=0 AND active.status='running') AND NOT EXISTS(SELECT 1 FROM xhs_comment_jobs active WHERE active.sample=0 AND active.lease_until>?) AND NOT EXISTS(SELECT 1 FROM xhs_sync_circuits WHERE business_date=?)").bind(targetAttempt,requestId,at,at,jobId,targetAttempt-1,at,day).run()
  if(!claim.meta.changes)return result('in_progress')
  const reserved=await db.prepare("INSERT INTO xhs_api_usage(id,called_at,interface_type,target,status,estimated_units,business_date,request_id,sync_job_id) SELECT ?,?,'ranking',?,'reserved',1,?,?,? WHERE (SELECT count(*) FROM xhs_api_usage WHERE business_date=? AND interface_type='ranking' AND status!='cancelled_before_send')<?").bind(requestId,at,`${input.rankDate}/${input.category}`,day,requestId,jobId,day,maxCalls).run()
  if(!reserved.meta.changes){await db.prepare("UPDATE xhs_sync_jobs SET status='deferred_budget_limit',attempt_count=?,updated_at=? WHERE id=? AND request_id=?").bind(targetAttempt-1,at,jobId,requestId).run();return result('deferred_budget_limit')}
  const started=Date.now()
  try{
    const response=await source.getDailyRanking(input)
    if(response.code!==2000||!Array.isArray(response.data)||response.data.length>500)throw new RedFoxError('REDFOX_INVALID_RESPONSE')
    const accepted:{note:Note;metrics:Metrics;raw:Record<string,unknown>;position:number}[]=[],seen=new Set<string>()
    let rejected=0,duplicates=0
    for(const [index,row] of response.data.entries()){
      try{const raw=restrictedRaw(row),note=await normalizeNote(raw,false)
        if(seen.has(note.id)){duplicates++;continue}
        seen.add(note.id);accepted.push({note,metrics:normalizeMetrics(raw.anaAdd),raw,position:index+1})
      }catch{rejected++}
    }
    if(response.data.length&&!accepted.length)throw new SelectionError('REDFOX_NO_VALID_NOTES',502,'供应商返回笔记均未通过链接校验，本次未写入榜单')
    // Do not turn a preexisting fixture identity into a real note and mix its comments/private references.
    for(const {note} of accepted){const existing=await db.prepare('SELECT sample FROM xhs_notes WHERE id=?').bind(note.id).first<{sample:number}>();if(existing?.sample)throw new SelectionError('SAMPLE_ID_COLLISION',409,'真实笔记与样例身份冲突，请隔离测试数据')}
    const commands=[
      db.prepare("INSERT INTO xhs_sync_commits(request_id,job_id,allowed) VALUES(?,?,(SELECT count(*) FROM xhs_sync_jobs WHERE id=? AND request_id=? AND status='running'))").bind(requestId,jobId,jobId,requestId),
      db.prepare('DELETE FROM xhs_raw_responses WHERE expires_at<=?').bind(at)
    ]
    for(const {note:n,metrics,raw,position} of accepted){
      commands.push(db.prepare(`INSERT INTO xhs_notes(id,external_note_id,title,description,cover_url,note_url,author_name,author_avatar_url,author_profile_url,fans_raw,fans_value,fans_precision,public_time,raw_payload_json,sample,first_seen_at,last_seen_at,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,0,?,?,?,?) ON CONFLICT(id) DO UPDATE SET title=excluded.title,description=excluded.description,cover_url=excluded.cover_url,note_url=excluded.note_url,author_name=excluded.author_name,author_avatar_url=excluded.author_avatar_url,author_profile_url=excluded.author_profile_url,fans_raw=excluded.fans_raw,fans_value=excluded.fans_value,fans_precision=excluded.fans_precision,public_time=excluded.public_time,raw_payload_json=excluded.raw_payload_json,last_seen_at=excluded.last_seen_at,updated_at=excluded.updated_at`).bind(n.id,n.external_note_id,n.title,n.description,n.cover_url,n.note_url,n.author_name,n.author_avatar_url,n.author_profile_url,n.fans.raw,n.fans.value,n.fans.precision,n.public_time,'{}',at,at,at,at))
      commands.push(db.prepare('INSERT INTO xhs_rank_snapshots(id,note_id,rank_date,category,rank_position,metrics_json,source_sync_job_id,captured_at,sample,note_payload_json) VALUES(?,?,?,?,?,?,?,?,0,?)').bind(`${n.id}:${input.rankDate}:${input.category}`,n.id,input.rankDate,input.category,position,JSON.stringify(metrics),jobId,at,JSON.stringify(n)))
    }
    commands.push(db.prepare('INSERT INTO xhs_raw_responses(id,sync_job_id,rank_date,category,payload_json,created_at,expires_at) VALUES(?,?,?,?,?,?,?)').bind(requestId,jobId,input.rankDate,input.category,JSON.stringify({code:2000,data:accepted.map(x=>x.raw)}),at,at+7*86400000))
    commands.push(db.prepare("UPDATE xhs_sync_jobs SET status='success',retryable=0,next_retry_at=NULL,result_count=?,received_count=?,rejected_count=?,duplicate_count=?,finished_at=?,updated_at=?,error_code=NULL,error_message_safe=NULL WHERE id=? AND request_id=? AND status='running'").bind(accepted.length,response.data.length,rejected,duplicates,at,at,jobId,requestId))
    commands.push(db.prepare("UPDATE xhs_api_usage SET status='success',duration_ms=?,provider_status='2000' WHERE id=?").bind(Date.now()-started,requestId))
    await db.batch(commands)
    return result('success',response.data.length,accepted.length,rejected,duplicates)
  }catch(error){
    const safe=error instanceof RedFoxError||error instanceof SelectionError?error:new SelectionError('RANKING_STORAGE_FAILED',500,'榜单入库失败，未将本次结果标记成功')
    const retryable=error instanceof RedFoxError&&(['REDFOX_NETWORK_ERROR','REDFOX_TIMEOUT','REDFOX_RATE_LIMITED'].includes(error.code)||(error.code==='REDFOX_UNAVAILABLE'&&(error.providerStatus??0)>=500))
    const changes=[
      db.prepare("UPDATE xhs_sync_jobs SET status='failed',retryable=?,next_retry_at=?,error_code=?,error_message_safe=?,finished_at=?,updated_at=? WHERE id=? AND request_id=? AND status='running'").bind(retryable?1:0,retryable?at+backoff*1000:null,safe.code,safe.message,at,at,jobId,requestId),
      db.prepare("UPDATE xhs_api_usage SET status='failed',duration_ms=?,provider_status=? WHERE id=? AND status='reserved'").bind(Date.now()-started,error instanceof RedFoxError?String(error.providerStatus??safe.code):safe.code,requestId)
    ]
    if(['REDFOX_AUTH_FAILED','REDFOX_CREDIT_LIMIT'].includes(safe.code)){
      changes.push(db.prepare('INSERT OR IGNORE INTO xhs_sync_circuits(business_date,error_code,created_at) VALUES(?,?,?)').bind(day,safe.code,at))
      changes.push(db.prepare('INSERT OR IGNORE INTO xhs_sync_alerts(id,business_date,job_id,error_code,message_safe,created_at) VALUES(?,?,?,?,?,?)').bind(`${day}:${safe.code}`,day,jobId,safe.code,safe.message,at))
    }
    await db.batch(changes)
    throw safe
  }
}

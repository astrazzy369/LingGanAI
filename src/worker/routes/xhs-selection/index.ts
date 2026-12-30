import type { Env } from '../../selection-env'
import { SelectionRepository } from '../../../../server/repositories/xhs-selection/index'
import { DevAuthAdapter, LocalAdminAuthAdapter, SelectionError, type AuthAdapter } from '../../../../server/services/xhs-selection/auth'
import { syncRanking,businessDate } from '../../../../server/services/xhs-selection/ranking.service'
import { enabledCategories,rankingBudget,maximumRetries,retryBackoff,scheduleConfig } from '../../../../server/services/xhs-selection/config'
import { automaticEnabled,runScheduledSync } from '../../jobs/xhs-selection/index'
import { planCommentSubmissions,planDueCommentResults,runCommentSchedule } from '../../jobs/xhs-selection/comments'
import { commentRuntime,selectCommentCandidates } from '../../../../server/services/xhs-selection/comment.service'
import { commentScheduleConfig } from '../../../../server/services/xhs-selection/comment-config'
import { businessYesterday } from '../../../../server/integrations/redfox/normalizer'
import { RedFoxError } from '../../../../server/integrations/redfox/errors'
import { RuleAnalysisProvider } from '../../../../server/services/xhs-selection/analysis'
import { getNoteAnalysis } from '../../../../server/services/xhs-selection/selection-analysis.service'
import { storedTrends } from '../../../../server/services/xhs-selection/trends.service'
import { metricKeys, type MetricKey } from '../../../../shared/xhs-selection'

export function json(requestId:string,data:unknown,status=200,error:{code:string;message:string}|null=null) {return new Response(JSON.stringify({ok:!error,data,error,requestId}),{status,headers:{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store'}})}
const bad=(message='请求参数不正确')=>new SelectionError('INVALID_INPUT',400,message)
const notFound=()=>new SelectionError('NOT_FOUND',404,'未找到记录')
function text(value:unknown,max:number,fallback='') { if(value==null)return fallback;if(typeof value!=='string'||value.length>max)throw bad(`文本长度不能超过 ${max} 字符`);return value.trim() }
async function body(request:Request) {
  if(request.headers.get('Origin')!==new URL(request.url).origin)throw new SelectionError('ORIGIN_REJECTED',403,'写入请求必须同源')
  if(!request.headers.get('Content-Type')?.startsWith('application/json'))throw bad('请使用 JSON 请求')
  if(Number(request.headers.get('Content-Length')??0)>16384)throw bad('请求过大')
  const reader=request.body?.getReader();if(!reader)throw bad()
  let size=0;const chunks:Uint8Array[]=[]
  while(true){const part=await reader.read();if(part.done)break;size+=part.value.length;if(size>16384){await reader.cancel();throw bad('请求过大')}chunks.push(part.value)}
  const bytes=new Uint8Array(size);let pos=0;for(const chunk of chunks){bytes.set(chunk,pos);pos+=chunk.length}
  try{const result=JSON.parse(new TextDecoder().decode(bytes));if(!result||typeof result!=='object'||Array.isArray(result))throw bad();return result as Record<string,unknown>}catch{throw bad('JSON 格式不正确')}
}
function integer(value:string|null,defaultValue:number,max:number){if(value==null)return defaultValue;const n=Number(value);if(!/^\d+$/.test(value)||!Number.isInteger(n)||n<1||n>max)throw bad();return n}

export function isSelectionRequest(request:Request){
  const path=new URL(request.url).pathname
  return ['/api/v1/xhs-selection','/api/v1/admin/xhs-selection'].some(prefix=>path===prefix||path.startsWith(prefix+'/'))
}
/** Local compatibility wrapper. Host code imports handleSelectionWithAuth or the integration factory. */
export async function handleSelection(request:Request,env:Env,requestId:string,adapter?:AuthAdapter):Promise<Response|null>{
  if(!isSelectionRequest(request))return null
  try{
    const admin=new URL(request.url).pathname.startsWith('/api/v1/admin/xhs-selection')
    return await handleSelectionWithAuth(request,env,requestId,adapter??(admin?new LocalAdminAuthAdapter(env):new DevAuthAdapter(env)))
  }catch(error){return error instanceof SelectionError?json(requestId,null,error.status,{code:error.code,message:error.message}):json(requestId,null,500,{code:'INTERNAL_ERROR',message:'请求暂时无法处理，请稍后重试'})}
}
export async function handleSelectionWithAuth(request:Request,env:Env,requestId:string,auth:AuthAdapter):Promise<Response|null> {
  const url=new URL(request.url),prefix='/api/v1/xhs-selection',adminPrefix='/api/v1/admin/xhs-selection'
  const admin=url.pathname===adminPrefix||url.pathname.startsWith(adminPrefix+'/')
  if(!admin&&url.pathname!==prefix&&!url.pathname.startsWith(prefix+'/'))return null
  try {
    const user=await (admin?auth.requireAdmin(request):auth.requireUser(request))
    const sample=env.APP_ENV==='local'&&env.XHS_DATA_MODE!=='live'
    const repo=new SelectionRepository(env.DB,sample),p=url.searchParams,path=url.pathname.slice((admin?adminPrefix:prefix).length),method=request.method
    if(admin) {
      if(path==='/run-schedule'&&method==='POST'){
        if(env.APP_ENV!=='local')throw new SelectionError('LOCAL_ONLY',403,'调度测试入口仅支持local')
        const b=await body(request),phase=text(b.phase,20)
        if(!['main','compensation','comments','comment-poll'].includes(phase))throw bad('调度阶段无效')
        const time=b.scheduledTime===undefined?Date.now():b.scheduledTime
        if(typeof time!=='number'||!Number.isSafeInteger(time)||Math.abs(time-Date.now())>86400000||businessDate(new Date(time),env.XHS_SYNC_TIMEZONE)!==businessDate(new Date(),env.XHS_SYNC_TIMEZONE))throw bad('本地调度时间必须在当前业务日内')
        const config=scheduleConfig(env)
        if(phase==='comments'||phase==='comment-poll'){const comments=commentScheduleConfig(env);return json(requestId,await runCommentSchedule({cron:phase==='comments'?comments.submit:comments.poll,scheduledTime:time},env))}
        return json(requestId,await runScheduledSync({cron:phase==='main'?config.main:config.compensation,scheduledTime:time},env))
      }
      if(path==='/comment-plan'&&method==='POST'){
        const b=await body(request),rankDate=b.rankDate===undefined?undefined:text(b.rankDate,10)
        if(b.limit!==undefined&&(typeof b.limit!=='number'||!Number.isInteger(b.limit)))throw bad('评论数量必须为整数')
        return json(requestId,await planCommentSubmissions(env,new Date(),{rankDate,limit:b.limit as number|undefined}))
      }
      if(path==='/comment-poll'&&method==='POST'){await body(request);return json(requestId,await planDueCommentResults(env))}
      if(path==='/comment-candidates'&&method==='GET')return json(requestId,(await selectCommentCandidates(env,text(p.get('date'),10,businessYesterday(new Date(),env.XHS_SYNC_TIMEZONE)))).slice(0,10).map(x=>({noteId:x.id,opusId:x.external_note_id,title:x.title,category:x.category,heat:x.heat})))
      if(path==='/comment-status'&&method==='GET')return json(requestId,{runtime:await commentRuntime(env),jobs:await repo.all('SELECT id,note_id,rank_date,status,provider_task_id,requested_count,received_count,provider_received,visible_after_time,next_poll_at,submit_attempts,poll_attempts,error_code,error_message_safe FROM xhs_comment_jobs WHERE sample=0 ORDER BY created_at DESC LIMIT 100')})
      if(path==='/test-sync'&&method==='POST'){
        const b=await body(request)
        return json(requestId,await syncRanking(env,{rankDate:text(b.rankDate,10),category:text(b.category,30)}))
      }
      if(method!=='GET')throw new SelectionError('METHOD_NOT_ALLOWED',405,'不支持此请求方式')
      if(path==='/sync-status')return json(requestId,{jobs:await repo.all('SELECT id,job_type,rank_date,category,status,attempt_count,retryable,next_retry_at,result_count,error_code,error_message_safe,started_at,finished_at FROM xhs_sync_jobs WHERE sample=0 ORDER BY rank_date DESC,category'),runs:await repo.all('SELECT * FROM xhs_sync_runs ORDER BY created_at DESC LIMIT 20'),outbox:await repo.all("SELECT id,job_id,expected_attempt,state,last_error FROM xhs_sync_outbox WHERE state!='consumed' ORDER BY created_at LIMIT 100"),alerts:await repo.all('SELECT * FROM xhs_sync_alerts ORDER BY created_at DESC LIMIT 20'),syncEnabled:automaticEnabled(env)})
      if(path==='/usage'){const day=businessDate(new Date(),env.XHS_SYNC_TIMEZONE),row=await repo.first("SELECT count(*) attempts,sum(CASE WHEN status!='cancelled_before_send' THEN 1 ELSE 0 END) calls,coalesce(sum(estimated_units),0) units FROM xhs_api_usage WHERE business_date=? AND interface_type='ranking'",day);return json(requestId,{businessDate:day,attempts:row?.attempts??0,calls:row?.calls??0,estimatedUnits:row?.units??0,maxCalls:rankingBudget(env.XHS_SYNC_MAX_RANKING_CALLS_PER_DAY),actualCost:null})}
      if(path==='/errors')return json(requestId,await repo.all("SELECT id,status,error_code,error_message_safe FROM xhs_sync_jobs WHERE sample=0 AND status IN ('failed','uncertain','deferred_budget_limit','blocked_circuit','expired')"))
      if(path!=='/status'&&path!=='/summary')throw notFound()
    }
    if(path==='/status'){
      if(!admin)throw notFound()
      const last=await repo.first("SELECT rank_date,category,finished_at,result_count FROM xhs_sync_jobs WHERE sample=0 AND status='success' ORDER BY finished_at DESC LIMIT 1")
      const counts=await repo.first("SELECT count(*) attempts,sum(CASE WHEN status!='cancelled_before_send' THEN 1 ELSE 0 END) calls FROM xhs_api_usage WHERE business_date=? AND interface_type='ranking'",businessDate(new Date(),env.XHS_SYNC_TIMEZONE))
      const schedule=scheduleConfig(env),day=businessDate(new Date(),env.XHS_SYNC_TIMEZONE)
      const latestRun=await repo.first('SELECT business_date,rank_date,phase,status,planned_count,enqueued_count,updated_at FROM xhs_sync_runs ORDER BY updated_at DESC,id DESC LIMIT 1')
      const statuses=await repo.all("SELECT status,count(*) count FROM xhs_sync_jobs WHERE sample=0 AND rank_date=? GROUP BY status",latestRun?.rank_date??last?.rank_date??'')
      const pending=await repo.first("SELECT count(*) count FROM xhs_sync_outbox WHERE state IN ('pending','sending','sent')")
      const alerts=await repo.first('SELECT count(*) count FROM xhs_sync_alerts WHERE business_date=?',day)
      const circuit=await repo.first('SELECT error_code FROM xhs_sync_circuits WHERE business_date=?',day)
      return json(requestId,{stage:'P9-6',schedules:env.XHS_SCHEDULES,dataMode:sample?'sample':'live',keyConfigured:!!env.REDFOX_API_KEY?.trim(),liveTestEnabled:env.XHS_LIVE_TEST_ENABLED==='true',syncEnabled:automaticEnabled(env),lastSuccess:last,commentConnected:true,comments:await commentRuntime(env),callsToday:counts?.calls??0,attemptsToday:counts?.attempts??0,maxCallsPerDay:rankingBudget(env.XHS_SYNC_MAX_RANKING_CALLS_PER_DAY),scheduler:{mainCron:schedule.main,compensationCron:schedule.compensation,timeZone:env.XHS_SYNC_TIMEZONE??'Asia/Shanghai',maximumRetries:maximumRetries(env.XHS_SYNC_MAX_RETRIES_PER_CATEGORY),backoffSeconds:retryBackoff(env.XHS_SYNC_RETRY_BACKOFF_SECONDS),queueConfigured:!!env.XHS_QUEUE,latestRun,jobCounts:Object.fromEntries(statuses.map(x=>[x.status,x.count])),pendingDeliveries:pending?.count??0,alertsToday:alerts?.count??0,circuitCode:circuit?.error_code??null}})
    }
    if(path==='/comment-notes'&&method==='GET')return json(requestId,await repo.all(`SELECT n.id,n.title,n.sample FROM xhs_notes n WHERE ${repo.visible} AND (EXISTS(SELECT 1 FROM xhs_comment_jobs cj WHERE cj.note_id=n.id AND cj.sample=?) OR EXISTS(SELECT 1 FROM xhs_rank_snapshots s WHERE s.note_id=n.id AND ${repo.snapshotVisible} AND s.rank_date=(SELECT max(rank_date) FROM xhs_rank_snapshots WHERE sample=?))) ORDER BY CASE WHEN EXISTS(SELECT 1 FROM xhs_comment_jobs completed WHERE completed.note_id=n.id AND completed.sample=n.sample AND completed.status IN ('completed','partial') AND completed.received_count>0) THEN 0 WHEN EXISTS(SELECT 1 FROM xhs_comment_jobs tasked WHERE tasked.note_id=n.id AND tasked.sample=n.sample) THEN 1 ELSE 2 END,coalesce((SELECT max(json_extract(s.metrics_json,'$.add_interactive.value')) FROM xhs_rank_snapshots s WHERE s.note_id=n.id AND ${repo.snapshotVisible}),-1) DESC,n.id LIMIT 200`,sample?1:0,sample?1:0))
    const analysisRoute=/^\/notes\/([^/]+)\/analysis$/.exec(path)
    if((analysisRoute||path==='/trends')&&method==='GET') {
      const requested=p.get('date'),category=text(p.get('category'),30)
      if(p.getAll('date').length>1||p.getAll('category').length>1)throw bad('日期和赛道参数不可重复')
      if(requested!==null&&(!/^\d{4}-\d{2}-\d{2}$/.test(requested)||!Number.isFinite(Date.parse(requested+'T00:00:00Z'))||new Date(requested+'T00:00:00Z').toISOString().slice(0,10)!==requested))throw bad('日期无效')
      if(analysisRoute){const result=await getNoteAnalysis(repo,decodeURIComponent(analysisRoute[1]),requested??undefined,category);if(!result)throw notFound();return json(requestId,result)}
      const dates=await repo.dates()
      return json(requestId,await storedTrends(repo,requested??dates[0]??'',category,enabledCategories(env.XHS_ENABLED_CATEGORIES),dates))
    }
    const dates=await repo.dates(),date=p.get('date')??dates[0]??''
    if(p.has('date')&&!/^\d{4}-\d{2}-\d{2}$/.test(date))throw bad('日期格式应为 yyyy-MM-dd')
    if(path==='/summary'&&method==='GET') {
      const all=await repo.all(`SELECT s.*,n.id FROM xhs_rank_snapshots s JOIN xhs_notes n ON n.id=s.note_id WHERE s.rank_date=? AND ${repo.snapshotVisible}`,date)
      const unique=[...new Map(all.map(x=>[x.note_id,x])).values()],metrics=unique.map(x=>JSON.parse(x.metrics_json).add_interactive)
      const cats=enabledCategories(env.XHS_ENABLED_CATEGORIES)
      const prior=await repo.first(`SELECT count(DISTINCT s.note_id) count FROM xhs_rank_snapshots s JOIN xhs_notes n ON n.id=s.note_id WHERE s.rank_date=? AND ${repo.snapshotVisible} AND NOT EXISTS(SELECT 1 FROM xhs_rank_snapshots old WHERE old.note_id=s.note_id AND old.rank_date<s.rank_date AND old.sample=s.sample)`,date)
      const jobs=await repo.all("SELECT category,finished_at FROM xhs_sync_jobs WHERE rank_date=? AND sample=? AND status IN ('success','sample_loaded')",date,sample?1:0)
      const synced=new Set(jobs.map(x=>x.category)).size
      return json(requestId,{latestDate:dates[0]??null,selectedDate:date,dates,categories:cats,syncedCategories:synced,enabledCategories:cats.length,noteCount:unique.length,newCount:prior?.count??0,addedInteraction:metrics.length&&metrics.every(x=>x.precision==='exact')?metrics.reduce((sum,x)=>sum+x.value,0):null,updatedAt:jobs.length?Math.max(...jobs.map(x=>x.finished_at??0)):null,sample,dataMode:sample?'sample':'live',complete:synced===cats.length&&cats.length>0})
    }
    if(path==='/rankings'&&method==='GET') {
      const sort=p.get('sort')??'add_interactive';if(!metricKeys.includes(sort as MetricKey))throw bad('不支持的排序指标')
      const limit=integer(p.get('limit'),12,50),page=integer(p.get('page'),1,10000),category=text(p.get('category'),30),keyword=text(p.get('keyword'),100)
      const where=`s.rank_date=? AND ${repo.snapshotVisible} AND (?='' OR s.category=?) AND (?='' OR instr(lower(coalesce(json_extract(s.note_payload_json,'$.title'),n.title,'')||' '||coalesce(json_extract(s.note_payload_json,'$.description'),n.description,'')),lower(?))>0)`
      const params=[date,category,category,keyword,keyword]
      const count=await repo.first(`SELECT count(*) total FROM xhs_rank_snapshots s JOIN xhs_notes n ON n.id=s.note_id WHERE ${where}`,...params)
      const rows=await repo.all(`SELECT n.*,s.category,s.rank_date,s.rank_position,s.metrics_json,s.note_payload_json,s.captured_at,sv.id saved_id FROM xhs_rank_snapshots s JOIN xhs_notes n ON n.id=s.note_id LEFT JOIN xhs_saved_notes sv ON sv.note_id=n.id AND sv.user_id=? WHERE ${where} ORDER BY json_extract(s.metrics_json,'$.${sort}.value') DESC,s.rank_position,n.id LIMIT ? OFFSET ?`,user.userId,...params,limit,(page-1)*limit)
      return json(requestId,{items:rows.map(x=>repo.ranked(x)),total:count?.total??0,page,limit})
    }
    const noteRoute=/^\/notes\/([^/]+)(?:\/(metrics|comments))?$/.exec(path)
    if(noteRoute&&method==='GET') {
      const note=await repo.findNote(decodeURIComponent(noteRoute[1]));if(!note)throw notFound()
      const snapshots=await repo.all(`SELECT s.* FROM xhs_rank_snapshots s JOIN xhs_notes n ON n.id=s.note_id WHERE s.note_id=? AND ${repo.snapshotVisible} ORDER BY rank_date DESC,category`,note.id)
      if(noteRoute[2]==='metrics')return json(requestId,snapshots.map(s=>repo.snapshot(s)))
      if(noteRoute[2]==='comments') {
        const tasks=await repo.all('SELECT id,rank_date,status,visible_after_time,submitted_at,next_poll_at,completed_at,requested_count,received_count,error_code,error_message_safe FROM xhs_comment_jobs WHERE note_id=? AND sample=? ORDER BY rank_date DESC,created_at DESC LIMIT 30',note.id,sample?1:0)
        const requestedTask=p.get('task'),task=requestedTask?tasks.find(x=>x.id===requestedTask):tasks[0]??null
        if(requestedTask&&!task)throw notFound()
        const comments=task?await repo.all('SELECT c.id,c.content,c.source_created_at,c.like_count,c.reply_count,c.fetched_at FROM xhs_comments c WHERE c.note_id=? AND (c.comment_task_id=? OR EXISTS(SELECT 1 FROM xhs_comment_job_comments m WHERE m.job_id=? AND m.comment_id=c.id)) ORDER BY c.like_count DESC,c.id LIMIT 200',note.id,task.id,task.id):[]
        const analysis=await new RuleAnalysisProvider().analyzeComments({title:note.title,comments:comments.map(x=>x.content),commentIds:comments.map(x=>x.id)})
        return json(requestId,{note,task,tasks,comments,analysis})
      }
      return json(requestId,{note,snapshots:snapshots.map(s=>repo.snapshot(s)),saved:await repo.first('SELECT id,folder_name,note FROM xhs_saved_notes WHERE user_id=? AND note_id=?',user.userId,note.id)})
    }
    if(path==='/saved-notes'&&method==='GET')return json(requestId,await repo.all(`SELECT sv.*,n.title,n.description,n.cover_url,n.author_name,n.sample FROM xhs_saved_notes sv JOIN xhs_notes n ON n.id=sv.note_id WHERE sv.user_id=? AND ${repo.visible} ORDER BY sv.updated_at DESC`,user.userId))
    if(path==='/saved-notes'&&method==='POST') {
      const b=await body(request),id=text(b.note_id,100);if(!await repo.findNote(id))throw bad('来源笔记不存在')
      const now=Date.now()
      await repo.run('INSERT INTO xhs_saved_notes(id,user_id,note_id,folder_name,note,created_at,updated_at) VALUES(?,?,?,?,?,?,?) ON CONFLICT(user_id,note_id) DO UPDATE SET folder_name=CASE WHEN ? THEN excluded.folder_name ELSE xhs_saved_notes.folder_name END,note=CASE WHEN ? THEN excluded.note ELSE xhs_saved_notes.note END,updated_at=excluded.updated_at',crypto.randomUUID(),user.userId,id,text(b.folder_name,50),text(b.note,2000),now,now,Object.hasOwn(b,'folder_name')?1:0,Object.hasOwn(b,'note')?1:0)
      return json(requestId,await repo.first('SELECT id,note_id,folder_name,note FROM xhs_saved_notes WHERE user_id=? AND note_id=?',user.userId,id))
    }
    if(/^\/saved-notes\/[^/]+$/.test(path)&&method==='DELETE') {
      await body(request);const result=await repo.run('DELETE FROM xhs_saved_notes WHERE id=? AND user_id=?',path.split('/')[2],user.userId)
      if(!result.meta.changes)throw notFound();return json(requestId,{deleted:true})
    }
    if(path==='/candidates'&&method==='GET')return json(requestId,await repo.candidates(user.userId))
    if((path==='/candidates'&&method==='POST')||(/^\/candidates\/[^/]+$/.test(path)&&['PATCH','DELETE'].includes(method))) {
      const b=await body(request),id=method==='POST'?crypto.randomUUID():path.split('/')[2]
      const old=method==='POST'?null:await repo.first('SELECT * FROM xhs_product_candidates WHERE id=? AND user_id=?',id,user.userId)
      if(method!=='POST'&&!old)throw notFound()
      if(method==='DELETE'){await repo.run('DELETE FROM xhs_product_candidates WHERE id=? AND user_id=?',id,user.userId);return json(requestId,{deleted:true})}
      const value={...old,...b},name=text(value.product_name,100),status=text(value.status,30,'researching')
      if(!name)throw bad('请填写商品名称');if(!['researching','sourcing','validated','abandoned'].includes(status))throw bad('候选状态不正确')
      let sources:string[]|undefined
      if('note_ids' in b){if(!Array.isArray(b.note_ids)||b.note_ids.length>20||!b.note_ids.every(x=>typeof x==='string'))throw bad('最多关联 20 篇来源笔记');sources=[...new Set(b.note_ids)] as string[];for(const source of sources)if(!await repo.findNote(source))throw bad('来源笔记不存在')}
      const now=Date.now(),fields=[name,text(value.category,50),status,text(value.price_range,100),text(value.supplier_notes,2000),text(value.note,2000)]
      const commands=[method==='POST'?env.DB.prepare('INSERT INTO xhs_product_candidates(id,user_id,product_name,category,status,price_range,supplier_notes,note,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?)').bind(id,user.userId,...fields,now,now):env.DB.prepare('UPDATE xhs_product_candidates SET product_name=?,category=?,status=?,price_range=?,supplier_notes=?,note=?,updated_at=? WHERE id=? AND user_id=?').bind(...fields,now,id,user.userId)]
      if(sources){
        const hidden=await repo.first(`SELECT count(*) count FROM xhs_candidate_notes cn JOIN xhs_notes n ON n.id=cn.note_id WHERE cn.candidate_id=? AND NOT (${repo.visible})`,id)
        if(sources.length+(hidden?.count??0)>20)throw bad('所有数据模式合计最多关联20篇来源笔记')
        commands.push(env.DB.prepare(`DELETE FROM xhs_candidate_notes WHERE candidate_id=? AND note_id IN (SELECT n.id FROM xhs_notes n WHERE ${repo.visible})`).bind(id))
        for(const source of sources)commands.push(env.DB.prepare('INSERT INTO xhs_candidate_notes(candidate_id,note_id) VALUES(?,?)').bind(id,source))
      }
      await env.DB.batch(commands)
      return json(requestId,(await repo.candidates(user.userId)).find(x=>x.id===id),method==='POST'?201:200)
    }
    throw notFound()
  } catch(error) {
    return error instanceof SelectionError?json(requestId,null,error.status,{code:error.code,message:error.message}):error instanceof RedFoxError?json(requestId,null,502,{code:error.code,message:error.message}):json(requestId,null,500,{code:'INTERNAL_ERROR',message:'请求暂时无法处理，请稍后重试'})
  }
}

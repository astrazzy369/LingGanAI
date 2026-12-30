import {redfoxSlot} from '../../providers/concurrency'
import {waitMs} from '../../providers/runtime'
import type {Env} from '../../../src/worker/selection-env'
import {reserveDaily} from '../../points/daily-safety'
import {HttpRedFoxClient} from '../../integrations/redfox/http-client'
import {RedFoxError} from '../../integrations/redfox/errors'
import {AuthError} from '../../auth/errors'
import {businessDate} from './ranking.service'
import {hotspotSubject,type StoredHotspotPage,type StoredHotspotQuery} from '../../../shared/xhs-hotspots'

type Run={state:'ready'|'fetching'|'complete'|'failed';next_page:number;updated_at:number}
const dayOf=(now:Date)=>businessDate(now,'Asia/Shanghai')
// One paid page per tick. A committed claim survives overlapping clocks and Worker restarts.
export async function syncHotspotPage(env:Env,now=new Date(),source?:Pick<HttpRedFoxClient,'getHotspots'>){
  if(env.XHS_HOTSPOT_SYNC_ENABLED!=='true'||env.XHS_DATA_MODE!=='live'||!env.REDFOX_API_KEY?.trim())return 'disabled'
  const db=env.DB,day=dayOf(now),at=now.getTime()
  const run=await db.prepare('SELECT state,next_page,updated_at FROM xhs_hotspot_sync WHERE day=?').bind(day).first<Run>()
  if(run?.state==='complete'||run?.state==='failed')return run.state
  if(run?.state==='fetching'){
    if(at-run.updated_at<Math.max(120000,await waitMs(env,'radar')+60000))return 'fetching'
    await db.prepare("UPDATE xhs_hotspot_sync SET state='failed',error_code='INTERRUPTED' WHERE day=? AND state='fetching' AND updated_at=?").bind(day,run.updated_at).run()
    return 'interrupted'
  }
  if(!run)await db.prepare("INSERT OR IGNORE INTO xhs_hotspot_sync(day,state,updated_at) VALUES(?,'ready',?)").bind(day,at).run()
  const page=run?.next_page??1
  const claim=await db.prepare("UPDATE xhs_hotspot_sync SET state='fetching',updated_at=? WHERE day=? AND state='ready' AND next_page=?").bind(at,day,page).run()
  if(!claim.meta.changes)return 'busy'
  try{
    const data=await (source??new HttpRedFoxClient({slot:ms=>redfoxSlot(env,'radar',ms),timeoutMs:await waitMs(env,'radar'),apiKey:env.REDFOX_API_KEY,beforeRequest:()=>reserveDaily(env,'system:redfox',{redfox_calls:1})})).getHotspots({page,sort:'updateTime',keyword:''})
    const entries=data.list.map(row=>({...row,subject:hotspotSubject(row.hotName)}))
    if(!entries.length&&page<data.pages)throw new RedFoxError('REDFOX_INVALID_RESPONSE')
    const final=page>=data.pages
    const batch=await db.batch<{state:Run['state']}>([
      db.prepare(`INSERT OR REPLACE INTO xhs_hotspot_entries(day,hot_id,name,subject,heat,created,updated)
        SELECT ?,value->>'$.hotId',value->>'$.hotName',value->>'$.subject',value->>'$.hotView',value->>'$.createTime',value->>'$.updateTime'
        FROM json_each(?) WHERE EXISTS (SELECT 1 FROM xhs_hotspot_sync WHERE day=? AND state='fetching' AND next_page=?)`)
        .bind(day,JSON.stringify(entries),day,page),
      db.prepare(`UPDATE xhs_hotspot_sync SET next_page=?,pages=?,supplier_total=?,updated_at=?,
        state=CASE WHEN ?=0 THEN 'ready' WHEN (SELECT count(*) FROM xhs_hotspot_entries WHERE day=?)=? THEN 'complete' ELSE 'failed' END,
        error_code=CASE WHEN ?=1 AND (SELECT count(*) FROM xhs_hotspot_entries WHERE day=?)<>? THEN 'INCOMPLETE_LIST' END
        WHERE day=? AND state='fetching' AND next_page=? RETURNING state`)
        .bind(page+1,data.pages,data.total,at,Number(final),day,data.total,Number(final),day,data.total,day,page)
    ])
    const state=batch[1].results[0]?.state
    if(state==='complete'){
      // Retain the previous published day while removing older staging data.
      await db.prepare("DELETE FROM xhs_hotspot_sync WHERE day < (SELECT min(day) FROM (SELECT day FROM xhs_hotspot_sync WHERE state='complete' ORDER BY day DESC LIMIT 2))").run()
    }
    return state??'busy'
  }catch(error){
    await db.prepare("UPDATE xhs_hotspot_sync SET state='failed',error_code=? WHERE day=? AND state='fetching' AND next_page=?")
      .bind(error instanceof RedFoxError?error.code:'SYNC_INTERRUPTED',day,page).run()
    throw error
  }
}

export async function readHotspots(db:Env['DB'],query:StoredHotspotQuery,now=new Date()):Promise<StoredHotspotPage>{
  const pinned=query.snapshot??''
  const latest=await db.prepare(`SELECT max(CASE WHEN state='complete' AND (?='' OR day=?) THEN day END) AS snapshot,
    max(CASE WHEN day=? THEN state END) AS syncState FROM xhs_hotspot_sync`).bind(pinned,pinned,dayOf(now)).first<Pick<StoredHotspotPage,'snapshot'|'syncState'>>()
  const snapshot=latest?.snapshot??null,syncState=latest?.syncState??'pending'
  if(pinned&&!snapshot)throw new AuthError(409,'HOTSPOT_SNAPSHOT_EXPIRED','这份热点快照已更新，请重新查询')
  if(!snapshot)return {snapshot,syncState,list:[],total:0,pages:0}
  const clauses=['day=?'],args:string[]=[snapshot]
  if(query.subject){clauses.push('subject=?');args.push(query.subject)}
  if(query.keyword){clauses.push('instr(lower(name),lower(?))>0');args.push(query.keyword.trim())}
  const where=clauses.join(' AND '),order=query.sort==='hotView'?'heat':'updated',size=20
  const [count,rows]=await db.batch<Record<string,unknown>>([
    db.prepare('SELECT count(*) AS total FROM xhs_hotspot_entries WHERE '+where).bind(...args),
    db.prepare(`SELECT hot_id AS hotId,name AS hotName,subject,heat AS hotView,created AS createTime,updated AS updateTime
      FROM xhs_hotspot_entries WHERE ${where} ORDER BY ${order} DESC,hot_id LIMIT ? OFFSET ?`).bind(...args,size,(query.page-1)*size)
  ])
  const total=Number(count.results[0].total)
  return {snapshot,syncState,total,pages:Math.ceil(total/size),list:rows.results as unknown as StoredHotspotPage['list']}
}

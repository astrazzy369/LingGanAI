import type {D1Database} from '@cloudflare/workers-types'
import type {HotspotWorkPage,HotspotWorkQuery} from '../../../shared/xhs-hotspots'
import {AuthError} from '../../auth/errors'
import {RedFoxError} from '../../integrations/redfox/errors'

const day=86400000
function receiptError(code:string){
  const detail=new RedFoxError(code,3801)
  return new AuthError(422,code,detail.message+' 相同查询在本次回执产生后 24 小时内复用记录。')
}

export async function queryHotspotWorks(db:D1Database,q:HotspotWorkQuery,fetchPage:()=>Promise<HotspotWorkPage>,now=Date.now()){
  const key=[q.hotId,q.sort,q.page] as const
  const date=new Date(now+8*3600000).toISOString().slice(0,10)
  const lookup=()=>db.prepare('SELECT result_json FROM xhs_hotspot_work_pages WHERE day=? AND hot_id=? AND sort=? AND page=?').bind(date,...key).first<string>('result_json')
  const cached=await lookup()
  if(cached)return {...JSON.parse(cached) as HotspotWorkPage,cached:true}
  await db.prepare('DELETE FROM xhs_hotspot_work_receipts WHERE expires_at<=?').bind(now).run()
  const claim=await db.prepare("INSERT OR IGNORE INTO xhs_hotspot_work_receipts(hot_id,sort,page,outcome,checked_at,expires_at) SELECT ?,?,?,'pending',?,? WHERE NOT EXISTS(SELECT 1 FROM xhs_hotspot_work_pages WHERE day=? AND hot_id=? AND sort=? AND page=?)")
    .bind(...key,now,now+day,date,...key).run()
  if(!claim.meta.changes){
    const completed=await lookup()
    if(completed)return {...JSON.parse(completed) as HotspotWorkPage,cached:true}
    const existing=await db.prepare('SELECT outcome,checked_at FROM xhs_hotspot_work_receipts WHERE hot_id=? AND sort=? AND page=?').bind(...key).first<{outcome:string;checked_at:number}>()
    if(existing && existing.outcome!=='pending')throw receiptError(existing.outcome)
    throw new AuthError(409,'HOTSPOT_QUERY_PENDING',existing&&now-existing.checked_at>60000?'上次查询回执尚未确认，24 小时内暂缓相同查询。':'相同的热点作品查询已提交，本次未再次请求 RedFox。')
  }
  const release=()=>db.prepare("DELETE FROM xhs_hotspot_work_receipts WHERE hot_id=? AND sort=? AND page=? AND checked_at=? AND outcome='pending'").bind(...key,now).run()
  let page:HotspotWorkPage
  try{page=await fetchPage()}catch(error){
    if(error instanceof RedFoxError&&error.providerStatus===3801){
      await db.prepare('UPDATE xhs_hotspot_work_receipts SET outcome=? WHERE hot_id=? AND sort=? AND page=? AND checked_at=?').bind(error.code,...key,now).run()
      throw receiptError(error.code)
    }
    // An interrupted network request can already have been charged.
    if(!(error instanceof RedFoxError && ['REDFOX_NETWORK_ERROR','REDFOX_TIMEOUT','REDFOX_INVALID_RESPONSE','REDFOX_RESPONSE_TOO_LARGE','REDFOX_UNAVAILABLE'].includes(error.code)))await release()
    throw error
  }
  await db.batch([
    db.prepare('INSERT INTO xhs_hotspot_work_pages(day,hot_id,sort,page,result_json,fetched_at) VALUES(?,?,?,?,?,?)').bind(date,...key,JSON.stringify(page),now),
    db.prepare("DELETE FROM xhs_hotspot_work_receipts WHERE hot_id=? AND sort=? AND page=? AND checked_at=? AND outcome='pending'").bind(...key,now)
  ])
  return {...page,cached:false}
}

import type {Env} from '../../src/worker/env'
import type {Schedule,RedfoxModule} from '../../shared/redfox-schedules'
import {validateSelectionIntegration} from '../../src/worker/integration/xhs-selection'
import {redfoxRuntime} from './settings'
import {syncHotspotPage} from '../services/xhs-selection/hotspot-snapshot'
import {planDailySync} from '../../src/worker/jobs/xhs-selection'
import {planCommentSubmissions,planDueCommentResults,publishCommentOutbox} from '../../src/worker/jobs/xhs-selection/comments'

export function due(schedule:Schedule,at:Date,catchUp=false){
  if(!schedule.enabled)return false
  const local=new Date(at.getTime()+8*3600000)
  if(schedule.frequency==='weekly'&&(local.getUTCDay()||7)!==schedule.weekday)return false
  const time=local.toISOString().slice(11,16)
  if(schedule.frequency==='hourly')return time.slice(3)===schedule.time.slice(3)
  return catchUp?time>=schedule.time:time===schedule.time
}
export async function runRedfoxMinute(host:Env,now:Date,trigger?:string){
  const {env,schedules,managed}=await redfoxRuntime(host)
  let delivered=0
  const failures:unknown[]=[]
  const modules:Exclude<RedfoxModule,'hotspots'>[]=['ranking','compensation','submit','poll']
  const legacy={ranking:env.XHS_SYNC_MAIN_CRON??'0 12 * * *',compensation:env.XHS_SYNC_COMPENSATION_CRON??'0 14 * * *',submit:env.XHS_COMMENT_SUBMIT_CRON??'0 15 * * *',poll:env.XHS_COMMENT_POLL_CRON??'15 * * * *'}
  for(const name of modules){
    const slot=trigger&&!managed?trigger===legacy[name]:(!trigger||trigger==='* * * * *')&&due(schedules[name],now)
    if(!slot||!schedules[name].enabled||env.XHS_DATA_MODE!=='live')continue
    validateSelectionIntegration(env)
    const id=now.toISOString().slice(0,16)+':'+name
    const claim=await env.DB.prepare('INSERT OR IGNORE INTO xhs_local_clock(delivery_id,created_at) VALUES(?,?)').bind(id,now.getTime()).run()
    if(!claim.meta.changes)continue
    try{
      if(name==='ranking'||name==='compensation'){
        // A compensation window on a non-ranking day must not create a new paid ranking plan.
        const date=new Date(now.getTime()+8*3600000).toISOString().slice(0,10)
        const planned=name==='ranking'||!managed||await env.DB.prepare("SELECT 1 FROM xhs_sync_runs WHERE business_date=? AND phase='main'").bind(date).first()
        if(planned)await planDailySync(env,name==='ranking'?'main':'compensation',now)
      }
      if(name==='submit')await planCommentSubmissions(env,now)
      if(name==='poll'){
        await planDueCommentResults(env,now)
        if(schedules.submit.enabled)await publishCommentOutbox(env,now,{operation:'submit'})
      }
      delivered++
    }catch(error){failures.push(error)}
  }
  if(now.getUTCMinutes()===0)await env.DB.prepare('DELETE FROM xhs_local_clock WHERE created_at<?').bind(now.getTime()-7*86400000).run()
  const hotspots=(!trigger||trigger==='* * * * *')&&due(schedules.hotspots,now,true)?await syncHotspotPage(env,now):'disabled'
  if(failures.length)throw failures[0]
  return {delivered,hotspots}
}

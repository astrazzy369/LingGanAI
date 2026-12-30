import {summarizeNavigation} from '../../shared/navigation-performance'
import type {Env} from '../../src/worker/env'
import {cloudflareTelemetry} from './cloudflare'

type Route={route:string;hits:number;errors:number;slow:number;avgMs:number}
type Warning={kind:string;observed:number;threshold:number;created_at:number}
type Platform=Awaited<ReturnType<typeof cloudflareTelemetry>>
const five=300000
// Cache only aggregate platform readings. Never retain request data or credentials.
let snapshot:{scope:string;time:number;reading:Promise<Platform>}|undefined
export function platformReading(env:Env,now:number){
 if(!env.CF_ANALYTICS_TOKEN||!env.CF_ACCOUNT_ID)return cloudflareTelemetry(env,now)
 const scope=JSON.stringify([env.APP_ENV,env.CF_ACCOUNT_ID,env.CF_WORKER_SCRIPT,env.CF_R2_BUCKET_NAME,env.CF_D1_DATABASE_ID,env.CF_QUEUE_ID,env.CF_CONTAINER_APPLICATION_ID])
 if(!snapshot||snapshot.scope!==scope||now<snapshot.time||now-snapshot.time>=five)
  snapshot={scope,time:now,reading:cloudflareTelemetry(env,now)}
 return snapshot.reading
}
export async function resources(env:Env,now:number,platform?:Platform){
 const db=env.DB
 const [byRoute,previews]=await Promise.all([
  db.prepare(`SELECT route,count(*) hits,sum(status>=500) errors,sum(duration_ms>=3000) slow,
    round(avg(duration_ms)) avgMs,max(duration_ms) peakMs,group_concat(navigation_sample) samples FROM (SELECT method||' '||route AS route,status,duration_ms,navigation_sample FROM request_logs
    WHERE created_at>=? AND created_at<=? ORDER BY created_at DESC,id DESC LIMIT 2000)
    GROUP BY route ORDER BY hits DESC,route`).bind(now-five,now).all<Route & {samples:string|null;peakMs:number}>(),
  db.prepare(`SELECT count(*) tasks,coalesce(sum(state='ready'),0) ready,coalesce(sum(state='skipped'),0) skipped,
   coalesce(sum(state='failed'),0) failed,coalesce(sum(CASE WHEN state='ready' THEN original_bytes-display_bytes ELSE 0 END),0) saved,
   (SELECT count(*) FROM display_previews WHERE state IN ('waiting','running')) pending
   FROM display_previews WHERE updated_at>=?`).bind(now-86400000).first<{tasks:number;ready:number;skipped:number;failed:number;saved:number;pending:number}>()
 ])
 const navigation=summarizeNavigation(byRoute.results.flatMap(row=>row.samples?.split(',')??[]))
 const routes=byRoute.results.map(({samples,...row})=>row)
 const sum=(key:'hits'|'slow'|'errors')=>routes.reduce((n,row)=>n+row[key],0)
 const hits=sum('hits'),errors=sum('errors'),slow=sum('slow')
 const cpuUs=platform?.resources.find(x=>x.name==='workers')?.metrics.cpuTimeP99
 const current:Warning[]=[]
 function check(kind:string,observed:number,threshold:number){
  if(observed>=threshold)current.push({kind,observed,threshold,created_at:now})
 }
 check('requests',hits,500)
 check('route',routes[0]?.hits??0,200)
 check('errors',errors,5)
 check('slow',slow,10)
 check('backlog',previews?.pending??0,50)
 check('failures',previews?.failed??0,3)
 if(cpuUs!=null)check('cpu',cpuUs/1000,50)
 if(current.length)await db.batch(current.map(a=>db.prepare(
  'INSERT OR IGNORE INTO resource_warnings(kind,slot,observed,threshold,created_at) VALUES(?,?,?,?,?)'
 ).bind(a.kind,Math.floor(now/3600000),a.observed,a.threshold,now)))
 const recent=await db.prepare('SELECT kind,observed,threshold,created_at FROM resource_warnings WHERE created_at>=? ORDER BY slot DESC,created_at DESC LIMIT 12').bind(now-86400000).all<Warning>()
 return {navigation,at:now,hits,errors,slow,truncated:hits===2000,routes:routes.slice(0,6),previews,current,recent:recent.results}
}
let nextCheck=0
export async function watchResources(env:Env,now=Date.now()){
 if(now<nextCheck)return
 nextCheck=now+five
 try{
  // Across cold isolates claim at most one sampling run per five minutes.
  const lock=await env.DB.prepare(`INSERT INTO system_settings(key,value_json,version,created_at,updated_at)
    VALUES('ops.resource.sample','true',1,?,?) ON CONFLICT(key) DO UPDATE SET updated_at=excluded.updated_at
    WHERE system_settings.updated_at<=?`).bind(now,now,now-five+1000).run()
  if(!lock.meta.changes)return
  await resources(env,now,await platformReading(env,now))
  if(new Date(now).getUTCMinutes()<5){
   await env.DB.batch([
    env.DB.prepare('DELETE FROM resource_warnings WHERE slot<?').bind(Math.floor(now/3600000)-168),
    env.DB.prepare("DELETE FROM display_previews WHERE object_key IN (SELECT object_key FROM display_previews WHERE updated_at<? AND state IN ('skipped','ready','failed') ORDER BY updated_at LIMIT 200)").bind(now-7*86400000)
   ])
  }
 }catch{console.warn('RESOURCE_MONITOR_UNAVAILABLE')}
}

import type {Env} from '../../src/worker/env'
import {createAuth,requireSession} from '../auth/http'
import {AuthError} from '../auth/errors'
import {json} from '../http/response'
export async function handleDashboard(request:Request,env:Env,requestId:string){
 const url=new URL(request.url);if(url.pathname!=='/api/v1/dashboard/summary')return null
 const session=await requireSession(request,createAuth(request,env))
 if(request.method!=='GET')throw new AuthError(405,'METHOD_NOT_ALLOWED','统计只支持读取')
 const values=url.searchParams.getAll('days'),days=values.length?Number(values[0]):30
 if(values.length>1||values.length&& !['7','30'].includes(values[0])||![7,30].includes(days)||[...url.searchParams.keys()].some(k=>k!=='days'))throw new AuthError(400,'INVALID_STATISTICS_QUERY','请选择近7天或近30天')
 const now=Date.now(),day=86400000,offset=8*3600000,start=Math.floor((now+offset)/day)*day-offset-(days-1)*day
 // Counts are generation records, never file rows or saved work copies. Video
 // provider mirrors and packaging steps must not increase the totals twice.
 const row=await env.DB.prepare(`WITH successful AS (
 SELECT CASE WHEN p.capability IN ('image_generation','image_edit') AND p.creation_kind='images' THEN 'images' ELSE 'copywriting' END AS kind
 FROM provider_runs p WHERE p.user_id=? AND p.kind='text' AND p.creation_task_id IS NOT NULL AND p.status='succeeded' AND p.result_json IS NOT NULL AND p.created_at>=? AND p.created_at<=?
 AND ((p.capability IN ('image_generation','image_edit') AND p.creation_kind='images') OR (p.capability='text' AND p.feature IN ('copywriting','copywriting-personal') AND p.creation_kind='copywriting'))
 AND NOT EXISTS(SELECT 1 FROM video_jobs v WHERE v.id=p.id)
 UNION ALL SELECT 'videos' FROM video_jobs WHERE user_id=? AND kind='live' AND status='succeeded' AND output_asset_id IS NOT NULL AND created_at>=? AND created_at<=?
 ) SELECT COALESCE(SUM(kind='images'),0) AS images,COALESCE(SUM(kind='videos'),0) AS videos,COALESCE(SUM(kind='copywriting'),0) AS copywriting,COUNT(*) AS succeeded FROM successful`).bind(session.user.id,start,now,session.user.id,start,now).first<{images:number;videos:number;copywriting:number;succeeded:number}>()
 return json(requestId,200,{days,timeZone:'Asia/Shanghai',from:start,to:now,updatedAt:now,counts:{images:Number(row?.images??0),videos:Number(row?.videos??0),copywriting:Number(row?.copywriting??0),succeeded:Number(row?.succeeded??0)}})
}

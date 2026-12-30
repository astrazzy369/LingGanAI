import {safeSample} from '../../shared/navigation-performance'
import type {Env} from '../../src/worker/env'

// Store only route structure. Dynamic identifiers, tokens and query strings
// never enter request logs.
const routeWords=new Set([
 'hotspots','inspiration-templates','inspiration-categories','images','imported','jobs','points','balance','estimate','notifications','unread','image-creations','image-batches','copywriting','selection','commerce','boards','models','plans','bindings','dashboard','hot-titles','platform-metrics',
 'photo-wash','next','image-provenance','openai','google','manual',
 'xhs-selection','rankings','summary','notes','metrics','comments','analysis','comment-notes','saved-notes','candidates','import-product','trends','sync-status','errors','run-schedule','comment-plan','comment-poll','comment-candidates','comment-status','status','internal','selection-clock',
 'api','v1','admin','auth','config','me','login','logout','register','request-code',
 'password','forgot','reset','change','sessions','revoke-all','dashboard','overview',
 'usage','platform-metrics','users','disable','enable','revoke-sessions','invites',
 'revoke','settings','detail','storage','policies','preview-bulk-policy',
 'apply-bulk-policy','cleanup-runs','tasks','retry','logs','audit-logs','providers',
 'openai','credentials','credential','test','models','refresh','model-mapping','model-bindings','runtime-settings','model-limits','model-classification',
 'model-catalog','prompts','features','versions','publish','rollback','preview',
 'assets','upload-intents','upload','complete','download','download-links',
 'public-downloads','files','products','works','inspiration-posts','activities',
 'topics','hot-titles','workspace','restore','copy','video-jobs','media-jobs','motion-jobs',
 'probes','requests','dispatch','cancel','work','health','live','shortcut-sessions','manifest','video','batch','saved',
])

export function loggedRoute(path:string){
 return path.split('/').map(part=>part===''?'':routeWords.has(part)?part:':id').join('/').slice(0,300)
}

export async function recordRequest(env:Env,request:Request,id:string,status:number,started:number){
 if(!env.DB)return
 const path=new URL(request.url).pathname
 if(!path.startsWith('/api/'))return
 const now=Date.now()
 const method=['GET','POST','PUT','PATCH','DELETE','HEAD','OPTIONS'].includes(request.method)?request.method:'OTHER'
 await env.DB.prepare('INSERT INTO request_logs(id,method,route,status,duration_ms,created_at,expires_at,navigation_sample) VALUES(?,?,?,?,?,?,?,?)')
  .bind(id,method,loggedRoute(path),status,Math.max(0,now-started),now,now+30*86400000,status===200&&request.headers.has('X-Studio-Account')?safeSample(request.headers.get('X-Studio-Navigation')):null).run()
}

export async function cleanupRequestLogs(env:Env){
 await env.DB.prepare('DELETE FROM request_logs WHERE id IN (SELECT id FROM request_logs WHERE expires_at<=? ORDER BY expires_at LIMIT 500)')
  .bind(Date.now()).run()
 // Retain bulk-operation history for the ordinary 30-day log window. The
 // preview's 10-minute authorization expiry is independent of this retention.
 // The foreign key cascades the private group snapshots in the same statement.
 await env.DB.prepare('DELETE FROM storage_bulk_previews WHERE id IN (SELECT id FROM storage_bulk_previews WHERE created_at<=? ORDER BY created_at LIMIT 20)')
  .bind(Date.now()-30*86400000).run()
}

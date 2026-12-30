import {handleJobs} from '../../server/jobs/http'
import {wake} from '../../server/jobs/queue'
import {watchCapture} from '../../server/jobs/capture-timeout'
import {localExecution} from '../../server/jobs/local-runtime'
import {scheduleExecution} from '../../server/jobs/executor'
export {JobExecutor} from '../../server/jobs/executor'
import {processJob} from '../../server/jobs/runner'
import {helpCenter} from '../../server/help'
import {announcements} from '../../server/announcements'
import {titleVariants} from '../../server/title-variants'
import {hotTitles} from '../../server/hot-titles'
import {dispatchAlertMail} from '../../server/email/alerts'
import {guardAdminRequest,controls,type ConfirmedChange} from '../../server/admin/controls'
import {usageReport} from '../../server/admin/usage-alerts'
import {handleInspirationTemplates} from '../../server/inspiration-templates/http'
import {cleanupTemplateMedia} from '../../server/inspiration-templates/cleanup'
import {handleTopicRecommendations} from '../../server/topic-recommendations/http'
import {handleNotifications,captureRequestNotifications} from '../../server/notifications/http'
import {cleanupNotifications} from '../../server/notifications/service'
import {handleDashboard} from '../../server/dashboard/http'
import {handleShortcutInstallation} from '../../server/downloads/install-http'
import {handleImageProvenance} from '../../server/image-provenance/http'
import {handlePhotoWash} from '../../server/photo-wash/http'
import {redfoxRuntime} from '../../server/selection/settings'
import {handleSelectionHost,selectionModule,selectionQueueNames} from '../../server/selection/host'
import {handleSelectionClock} from '../../server/selection/clock'
import {handleReferencePlans} from '../../server/reference-plans/http'
import {handlePromptOptimizations} from '../../server/prompt-optimizations/http'
import {sweepPhotoJobs} from '../../server/jobs/photo-reconcile'
import {recoverDelivery,sweepDeliveries} from '../../server/recovery/worker'
import {recoverHd} from '../../server/notes/hd-billing'
import {handleNotes} from '../../server/notes/http'
import {handleImageAnalyses} from '../../server/image-analyses/http'
import {handleFullNoteEdits} from '../../server/full-note-edits/http'
import {handleImageBatches} from '../../server/image-batches/http'
import {handleImageCreations} from '../../server/image-creations/http'
import {handleCopywriting} from '../../server/copywriting/http'
import {handleProviderRuns} from '../../server/providers/runs-http'
import {handlePrompts} from '../../server/prompts/http'
import {handleProviders} from '../../server/providers/http'
import { handleAssets } from '../../server/assets/http'
import { handleWorkDelivery } from '../../server/business/work-delivery'
import { contentPlans } from '../../server/business/content-plans'
import { studioOperations } from '../../server/admin/studio-operations'
import { handleBusiness } from '../../server/business/http'
import type { Env } from './env'
import { json } from '../../server/http/response'
import {guestCovers} from '../../server/inspiration-templates/guest'
import { handleAuth, createAuth, cookieToken, verifyPrivateResponse } from '../../server/auth/http'
import { AuthError } from '../../server/auth/errors'
import { cleanupAccounts } from '../../server/auth/cleanup'
import {cleanupAssets} from '../../server/assets/cleanup'
import {handleDownloads} from '../../server/downloads/http'
import {handlePhotoSyncApi,handlePhotoSyncDav} from '../../server/photosync/http'
import {handleVideos} from '../../server/videos/http'
import {consumeVideos,recoverVideos} from '../../server/videos/queue'
import {handleMedia} from '../../server/media/http'
import {MediaService} from '../../server/media/service'
import type {MessageBatch} from '@cloudflare/workers-types'
import {allowedModules,defaultPolicy,isModulePolicy} from '../../shared/module-access'
import {previewObject,processGallery} from '../../server/commerce/gallery-preview'
import {galleryHttp} from '../../server/commerce/gallery'
import {commerceHttp} from '../../server/commerce/http'
import {recoverCommerce} from '../../server/commerce/billing'
import {handlePoints} from '../../server/points/http'
import {handleAdminManagement} from '../../server/admin/core'
import {handleAdminStorage} from '../../server/admin/storage'
import {handleAdminTaskActions} from '../../server/admin/task-actions'
import {recordRequest,cleanupRequestLogs} from '../../server/admin/request-logs'

import {drainDisplays} from '../../server/assets/auto-preview'
import {protection,trafficReport} from '../../server/admin/traffic'
export {authenticatedRequestOwner} from '../../server/auth/http'
import {watchResources} from '../../server/admin/resource-monitor'
function withDisplayWake(env:Env,ctx:{waitUntil(job:Promise<unknown>):void}):Env{
 let active=false
 return {...env,wakeDisplays(){
  if(active)return
  active=true
  ctx.waitUntil(drainDisplays(env).catch(()=>console.warn('DISPLAY_PROCESSING_DELAYED')).finally(()=>{active=false}))
 }}
}

async function route(request: Request, env: Env, requestId: string, approval: ConfirmedChange|undefined, defer?: (job:Promise<unknown>)=>void): Promise<Response> {
  const path = new URL(request.url).pathname
  if(path.startsWith('/assets/gallery-v1/'))return previewObject(request,env)
  if(request.method==='GET'&&path==='/api/v1/admin/origin-traffic')return trafficReport(request,env,requestId)
  if(path.startsWith('/api/v1/')){
    const blocked=protection(request,env)
    if(blocked)return blocked
  }
  if(path.startsWith('/canvas-static/'))return new Response(null,{status:404})
  if(path==='/api/v1/gallery'||path==='/api/v1/admin/gallery')return galleryHttp(request,env,requestId,defer)
  if(path==='/app/commerce/editor'||path.startsWith('/d/commerce/')||path.startsWith('/api/v1/commerce/'))return commerceHttp(request,env)
  if(path==='/photosync'||path.startsWith('/photosync/'))return handlePhotoSyncDav(request,env)
  if(path==='/api/v1/photosync')return handlePhotoSyncApi(request,env,requestId)
  if (path === '/api' || path.startsWith('/api/')) {
    const control=await controls(request,env,requestId)
    if(control)return control
    if(request.method==='GET'&&(path==='/api/v1/guest/covers'||path.startsWith('/api/v1/guest/covers/')))return guestCovers(env,path)
    const helpResponse=await helpCenter(request,env,requestId)
    if(helpResponse)return helpResponse
    const announcementResponse=await announcements(request,env,requestId)
    if(announcementResponse)return announcementResponse
    const variantResponse=await titleVariants(request,env,requestId)
    if(variantResponse)return variantResponse
    const titleResponse=await hotTitles(request,env,requestId)
    if(titleResponse)return titleResponse
    const inspirationTemplates=await handleInspirationTemplates(request,env,requestId)
    if(inspirationTemplates)return inspirationTemplates
    const notifications=await handleNotifications(request,env,requestId)
    if(notifications)return notifications
    const dashboard=await handleDashboard(request,env,requestId)
    if(dashboard)return dashboard
    const installation=await handleShortcutInstallation(request,env,requestId)
    if(installation)return installation
    const selectionClock=await handleSelectionClock(request,env,requestId)
    if(selectionClock){
      if(defer&&env.APP_ENV==='local')defer(localExecution(env).then(active=>active?undefined:sweepDeliveries(env)).catch(()=>console.warn('DELIVERY_MAINTENANCE_FAILED')))
      return selectionClock
    }
    const radar=await handleSelectionHost(request,env,requestId)
    if(radar)return radar
    const pointsResponse=await handlePoints(request,env,requestId,approval)
    if(pointsResponse)return pointsResponse
    const adminTaskResponse=await handleAdminTaskActions(request,env,requestId)
    if(adminTaskResponse)return adminTaskResponse
    const adminStorageResponse=await handleAdminStorage(request,env,requestId)
    if(adminStorageResponse)return adminStorageResponse
    const adminResponse=await handleAdminManagement(request,env,requestId)
    if(adminResponse)return adminResponse
    const provenanceResponse=await handleImageProvenance(request,env,requestId)
    if(provenanceResponse)return provenanceResponse
    const washResponse=await handlePhotoWash(request,env,requestId)
    if(washResponse)return washResponse
    const mediaResponse=await handleMedia(request,env,requestId)
    if(mediaResponse)return mediaResponse
    const videoResponse=await handleVideos(request,env,requestId)
    if(videoResponse)return videoResponse
    const downloadResponse=await handleDownloads(request,env,requestId)
    if(downloadResponse)return downloadResponse
    const optimizationResponse=await handlePromptOptimizations(request,env,requestId)
    if(optimizationResponse)return optimizationResponse
    const planResponse=await handleReferencePlans(request,env,requestId)
    if(planResponse)return planResponse
    const analysisResponse=await handleImageAnalyses(request,env,requestId)
    if(analysisResponse)return analysisResponse
    const jobResponse=await handleJobs(request,env,requestId)
    if(jobResponse)return jobResponse
    const noteResponse=await handleNotes(request,env,requestId,defer)
    if(noteResponse)return noteResponse
    const editResponse=await handleFullNoteEdits(request,env,requestId)
    if(editResponse)return editResponse
    const fullNoteResponse=await handleImageBatches(request,env,requestId,'full-note')
    if(fullNoteResponse)return fullNoteResponse
    const batchResponse=await handleImageBatches(request,env,requestId)
    if(batchResponse)return batchResponse
    const imageResponse=await handleImageCreations(request,env,requestId)
    if(imageResponse)return imageResponse
    const topicResponse=await handleTopicRecommendations(request,env,requestId)
    if(topicResponse)return topicResponse
    const creationResponse=await handleCopywriting(request,env,requestId)
    if(creationResponse)return creationResponse
    const runResponse=await handleProviderRuns(request,env,requestId)
    if(runResponse)return runResponse
    const promptResponse=await handlePrompts(request,env,requestId)
    if(promptResponse)return promptResponse
    const providerResponse=await handleProviders(request,env,requestId)
    if(providerResponse)return providerResponse
    if(path==='/api/v1/work-delivery'||path==='/api/v1/admin/work-delivery')return handleWorkDelivery(request,env,requestId)
    if(path==='/api/v1/content-plans'||path.startsWith('/api/v1/content-plans/'))return contentPlans(request,env,requestId)
    if(path==='/api/v1/admin/studio-operations'||path==='/api/v1/studio-support')return studioOperations(request,env,requestId)
    const authResponse = await handleAuth(request,env,requestId,defer)
    if (authResponse) return authResponse
    const assetResponse=await handleAssets(request,env,requestId)
    if(assetResponse)return assetResponse
    const businessResponse=await handleBusiness(request,env,requestId)
    if(businessResponse)return businessResponse
    if (path !== '/api/v1/health') return json(requestId, 404, null, 'NOT_FOUND', '接口不存在或尚未开放')
    if (!['GET', 'HEAD'].includes(request.method)) {
      const response = json(requestId, 405, null, 'METHOD_NOT_ALLOWED', '不支持此请求方式')
      response.headers.set('Allow', 'GET, HEAD')
      return response
    }
    return json(requestId, 200, { service:'linggan-community', stage:'local', status: 'ok' })
  }

  if (!['GET', 'HEAD'].includes(request.method)) return new Response('Method not allowed', { status: 405, headers: { Allow: 'GET, HEAD' } })
  if (path === '/index.html') return new Response(null, {status: 301, headers: {Location: '/' + new URL(request.url).search, 'Cache-Control':'no-store'}})
  if(path==='/robots.txt')return new Response('User-agent: *\nDisallow: /\n')
  if(path==='/app/sw.js'){
    const script=await env.ASSETS.fetch(new Request(new URL('/assets/linggan-sw.js',request.url)))
    if(script.status!==200||!script.headers.get('content-type')?.includes('javascript'))return new Response(null,{status:404})
    return new Response(script.body,{headers:{'Content-Type':'text/javascript;charset=utf-8','Cache-Control':'no-store','Service-Worker-Allowed':'/app/','Content-Security-Policy':"default-src 'none'; connect-src 'self'"}})
  }
  const isAsset = path.startsWith('/assets/')
  const isCompatibilityPage = path === '/笔记创作.html' || path === encodeURI('/笔记创作.html')
  const looksLikeFile = /\/[^/]+\.[^/]+$/.test(path)
  const isPage = path === '/index.html' || isCompatibilityPage || !looksLikeFile && (
    path === '/' || /^\/(app|admin|d)(\/|$)/.test(path)
    || ['/login', '/register', '/forgot-password','/forbidden'].includes(path)
  )
  if (!isAsset && !isPage) return new Response('Not found', { status: 404 })
  if (!isAsset && looksLikeFile && !isCompatibilityPage && path !== '/index.html') return new Response('Not found',{status:404})
  if (isCompatibilityPage) return new Response(null,{status:302,headers:{Location:'/app/full-note','Cache-Control':'no-store'}})
  // Hard reloads reach the Worker before Vue can select the guest workspace.
  if (['/app','/app/','/app/home/'].includes(path)) {
    return new Response(null,{status:302,headers:{Location:'/app/home'+new URL(request.url).search,'Cache-Control':'no-store'}})
  }
  if (/^\/(app|admin)(\/|$)/.test(path) && path !== '/admin/login' && path !== '/app/home') {
    const session = await createAuth(request,env).session(cookieToken(request))
    if (!session) return new Response(null,{status:302,headers:{Location:`${path.startsWith('/admin')?'/admin/login?':'/app/home?account=login&'}redirect=${encodeURIComponent(path+new URL(request.url).search)}`,'Cache-Control':'no-store'}})
    if (path.startsWith('/admin') && session.user.role !== 'admin') return new Response('没有管理员权限。请返回工作台。',{status:403,headers:{'Content-Type':'text/plain; charset=utf-8','Cache-Control':'no-store'}})
  }
  const response = await env.ASSETS.fetch(request)
  if (isAsset && response.headers.get('content-type')?.includes('text/html')) return new Response('Not found', { status: 404 })
  return response
}

export default {
  async scheduled(controller:{cron?:string;scheduledTime?:number}|undefined,env:Env){
    // A radar fault must not suppress the host's account/storage/video recovery.
    const hostMaintenance=(async()=>{await cleanupAccounts(env.DB);await cleanupRequestLogs(env);await cleanupNotifications(env);await cleanupAssets(env);await recoverVideos(env);if(env.VIDEO_QUEUE){await new MediaService(env).recover();await new MediaService(env,'','','android').recover()}})()
    const jobs:Promise<unknown>[]=[hostMaintenance,cleanupTemplateMedia(env),drainDisplays(env),processGallery(env)]
    if((env as Env&{COMMUNITY_OFFLINE?:string}).COMMUNITY_OFFLINE==='0')jobs.push(recoverHd(env),sweepPhotoJobs(env).finally(()=>wake(env)),sweepDeliveries(env),recoverCommerce(env))
    const settled=await Promise.allSettled(jobs)
    const failed=settled.find((result):result is PromiseRejectedResult=>result.status==='rejected')
    if(failed)throw failed.reason
  },
  async queue(batch:MessageBatch<{jobId:string}>,env:Env,ctx?:{waitUntil(job:Promise<unknown>):void}){
    if(ctx)env=withDisplayWake(env,ctx)
    // Only accept the queues assigned to this environment.
    const stage=env.APP_ENV??'local'
    const jobsLane=batch.queue==='linggan-studio-tasks-'+stage||batch.queue==='linggan-capture-'+stage
    if(!batch.queue||batch.queue===(env.VIDEO_QUEUE_NAME??'linggan-video-'+stage)||jobsLane){
      const isolated=await localExecution(env)
      for(const message of batch.messages){
        const key=message.body?.jobId
        // The executor scans durable records, including messages lost during HMR.
        // Capture and the Live coordinator keep their own queues.
        if(isolated&&(key?.startsWith?.('delivery-')||/^[a-f0-9-]{36}$/i.test(key)||
          batch.queue==='linggan-studio-tasks-local'&&key?.startsWith?.('studio-'))){
          message.ack()
        }else if(message.body?.jobId?.startsWith?.('delivery-')){
          try{await recoverDelivery(env,message.body.jobId.slice(9));message.ack()}
          catch{message.retry({delaySeconds:30})}
        }else if(message.body?.jobId?.startsWith?.('capture-watch-')){
          try{
            const user=await watchCapture(env,message.body.jobId.slice('capture-watch-'.length))
            if(user)await wake(env,user)
            message.ack()
          }catch{message.retry({delaySeconds:30})}
        }else if(message.body?.jobId?.startsWith?.('studio-')){
          try{
            const id=message.body.jobId.slice(7)
            // A per-job alarm lets the next account start without waiting for this delivery.
            if(env.JOB_EXECUTORS&&jobsLane){
              await scheduleExecution(env.JOB_EXECUTORS,id)
            }else await processJob(env,id)
            message.ack()
          }catch{message.retry({delaySeconds:30})}
        }else if(env.JOB_EXECUTORS&&/^[a-f0-9-]{36}$/i.test(message.body?.jobId)){
          // Keep long video requests and downloads off other owners' delivery path.
          try{
            const id='video-'+message.body.jobId
            await scheduleExecution(env.JOB_EXECUTORS,id)
            message.ack()
          }catch{message.retry({delaySeconds:30})}
        }else await consumeVideos({...batch,messages:[message]},env)
      }
      return
    }
    if(batch.queue===(env.XHS_RANKING_QUEUE_NAME??selectionQueueNames.ranking)||batch.queue===(env.XHS_COMMENTS_QUEUE_NAME??selectionQueueNames.comments))await selectionModule(undefined,env).queue(batch,(await redfoxRuntime(env)).env)
  },
  async fetch(request: Request, env: Env, context?:{waitUntil(job:Promise<unknown>):void}): Promise<Response> {
    if(context)env=withDisplayWake(env,context)
    const requestId = crypto.randomUUID(),started=Date.now()
    let confirmed=false
    let response: Response
    if(request.method==='POST')await captureRequestNotifications(request,env,true)
    try {
      const decision=await guardAdminRequest(request,env,requestId)
      if(decision instanceof Response)response=decision
      else{
        confirmed=decision!==undefined
        response=await route(request,env,requestId,decision,context?job=>context.waitUntil(job):undefined)
      }
      if(response.ok){
        try{await verifyPrivateResponse(request,env)}
        catch(error){
          void response.body?.cancel().catch(()=>{})
          throw error
        }
      }
    } catch (error) {
      response = error instanceof AuthError ? json(requestId,error.status,null,error.code,error.message) : json(requestId, 500, null, 'INTERNAL_ERROR', '请求暂时无法处理，请稍后重试')
      if (error instanceof AuthError && error.retryAfter) response.headers.set('Retry-After',String(error.retryAfter))
    }
    if(confirmed)await env.DB.prepare('UPDATE admin_changes SET status=? WHERE id=?').bind(response.status,requestId).run().catch(()=>{})
    // Content-hashed canvas build files only. No user files, HTML, or API payloads.
    if(response.status===200&&request.method==='GET'&&/^\/api\/v1\/commerce\/assets\/[\w.-]+-[\w-]{8,}\.(?:js|css|woff2|png|webp|jpg|svg)$/.test(new URL(request.url).pathname)){
      const headers=new Headers(response.headers)
      headers.set('Cache-Control','private, max-age=31536000, immutable')
      headers.set('X-Content-Type-Options','nosniff')
      headers.set('Cross-Origin-Resource-Policy','same-origin')
      headers.set('X-Frame-Options','DENY')
      headers.set('Referrer-Policy','strict-origin-when-cross-origin')
      return new Response(response.body,{headers})
    }
    if(response.ok&&context){
      const endpoint=new URL(request.url).pathname
      const login=endpoint==='/api/v1/auth/login'
      if(login||(env.APP_ENV==='local'&&['/api/v1/account-alerts','/api/v1/admin/usage-alerts/check','/api/v1/admin/usage-alerts'].includes(endpoint))){
        context.waitUntil(dispatchAlertMail(env,login).catch(()=>{console.warn('ALERT_MAIL_PROCESSING_FAILED')}))
      }
    }
    if(context&&env.APP_ENV==='production'&&response.ok&&new URL(request.url).pathname.startsWith('/api/v1/'))context.waitUntil(watchResources(env))
    const notificationCapture=captureRequestNotifications(request,env)
    if(context)context.waitUntil(notificationCapture)
    else await notificationCapture
    const logging=recordRequest(env,request,requestId,response.status,started).catch(()=>{})
    if(context)context.waitUntil(logging)
    else await logging
    const headers = new Headers(response.headers)
    headers.set('X-Content-Type-Options', 'nosniff')
    const publicDownload=/^\/(d\/|api\/v1\/(?:public-downloads|live\/shortcut-sessions)\/)/.test(new URL(request.url).pathname)
    headers.set('Referrer-Policy', publicDownload?'no-referrer':'strict-origin-when-cross-origin')
    const path=new URL(request.url).pathname
    headers.set('X-Robots-Tag','noindex, nofollow')
    if(publicDownload||/^\/(app|admin|api)(\/|$)/.test(path)){
      if(!headers.get('Cache-Control')?.includes('no-store'))headers.set('Cache-Control','no-store')
      headers.set('X-Frame-Options','DENY')
      headers.set('Cross-Origin-Resource-Policy','same-origin')
    }
    return new Response(request.method === 'HEAD' ? null : response.body, { status: response.status, headers })
  },
}

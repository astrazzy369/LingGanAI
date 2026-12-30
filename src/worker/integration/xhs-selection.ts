import type { Env,SyncQueueBatch } from '../selection-env'
import type { AuthContext } from '../../../server/services/xhs-selection/auth'
import { StudioAuthAdapter,SelectionError } from '../../../server/services/xhs-selection/auth'
import { handleSelectionWithAuth,isSelectionRequest,json } from '../routes/xhs-selection/index'
import { consumeRankingQueue,runScheduledSync } from '../jobs/xhs-selection/index'
import { consumeCommentQueue,runCommentSchedule } from '../jobs/xhs-selection/comments'
import { enabledCategories,rankingBudget,maximumRetries,retryBackoff,scheduleConfig } from '../../../server/services/xhs-selection/config'
import { commentConfig,commentScheduleConfig,commentsEnabled } from '../../../server/services/xhs-selection/comment-config'
import {syncHotspotPage} from '../../../server/services/xhs-selection/hotspot-snapshot'

export interface SelectionModuleOptions {
  /** Resolve only from the host's verified server session. Never trust user/role headers. */
  resolveSession:(request:Request)=>Promise<AuthContext|null>
  queueNames:{ranking:string;comments:string}
}
const configError=()=>new SelectionError('INTEGRATION_CONFIG',503,'选品雷达宿主接入配置不正确，请联系管理员')
export function validateSelectionIntegration(env:Env){
  if(!['local','staging','production'].includes(env.APP_ENV))throw configError()
  if(env.APP_ENV!=='local'&&(env.DEV_AUTH_ENABLED==='true'||env.XHS_DATA_MODE!=='live'))throw configError()
  if(env.XHS_DATA_MODE&&!['sample','live'].includes(env.XHS_DATA_MODE))throw configError()
  for(const flag of [env.XHS_SYNC_ENABLED,env.XHS_COMMENT_ENABLED,env.DEV_AUTH_ENABLED])if(flag!==undefined&&!['true','false'].includes(flag))throw configError()
  if(env.XHS_SYNC_ENABLED==='true'&&(env.XHS_DATA_MODE!=='live'||typeof env.XHS_QUEUE?.send!=='function'))throw configError()
  if(commentsEnabled(env)&&typeof env.XHS_COMMENT_QUEUE?.send!=='function')throw configError()
  enabledCategories(env.XHS_ENABLED_CATEGORIES);rankingBudget(env.XHS_SYNC_MAX_RANKING_CALLS_PER_DAY)
  maximumRetries(env.XHS_SYNC_MAX_RETRIES_PER_CATEGORY);retryBackoff(env.XHS_SYNC_RETRY_BACKOFF_SECONDS)
  commentConfig(env);scheduleConfig(env);commentScheduleConfig(env)
  try{new Intl.DateTimeFormat('en',{timeZone:env.XHS_SYNC_TIMEZONE??'Asia/Shanghai'}).format()}catch{throw configError()}
}
/** Portable hooks; the host owns Worker entry, assets, Session, CSRF/rate limits and other routes. */
export function createSelectionModule(options:SelectionModuleOptions){
  if(typeof options?.resolveSession!=='function'||!options.queueNames)throw configError()
  const {ranking,comments}=options.queueNames
  if(![ranking,comments].every(name=>typeof name==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(name))||ranking===comments)throw configError()
  const auth=new StudioAuthAdapter(options.resolveSession)
  return {
    async fetch(request:Request,env:Env,requestId:string):Promise<Response|null>{
      if(!isSelectionRequest(request))return null
      try{validateSelectionIntegration(env)}catch{return json(requestId,null,503,{code:'INTEGRATION_CONFIG',message:'选品雷达宿主接入配置不正确，请联系管理员'})}
      return handleSelectionWithAuth(request,env,requestId,auth)
    },
    async scheduled(controller:{cron:string;scheduledTime:number},env:Env):Promise<boolean>{
      if(controller.cron==='* * * * *'){
        await syncHotspotPage(env,new Date(controller.scheduledTime))
        return true
      }
      const configured=[env.XHS_SYNC_MAIN_CRON??'0 12 * * *',env.XHS_SYNC_COMPENSATION_CRON??'0 14 * * *',env.XHS_COMMENT_SUBMIT_CRON??'0 15 * * *',env.XHS_COMMENT_POLL_CRON??'15 * * * *']
      if(!configured.includes(controller.cron))return false
      validateSelectionIntegration(env)
      const comment=commentScheduleConfig(env)
      if([comment.submit,comment.poll].includes(controller.cron))await runCommentSchedule(controller,env)
      else await runScheduledSync(controller,env)
      return true
    },
    async queue(batch:SyncQueueBatch,env:Env):Promise<boolean>{
      if(batch.queue!==ranking&&batch.queue!==comments)return false
      validateSelectionIntegration(env)
      if(batch.queue===comments)await consumeCommentQueue(batch,env)
      else await consumeRankingQueue(batch,env)
      return true
    }
  }
}

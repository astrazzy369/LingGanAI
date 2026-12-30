import type { D1Database } from '@cloudflare/workers-types'
export interface RankingQueueBody {v:1;jobId:string;attempt:number;outboxId:string}
export interface SyncQueue {send(body:RankingQueueBody):Promise<unknown>}
export interface CommentQueueBody {v:1;type:'comment_submit'|'comment_poll';jobId:string;attempt:number;outboxId:string}
export interface CommentQueue {send(body:CommentQueueBody):Promise<unknown>}
export interface QueueMessage {body:unknown;ack():void;retry(options?:{delaySeconds?:number}):void}
export interface SyncQueueBatch {queue:string;messages:readonly QueueMessage[]}
export interface Env {
  XHS_SCHEDULES?:import('../../shared/redfox-schedules').RedfoxSchedules;
  XHS_COMMENT_POLL_PAUSED?:string; XHS_COMMENT_INDEPENDENT?:string; XHS_COMMENT_SUBMIT_PAUSED?:string; XHS_COMMENT_QUEUE?:CommentQueue;XHS_COMMENT_ENABLED?:string;XHS_COMMENT_MAX_SUBMITS_PER_DAY?:string;XHS_COMMENT_MAX_UNITS_PER_DAY?:string;
  XHS_COMMENT_DEFAULT_DATA_NUM?:string;XHS_COMMENT_MAX_DATA_NUM?:string;XHS_COMMENT_MAX_POLLS_PER_DAY?:string;XHS_COMMENT_POLL_INTERVAL_SECONDS?:string;XHS_COMMENT_MAX_POLLS_PER_TASK?:string;XHS_COMMENT_SUBMIT_CRON?:string;XHS_COMMENT_POLL_CRON?:string;
  DB:D1Database; ASSETS?:{fetch(request:Request):Promise<Response>}; APP_ENV:string;
  XHS_HOTSPOT_SYNC_ENABLED?:string; DEV_AUTH_ENABLED?:string; XHS_SYNC_ENABLED?:string; REDFOX_API_KEY?:string;
  XHS_DATA_MODE?:'live'|'sample'; XHS_LIVE_TEST_ENABLED?:string; XHS_TEST_ADMIN_TOKEN?:string;
  XHS_ENABLED_CATEGORIES?:string; XHS_SYNC_TIMEZONE?:string; XHS_SYNC_MAX_RANKING_CALLS_PER_DAY?:string
  XHS_QUEUE?:SyncQueue; XHS_SYNC_MAX_RETRIES_PER_CATEGORY?:string; XHS_SYNC_RETRY_BACKOFF_SECONDS?:string;
  XHS_SYNC_MAIN_CRON?:string; XHS_SYNC_COMPENSATION_CRON?:string
}

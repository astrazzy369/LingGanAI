import type { Env } from '../../../src/worker/selection-env'
import { SelectionError } from './auth'
function integer(value:string|undefined,fallback:number,min:number,max:number){const n=value===undefined?fallback:Number(value);if(!Number.isInteger(n)||n<min||n>max)throw new SelectionError('INVALID_COMMENT_CONFIG',503,'评论配置超出允许范围');return n}
export function commentConfig(env:Env){
  const maxData=integer(env.XHS_COMMENT_MAX_DATA_NUM,40,1,40),dataNum=integer(env.XHS_COMMENT_DEFAULT_DATA_NUM,20,1,maxData)
  return {maxSubmits:integer(env.XHS_COMMENT_MAX_SUBMITS_PER_DAY,10,0,100),maxUnits:integer(env.XHS_COMMENT_MAX_UNITS_PER_DAY,10,0,200),dataNum,maxData,maxPolls:integer(env.XHS_COMMENT_MAX_POLLS_PER_DAY,100,0,1000),pollInterval:integer(env.XHS_COMMENT_POLL_INTERVAL_SECONDS,3600,60,86400),maxTaskPolls:integer(env.XHS_COMMENT_MAX_POLLS_PER_TASK,24,1,72)}
}
export function commentsEnabled(env:Env){return env.XHS_COMMENT_ENABLED==='true'&&(env.XHS_SYNC_ENABLED==='true'||env.XHS_COMMENT_INDEPENDENT==='true')&&env.XHS_DATA_MODE==='live'}
export function commentScheduleConfig(env:Pick<Env,'XHS_COMMENT_SUBMIT_CRON'|'XHS_COMMENT_POLL_CRON'|'XHS_SYNC_MAIN_CRON'|'XHS_SYNC_COMPENSATION_CRON'>){
  const submit=env.XHS_COMMENT_SUBMIT_CRON??'0 15 * * *',poll=env.XHS_COMMENT_POLL_CRON??'15 * * * *'
  const daily=/^(?:[0-5]?\d) (?:[01]?\d|2[0-3]) \* \* \*$/,hourly=/^(?:[0-5]?\d) \* \* \* \*$/
  if(!daily.test(submit)||(!daily.test(poll)&&!hourly.test(poll))||submit===poll||[submit,poll].some(x=>x===(env.XHS_SYNC_MAIN_CRON??'0 12 * * *')||x===(env.XHS_SYNC_COMPENSATION_CRON??'0 14 * * *')))throw new SelectionError('INVALID_COMMENT_CRON',503,'评论Cron需为独立每日提交及每日或每小时查询窗口')
  return {submit,poll}
}

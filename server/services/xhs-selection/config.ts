import { SelectionError } from './auth'
export const categories = ['综合全部','出行代步','医疗保健','休闲爱好','综合杂项','婚庆婚礼','居家装修','影视娱乐','星座情感','拍摄记录','学习教育','旅行度假','亲子育儿','日常生活','科学探索','数码科技','时尚穿搭','化妆美容','个人护理','美味佳肴','职业发展','宠物天地','新闻资讯','体育锻炼','潮流鞋包'] as const
export function enabledCategories(value?:string):string[]{
  if(!value?.trim())return [...categories]
  const result=[...new Set(value.split(',').map(x=>x.trim()).filter(Boolean))]
  if(!result.length||result.some(x=>!categories.includes(x as typeof categories[number])))throw new SelectionError('INVALID_CATEGORY_CONFIG',503,'服务端赛道配置不正确')
  return result
}
export function rankingBudget(value?:string){const n=value===undefined?25:Number(value);if(!Number.isInteger(n)||n<0||n>100)throw new SelectionError('INVALID_BUDGET_CONFIG',503,'每日调用上限必须为 0–100');return n}
export function maximumRetries(value?:string){const n=value===undefined?1:Number(value);if(!Number.isInteger(n)||n<0||n>3)throw new SelectionError('INVALID_RETRY_CONFIG',503,'补偿重试上限必须为0–3');return n}
export function retryBackoff(value?:string){const n=value===undefined?300:Number(value);if(!Number.isInteger(n)||n<1||n>7200)throw new SelectionError('INVALID_BACKOFF_CONFIG',503,'补偿退避必须为1–7200秒');return n}
export function scheduleConfig(env:{XHS_SYNC_MAIN_CRON?:string;XHS_SYNC_COMPENSATION_CRON?:string}){
  const main=env.XHS_SYNC_MAIN_CRON??'0 12 * * *',compensation=env.XHS_SYNC_COMPENSATION_CRON??'0 14 * * *'
  const daily=/^(?:[0-5]?\d) (?:[01]?\d|2[0-3]) \* \* \*$/
  if(!daily.test(main)||!daily.test(compensation)||main===compensation)throw new SelectionError('INVALID_CRON_CONFIG',503,'主同步与补偿Cron必须为不同的每日UTC时间')
  return {main,compensation}
}

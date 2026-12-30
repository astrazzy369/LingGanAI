export const redfoxModules = {
  ranking: '赛道榜单同步', compensation: '榜单失败补偿', submit: '评论采集提交',
  poll: '评论结果回查', hotspots: '小红书热点列表同步'
} as const
export type RedfoxModule = keyof typeof redfoxModules
export type Schedule = { enabled:boolean; frequency:'daily'|'weekly'|'hourly'; time:string; weekday:number }
export type RedfoxSchedules = Record<RedfoxModule,Schedule>
export interface RedfoxSettingsView { schedules:RedfoxSchedules; version:number; keySource:'deployment'|'admin'|'none' }

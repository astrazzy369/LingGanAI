export const pointActions={photo_wash:'批量洗图',note_hd:'小红书高清原图解析',rankings:'爆款笔记列表',note:'笔记详情与指标',comments:'评论查看与分析',analysis:'笔记选品分析',trends:'商品趋势',hotspots:'热点列表',hotspot_works:'热点关联笔记'} as const
export type PointAction=keyof typeof pointActions
export interface PointCostRule {standardDaily?:number;standard?:boolean;hd?:boolean;sharedPrice?:number;action:PointAction;amount:number;version:number}

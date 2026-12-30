// All values are seconds. Convert only at the I/O boundary.
export const timeFields={
 copy:['笔记创作','文案生成与分段重试',600],topics:['笔记创作','热门标题',600],fullNote:['笔记创作','整篇文案',600],
 plan:['笔记创作','图片规划',600],image:['笔记创作','图片生成',600],edit:['笔记创作','图片编辑',600],redo:['笔记创作','单张重做',600],
 locate:['笔记创作','商品定位',600],check:['笔记创作','商品一致性检查',600],vision:['笔记创作','识图分析',600],optimizer:['笔记创作','提示词优化',600],
 imageFetch:['笔记创作','生成图片取回',600],probe:['笔记创作','模型连接与测试',600],
 video:['Live 图','视频提交与等待生成',900],videoFetch:['Live 图','视频文件取回',600],estimate:['Live 图','视频费用预估',600],
 compose:['Live 图','视频转码与剪辑合成',110],package:['Live 图','实况封装任务总时限',600],preview:['Live 图','缩略图与参考图处理',24],
 captureIdle:['笔记采集与批量解析','批量解析无进度超时',120],note:['笔记采集与批量解析','小红书页面解析',20],noteHd:['笔记采集与批量解析','高清原图解析',60],noteImage:['笔记采集与批量解析','笔记图片导入',20],
 frame:['素材与工具','笔记实况帧提取',18],localDetection:['素材与工具','本地来源检测',45],
 detectionFetch:['素材与工具','来源检测读取原图',20],location:['素材与工具','洗图地图搜索与定位',10],
 wash:['素材与工具','批量洗图（每张）',110],detection:['素材与工具','外部来源检测',35],radar:['素材与工具','选品雷达与 RedFox 同步（单次请求）',20],
 mail:['系统服务','告警及测试邮件发送',8],monitor:['系统服务','Cloudflare 用量查询',8]
} as const
export type TimeKey=keyof typeof timeFields
export type TimeValues=Record<TimeKey,number>
export const timeKeys=Object.keys(timeFields) as TimeKey[]
export function defaultTimes(){return Object.fromEntries(timeKeys.map(key=>[key,timeFields[key][2]])) as TimeValues}
export const knownModels:Record<string,string>={}
export const analysisDefaults={observe:0,plan:0,detailObserve:0,detailPlan:0}
export type AnalysisSettings=typeof analysisDefaults
export interface RuntimePolicy{analysis?:AnalysisSettings;version:number;times:TimeValues;minimums:Record<string,number>}
export function defaultMinimums(){return {} as Record<string,number>}
export const maxTimeout=7200


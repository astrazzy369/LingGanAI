export interface TaskNotification{
 id:string;source:string;sourceId:string;category:'topics'|'images'|'copywriting'|'full-note'|'edit'|'live'|'media'|'motion'|'wash';outcome:'succeeded'|'failed'|'unknown_provider_state';taskId:string|null;videoId:string|null;occurredAt:number;readAt:number|null
}
export interface NotificationPage{items:TaskNotification[];unreadCount:number;through:number;updatedAt:number;nextCursor:string|null}
export interface NotificationSummary{unreadCount:number;through:number;updatedAt:number}
const names={topics:'热门标题创作',images:'图片生成',copywriting:'文案生成','full-note':'整篇生成',edit:'局部修改候选',live:'Live 视频生成',media:'iPhone 配对封装',motion:'Android 动态照片封装',wash:'批量洗图'}
export function notificationTitle(item:TaskNotification){return names[item.category]+(item.outcome==='succeeded'?'已完成':item.outcome==='failed'?'未完成':'需要核对')}
export function notificationTarget(item:TaskNotification){
 if(item.category==='wash')return '/app/tools/photo-wash?batch='+encodeURIComponent(item.sourceId)
 if(['live','media','motion'].includes(item.category))return item.videoId?'/app/live?video='+encodeURIComponent(item.videoId):'/app/live'
 if(item.category==='topics'&&item.taskId)return '/app/topics?task='+encodeURIComponent(item.taskId)+'&run='+encodeURIComponent(item.sourceId)
 if(item.taskId)return '/app/workspace?task='+encodeURIComponent(item.taskId)
 return '/app/works'
}

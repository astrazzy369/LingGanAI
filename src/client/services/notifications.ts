import {api} from './auth'
import type {TaskNotification} from '../../shared/notifications'
// Router navigation can finish before a destination's onMounted reads. Validate
// the owned target first so a missing/closed target does not consume read state.
export async function validateNotificationTarget(item:TaskNotification,signal?:AbortSignal){
 if(['live','media','motion'].includes(item.category)&&item.videoId){
  const job=await api<{kind:string}>('/video-jobs/'+encodeURIComponent(item.videoId),{signal})
  if(job.kind!=='live')throw Error('此通知的视频目标不可用')
 }else if(item.category==='wash'){
  await api('/photo-wash/'+encodeURIComponent(item.sourceId),{signal})
 }else if(item.taskId){
  const task=await api<{deletedAt:number|null}>('/tasks/'+encodeURIComponent(item.taskId),{signal})
  if(task.deletedAt!==null)throw Error('目标任务已关闭，请从任务历史恢复后再查看')
 }
}

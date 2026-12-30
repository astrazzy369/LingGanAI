import {check} from '../../../commerce-lab/core.mjs'
// Re-enter the durable queue for the next poll instead of holding a Worker open.
export class VideoPending extends Error {
 constructor(reason='正在获取原视频任务'){super(reason)}
}
export const videoWindow=24*60*60*1000
export async function collect(api,task,files,file,failed,created){
 const age=Date.now()-created
 const pending=reason=>{
  check(age<videoWindow,'视频已等待 24 小时，请核对原任务，未重新提交')
  throw new VideoPending(reason)
 }
 let info
 try{info=await api.status(task)}catch(e){
  if([401,403].includes(e?.status))throw e
  pending('查询暂时中断，后台继续核对原视频')
 }
 if(['failed','failure','cancelled','canceled'].includes(info.status)){
  await failed();check(false,'视频制作失败，原任务不会自动重发')
 }
 if(['completed','succeeded','success'].includes(info.status)){
  try{
   if(!await files.exists(file)){
    const data=await api.download(task)
    check(String.fromCharCode(...data.subarray(4,8))==='ftyp','视频数据不完整')
    await files.put(file,data)
   }
  }catch{pending('上游已完成，后台继续取回原视频')}
  return
 }
 const long=age>=(api.timeout||900)*1000
 pending((long?'视频耗时较长，后台继续查询原单':'视频已提交，正在处理')+(Number.isFinite(info.progress)?' · '+info.progress+'%':''))
}

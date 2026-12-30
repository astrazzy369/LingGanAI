import {imageFailureMessages} from '../../shared/image-failures'
import type {BatchItem} from './image-batches'

const codeOf=(i:BatchItem)=>i.errorCode??i.run?.errorCode??''
const deliveryErrors=['IMAGE_DOWNLOAD_FAILED','OUTPUT_PERSISTENCE_FAILED','IMAGE_RECOVERY_PENDING','IMAGE_RATIO_MISMATCH','IMAGE_BYTES_REQUIRED']
const providerFailed=(code:string)=>code==='IMAGE_PROVIDER_FAILED'||code==='IMAGE_PROVIDER_UNAVAILABLE_FREE'

// Only offer an original-result read while a previously submitted image is unresolved.
// A missing link to the run must not turn a lookup into a new paid generation.
export function shotAction(i:BatchItem){
 if(i.stage!=='image')return 'retry'
 if(i.recoveryAt||['pending','running','submitted'].includes(i.status))return 'waiting'
 const code=codeOf(i)
 if(i.recoveryOnly||i.run?.status==='submitted'||['watch','waiting','reading'].includes(i.recoveryState??''))return 'refresh'
 if(i.run?.status==='succeeded')return 'recover'
 if(providerFailed(code))return i.run&&i.status==='failed'&&i.run.status!=='unknown_provider_state'?'retry':'refresh'
 if(code==='IMAGE_RECOVERY_UNAVAILABLE'||i.recoveryState==='expired')return 'refresh'
 if(i.status==='unknown_provider_state'||i.run?.status==='unknown_provider_state'||i.recoveryState==='manual'||deliveryErrors.includes(code))
  return i.run?'recover':'refresh'
 return 'retry'
}

export function imageFailureReason(i:BatchItem){
 const code=codeOf(i)
 if(i.recoveryAt)return '正在取回原任务的图片，不会重新生成。'
 if(i.recoveryOnly||providerFailed(code)&&(!i.run||i.status==='unknown_provider_state'||i.run.status==='unknown_provider_state'))return imageFailureMessages.IMAGE_BILLING_REVIEW
 if(i.run?.status==='submitted')return '原任务已提交，请刷新核对进度。'
 if(i.run?.status==='succeeded')return '原图已生成，尚未关联到本轮。可尝试取回。'
 if(i.recoveryState==='expired'&&!providerFailed(code))return '原图取回链接已过期，未重新生图。请联系管理员核对原任务。'
 if(imageFailureMessages[code])return imageFailureMessages[code]
 if(code==='MODEL_NOT_SENT')return '生图请求未发送，其他图片不受影响。'
 if(code==='BODY_TOO_LARGE')return '上游回复超过接收上限，未提取到可用图片。请核对原请求费用，系统未自动重发。'
 if(code==='INVALID_PROVIDER_RESPONSE')return '上游回复格式异常，未提取到完整图片。其他图片单独处理，未自动重发。'
 if(code==='IMAGE_EXECUTION_FAILED')return '此图执行异常，请刷新核对结果。其他图片单独处理。'
 if(i.status==='unknown_provider_state')return '供应商尚未确认生图结果，已停止重复提交。请核对原任务和扣费记录。'
 if(i.run?.errorMessage)return i.run.errorMessage
 if(i.recoveryState==='manual')return '未能取回原图，请核对原任务和扣费记录。未自动重新生图。'
 return '该张处理未完成，请核对记录。'
}

// Show only stable, localised descriptions. A supplier result does not determine a member's wallet balance.
export const imageFailureMessages:Record<string,string>={
 REFERENCE_UPLOAD_TIMEOUT:'参考图上传超时，尚未提交生图。',
 REFERENCE_UPLOAD_FAILED:'参考图上传失败，尚未提交生图。',
 REFERENCE_UPLOAD_REJECTED:'参考图被拒收或上传结果无效，尚未提交生图。',
 IMAGE_PROVIDER_UNAVAILABLE_FREE:'供应商模型暂时不可用，未生成图片。供应商确认本次费用为 0。',
 IMAGE_PROVIDER_FAILED:'供应商已确认生图失败，未返回图片。请先核对原任务的费用。',
 IMAGE_BILLING_REVIEW:'原任务结果或费用仍待核对，已停止重新生图。请联系管理员核对记录。',
 IMAGE_RECOVERY_UNAVAILABLE:'无法核实原请求或取回图片。为避免重复计费，未重新生图，请联系管理员核对。',
 IMAGE_RECOVERY_PENDING:'暂未取回原任务的图片，未重新生图。'
}

export const safetyMetrics={note_hd:'小红书高清原图解析（篇）',points:'积分预扣额度',model_calls:'AI 生成调用次数',output_tokens:'文本输出 Token 预算',redfox_calls:'RedFox 请求次数'} as const
export type SafetyMetric=keyof typeof safetyMetrics
// Keep in sync with the integer checks in migration 0076.
export const safetyMaximum=(metric:SafetyMetric)=>metric==='output_tokens'?Number.MAX_SAFE_INTEGER:1_000_000_000
export const safetyModes={unlimited:'不限额',custom:'自定义限额',paused:'暂停使用'} as const
export type SafetyMode=keyof typeof safetyModes
export function safetyLabel(mode:unknown,amount:unknown){
 if(mode==='unlimited'||mode==='paused')return safetyModes[mode]
 if(typeof amount!=='number'||!Number.isSafeInteger(amount)||amount<0)return '未设置'
 return amount===0?'暂停使用':'自定义 '+amount.toLocaleString('zh-CN')
}
export interface SafetyLimit {metric:SafetyMetric;globalMode:SafetyMode;userMode:SafetyMode;globalLimit:number;userLimit:number;version:number;globalUsed:number;userUsed:number}

const messages:Record<string,string>={
  REDFOX_HOTSPOT_NO_MATCH:'RedFox 明确回复本次查询暂无匹配的笔记。热点和关联笔记的收录时间可能不同。',
  REDFOX_HOTSPOT_ARGUMENT:'RedFox 未接受这次作品查询的参数，未取得笔记列表。',
  REDFOX_HOTSPOT_UNCONFIRMED:'RedFox 未返回这次查询的笔记列表。现有回执无法确认该热点是否有关联笔记。',
  REDFOX_TASK_MISMATCH:'评论结果任务标识不匹配，未保存本次结果',
  REDFOX_KEY_MISSING:'服务端尚未配置 RedFox Key',REDFOX_INVALID_INPUT:'请求参数不正确',REDFOX_AUTH_FAILED:'RedFox 鉴权失败，请检查服务端密钥',
  REDFOX_FORBIDDEN:'RedFox 接口无访问权限',REDFOX_RATE_LIMITED:'RedFox 请求频率受限',REDFOX_UNAVAILABLE:'RedFox 服务暂不可用',
  REDFOX_BUSINESS_ERROR:'RedFox 返回业务错误',REDFOX_CREDIT_LIMIT:'RedFox 账户积分不可用',REDFOX_INVALID_RESPONSE:'RedFox 响应结构不符合已验证契约',
  REDFOX_TIMEOUT:'RedFox 请求超时，本次不自动重试',REDFOX_RESPONSE_TOO_LARGE:'RedFox 响应超过大小上限',REDFOX_NETWORK_ERROR:'RedFox 网络请求失败，本次不自动重试',REDFOX_REDIRECT_BLOCKED:'RedFox 返回重定向，已阻止转发密钥'
}
export class RedFoxError extends Error {
  constructor(public code:string,public providerStatus:number|null=null){super((messages[code]??'RedFox 请求失败')+(Number.isSafeInteger(providerStatus)&&Number(providerStatus)>=0?'（供应商状态码 '+providerStatus+'）':''));this.name='RedFoxError'}
}
export function businessError(code:number){return new RedFoxError(code===401||[3103,3105].includes(code)?'REDFOX_AUTH_FAILED':code===403?'REDFOX_FORBIDDEN':[3201,3202].includes(code)?'REDFOX_CREDIT_LIMIT':code===4004?'REDFOX_RATE_LIMITED':'REDFOX_BUSINESS_ERROR',code)}
// Preserve only a diagnostic category. Supplier prose may contain secrets or request data.
export function hotspot3801(message:unknown){
  const text=typeof message==='string'?message:''
  if(/参数(?:错误|无效|不正确|缺失|格式|有误)|缺少(?:必要|必填)参数/.test(text))return new RedFoxError('REDFOX_HOTSPOT_ARGUMENT',3801)
  if(/未查询到相关数据|查无数据|暂无(?:相关|关联)?(?:作品|笔记)|暂未收录|无相关数据/.test(text))return new RedFoxError('REDFOX_HOTSPOT_NO_MATCH',3801)
  return new RedFoxError('REDFOX_HOTSPOT_UNCONFIRMED',3801)
}

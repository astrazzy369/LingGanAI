import {createApp} from 'vue'
import DecisionDialog from '../components/DecisionDialog.vue'

export type DecisionTone='normal'|'danger'|'warning'|'admin'
export interface Decision {
 title:string
 action:string
 message?:string
 cancel?:string
 tone?:DecisionTone
 section?:string
 audit?:boolean
 fields?:[string,string][]
 input?:string
}

let dismiss:(()=>void)|undefined
export function cancelDecision(){dismiss?.()}

// There can be a page dialog underneath. showModal keeps the decision in the
// browser's top layer and restores focus to the previously active control.
function ask(options:Decision,signal?:AbortSignal):Promise<string|null>{
 if(dismiss||signal?.aborted||typeof document==='undefined')return Promise.resolve(null)
 return new Promise(resolve=>{
  const host=document.createElement('div')
  document.body.append(host)
  const cancel=()=>finish(null)
  function finish(value:string|null){
   if(dismiss!==cancel)return
   dismiss=undefined
   window.removeEventListener('pagehide',cancel)
   signal?.removeEventListener('abort',cancel)
   app.unmount()
   host.remove()
   resolve(value)
  }
  const app=createApp(DecisionDialog,{options,onFinish:finish})
  dismiss=cancel
  window.addEventListener('pagehide',cancel)
  signal?.addEventListener('abort',cancel,{once:true})
  try{app.mount(host)}catch{cancel()}
 })
}
export async function confirmAction(title:string,message:string,action:string,tone:DecisionTone='normal',cancel='取消'){
 return (await ask({title,message,action,tone,cancel}))!==null
}
export function confirmGenerationStop(target:string){
 return confirmAction('停止'+target+'？','只取消未开始的步骤。已完成的结果会保留，已提交的请求由供应商按实际用量计费。','确认停止','danger','继续生成')
}
export function discardChanges(message:string){
 return confirmAction('放弃未保存的更改？',message,'放弃修改','warning','继续编辑')
}
export function requestNote(message:string){
 return ask({title:'填写核对说明',input:'核对说明',message,action:'继续核对',section:'供应商账单'})
}

export function adminDecision(operation:string,target:string,summary:string,payload?:string):Decision{
 const [section,...rest]=(operation||'确认更改').split(' · ')
 const name=rest.join(' · ')||section
 const danger=/删除|禁用|作废|撤销|收回|回滚|退出|取消订单/.test(name)
 const fields:[string,string][]=[]
 const targets:Record<string,string>={
  'runtime-settings':'模型时长与超时','alert-mail':'邮件提醒','mail-service':'邮件服务',
  'usage-alerts':'费用告警','model-limits':'模型使用范围',invites:'注册邀请码',storage:'存储策略'
 }
 if(target==='note-cache'){
  const policy=JSON.parse(payload||'{}')
  const state=(v:boolean)=>v?'开启':'关闭'
  if(typeof policy.standard==='boolean')fields.push(
   ['标准解析',state(policy.standard)],['新高清导入',state(policy.hd)],
   ['全站共享',policy.shared?'开启 · '+policy.ttlHours+' 小时':'关闭'],
   ['失败冷却',policy.cooldown+' 秒'])
 }else if(target&&target!==section)fields.push(['操作对象',Object.hasOwn(targets,target)?targets[target]:target])
 if(summary)fields.push([/^版本 \d+$/.test(summary)?'当前版本':'变更摘要',summary.replace(/^版本 (\d+)$/,'第 $1 版')])
 const verb=/^(删除|禁用|作废|撤销|收回|回滚|发布|导出|生成|退出|恢复|启用)/.exec(name)?.[1]
 return {title:name+'？',section:rest.length?section:'管理后台',action:'确认'+(verb||'提交'),
  tone:danger?'danger':'admin',audit:true,fields}
}
export async function confirmAdmin(operation:string,target:string,summary:string,payload?:string,signal?:AbortSignal){
 return (await ask(adminDecision(operation,target,summary,payload),signal))!==null
}

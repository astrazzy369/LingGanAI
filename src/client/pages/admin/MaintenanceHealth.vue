<script setup lang="ts">
import type {health} from '../../../../server/admin/maintenance-health'
import {ref,onMounted} from 'vue'
import {useAdmin} from '../../services/admin'
import type {recipients} from '../../../../server/admin/maintenance-health'
type Policy=Awaited<ReturnType<typeof recipients>>
const {read,mutate}=useAdmin(),path='/admin/maintenance-recipients'
const policy=ref<Policy>(),busy=ref(false),msg=ref('')
async function update(save=false){
 if(busy.value)return
 busy.value=true;msg.value=''
 try{
  policy.value=save?await mutate<Policy>(path,{version:policy.value!.version,selected:policy.value!.selected},'PUT'):await read<Policy>(path)
  if(save)msg.value='收件人已保存'
 }catch(e){msg.value=e instanceof Error?e.message:'设置读取失败'}finally{busy.value=false}
}
onMounted(()=>update())
defineProps<{report?:Awaited<ReturnType<typeof health>>}>()
const date=(n?:number|null)=>n?new Date(n).toLocaleString('zh-CN',{hour12:false}):'—'
</script>
<template>
 <section class="glass-panel maintenance">
  <header><h2>定时维护</h2>
   <strong :class="{warn:report&&!['运行中','正常'].includes(report.status)}">{{report?.status??'暂无调度记录'}}</strong>
   <small v-if="report">最近更新 {{date(report.at)}}</small>
  </header>
  <template v-if="report">
   <p v-if="report.incident" class="incident"><strong>{{report.incident.level}}</strong> {{report.incident.detail}} · {{report.incident.impact}} · {{report.incident.rank>=2?'请人工复核':'等待下轮检查'}} · 共 {{report.incident.count}} 项</p>
   <div class="steps">
    <article v-for="s in report.steps" :key="s.name" :class="{warn:s.failures}">
     <div><b>{{s.name}}</b><span>{{s.running?'执行中':s.failures?'连续失败 '+s.failures+' 次':s.ok?'正常':'等待'}}</span></div>
     <small>最近成功 {{date(s.ok)}}</small>
     <small v-if="s.at">{{s.reason||'最近耗时'}} · {{s.ms}} ms</small>
    </article>
   </div>
   <p v-if="report.lastFailure">最近异常 · {{date(report.lastFailure.at)}} · {{report.lastFailure.name}} · {{report.lastFailure.reason}}</p>
   <footer>本轮开始 {{date(report.started)}}　最近中断 {{date(report.interrupted)}}　最近通知 {{report.alert?(report.alert.level||'异常')+' · '+report.alert.state+' '+date(report.alert.at):'暂无记录'}}</footer>
  </template>
  <p>云端每 5 分钟执行。长任务每 30 秒更新心跳，点击「刷新监控」查看最新状态。提示和一般异常仅在后台显示，连续失败两次升为重要，数据库异常、心跳中断或任务结束后冻结超过 30 分钟立即告警。同一事件仅升级时追加通知，恢复后通知一次。</p>
  <div class="config" v-if="policy">
   <b>运维收件人 · 定时维护、服务器安全与依赖提醒</b>
   <p>仅正式站发送。可选择 1–10 位已验证管理员，测试账号除外。{{!policy.selected.length?'当前无有效收件人。':''}}</p>
   <label v-for="u in policy.users" :key="u.id"><input type="checkbox" v-model="policy.selected" :value="u.id" :disabled="busy"> {{u.email}}</label>
   <button :disabled="busy||!policy.selected.length||policy.selected.length>10" @click="update(true)">保存收件人</button>
  </div>
  <p role="status">{{msg}}</p>
 </section>
</template>
<style scoped>
.config,.incident{padding:16px;border:1px solid #8884;border-radius:12px;margin-top:14px}.config label{margin-right:16px}.config button{background:var(--accent);color:#102526;border-radius:8px;padding:8px 14px}.incident{border-color:#fa6955;color:#ffb673}
.maintenance{padding:22px;margin:16px 0;--accent:#67dfcb}
header,article div{display:flex;align-items:center;gap:12px;flex-wrap:wrap}
h2{font-size:18px;margin:0}strong,span{font-size:13px;color:var(--accent)}
strong{padding:5px 12px;border-radius:20px;background:#80cccc13}
.warn{--accent:#ffaf72}
header small,span{margin-left:auto}
.steps{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,240px),1fr));gap:10px;margin:16px 0}
article{padding:14px;border:1px solid #8883;border-radius:12px;background:#8881;font-size:14px}
small,footer,p{display:block;margin:7px 0 0;opacity:.76;font-size:12px;line-height:1.6}
</style>

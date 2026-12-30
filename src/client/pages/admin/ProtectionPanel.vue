<script setup lang="ts">
import {onMounted,ref} from 'vue'
import {useAdmin} from '../../services/admin'
const labels={user:'个人每天（元）',site:'全站每天（元）',blocked:'限流（次）',errors:'服务错误（次）',daily:'响应流量（GB/日）',disk:'磁盘（%）',cpu:'CPU（%）',mem:'内存（%）',samples:'连续高负载（轮）'}
const counters={requests:'请求',blocked:'限流',errors:'5xx',daily:'今日 GB',cpu:'CPU %',mem:'内存 %',disk:'磁盘 %',bans:'封禁 IP',queue:'排队',review:'待复核'}
type Data={version:number;used:number;policy:Record<keyof typeof labels,number>&{paused:boolean};metrics:null|Record<string,number>}
const data=ref<Data>(),{read,load,busy,mutate,action,error,message}=useAdmin(),url='/admin/dashboard/protection'
const refresh=()=>load(async()=>{data.value=await read<Data>(url)})
onMounted(refresh)
function save(){if(!data.value)return
 const body={...data.value.policy,version:data.value.version}
 return action(async()=>{data.value=await mutate<Data>(url,body)},'安全规则已保存')}
</script>
<template><section class="guard">
<header><h2>安全防护与消费熔断</h2><button class="secondary-button" @click="refresh">重新读取</button></header>
<p v-if="error" role="alert">{{error}}</p>
<template v-if="data">
<strong>今日模型成本与在途预估　¥{{data.used.toFixed(4)}}</strong>
<p>北京时间每日重置。达到任一预算后停止新增预冻结，已有任务仍可结算和退款。</p>
<div v-if="data.metrics"><p>本机主机 · {{!data.metrics.time||Date.now()-data.metrics.time>180000?'采样已过期':new Date(data.metrics.time).toLocaleString()}}</p>
<div class="tiles"><span v-for="(l,k) in counters" :key="k">{{l}}<b>{{data.metrics[k]??'—'}}</b></span></div></div>
<p v-else>当前环境未连接本机主机采样。设置仅对当前环境生效。</p>
<form @submit.prevent="save">
<div class="tiles"><label v-for="(l,k) in labels" :key="k">{{l}}<input v-model.number="data.policy[k]" required type="number" min="1" step="1" :max="k==='disk'?99:k==='cpu'||k==='mem'?100:k==='samples'?60:undefined"></label></div>
<p>限流和错误按约一分钟的采样计数，流量按 Nginx 响应估算。阈值用于告警，高负载持续达到指定轮数时暂停部分新增媒体处理。</p>
<header><label><input type="checkbox" v-model="data.policy.paused"> 紧急暂停新增模型预冻结</label><button class="primary-button" :disabled="busy">保存安全规则</button></header>
<span role="status">{{message}}</span></form></template></section></template>
<style scoped>
.guard{padding:22px;border:1px solid #ffffff24;border-radius:16px;background:#191a20;color:#eceff4;margin:18px 0}.guard header{display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap}.guard h2{font-size:18px}.guard p,.guard label,.tiles span{color:#b6bbc7;font-size:13px;line-height:1.7}.tiles{display:grid;grid-template-columns:repeat(auto-fit,minmax(145px,1fr));gap:12px;margin:16px 0}.tiles b,.tiles input{display:block;color:#79e2ed;font-size:18px}.tiles input{width:100%;background:#101218;border:1px solid #ffffff28;border-radius:8px;padding:8px;box-sizing:border-box}.guard [role=alert]{color:#ffa28f}
</style>

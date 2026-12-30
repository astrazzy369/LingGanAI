<script setup lang="ts">
import {discardChanges} from '../services/decision'
import {computed,onMounted,ref} from 'vue'
import {onBeforeRouteLeave,onBeforeRouteUpdate} from 'vue-router'
import {redfoxModules,type RedfoxSettingsView} from '../../../shared/redfox-schedules'
import {useAdmin} from '../services/admin'
import AdminState from '../pages/admin/AdminState.vue'
const {loading,busy,error,message,read,load,mutate,action}=useAdmin()
const detail=ref<RedfoxSettingsView>(),apiKey=ref(''),useDeploymentKey=ref(false)
const endpoint='/admin/settings/redfox'
const saved=ref<RedfoxSettingsView['schedules']>()
const changed=computed(()=>!!detail.value&&(!!apiKey.value||useDeploymentKey.value||JSON.stringify(saved.value)!==JSON.stringify(detail.value.schedules)))
function accept(result:RedfoxSettingsView){
  saved.value=structuredClone(result.schedules)
  detail.value=result
  apiKey.value=''
  useDeploymentKey.value=false
}
const discard=async()=>!changed.value||await discardChanges('RedFox 配置还没有保存。')
onBeforeRouteLeave(discard)
onBeforeRouteUpdate((to,from)=>to.query.tab===from.query.tab||discard())
async function refresh(){
  if(!await discard())return
  await load(async()=>{accept(await read<RedfoxSettingsView>(endpoint))})
}
async function save(){
  if(!detail.value)return
  const body={schedules:detail.value.schedules,expectedVersion:detail.value.version,...(useDeploymentKey.value?{useDeploymentKey:true}:apiKey.value?{apiKey:apiKey.value.trim()}:{})}
  await action(async()=>{accept(await mutate<RedfoxSettingsView>(endpoint,body))},'RedFox 设置已保存')
}
onMounted(refresh)
</script>
<template>
  <section class="glass-panel admin-section">
    <h2>RedFox 接口与自动同步</h2>
    <AdminState :loading="loading" :error="error" :message="message" @retry="refresh"/>
    <form v-if="detail" @submit.prevent="save">
      <fieldset :disabled="busy||loading">
        <legend>API Key</legend>
        <p>当前来源 · {{ {admin:'后台加密凭据',deployment:'部署配置',none:'未设置'}[detail.keySource] }}</p>
        <label>更换密钥 <input v-model="apiKey" type="password" maxlength="1024" autocomplete="new-password" :disabled="useDeploymentKey" placeholder="留空沿用当前密钥"></label>
        <label v-if="detail.keySource==='admin'"><input v-model="useDeploymentKey" type="checkbox"> 移除后台密钥，使用部署配置</label>
      </fieldset>
      <p>以下时间均为北京时间。启用自动同步可能消耗 RedFox 积分。热点笔记按页面访问时查询。</p>
      <fieldset v-for="(label,name) in redfoxModules" :key="name" :disabled="busy||loading">
        <legend>{{label}} <span class="saved" :class="{on:saved?.[name].enabled}">{{saved?.[name].enabled?'已开启':'已关闭'}}</span>
          <span class="unsaved" v-if="JSON.stringify(detail.schedules[name])!==JSON.stringify(saved?.[name])">待保存</span>
        </legend>
        <label><input v-model="detail.schedules[name].enabled" type="checkbox"> 启用</label>
        <label>频率 <select v-model="detail.schedules[name].frequency"><option value="daily">每日</option><option value="weekly">每周</option><option v-if="name==='poll'" value="hourly">每小时</option></select></label>
        <label v-if="detail.schedules[name].frequency==='weekly'">日期 <select v-model.number="detail.schedules[name].weekday"><option v-for="(day,index) in ['一','二','三','四','五','六','日']" :key="day" :value="index+1">周{{day}}</option></select></label>
        <label v-if="detail.schedules[name].frequency==='hourly'">每小时第几分钟 <select :value="Number(detail.schedules[name].time.slice(3))" @change="detail.schedules[name].time='00:'+($event.target as HTMLSelectElement).value.padStart(2,'0')"><option v-for="n in 60" :key="n" :value="n-1">{{n-1}} 分</option></select></label>
        <label v-else>开始时间 <input v-model="detail.schedules[name].time" type="time" required></label>
      </fieldset>
      <p v-if="detail.schedules.submit.enabled" class="attention">评论采集提交会发起新任务，可能产生费用。关闭「评论结果回查」无法停止新任务提交。</p>
      <div class="admin-toolbar">
      <span v-if="changed" class="unsaved" role="status">更改尚未生效，请保存</span>
      <button type="submit" class="primary" :disabled="busy||loading">保存 RedFox 设置</button>
      <button type="button" class="secondary-button" :disabled="busy||loading" @click="refresh">重新读取</button>
      </div>
    </form>
  </section>
</template>
<style scoped>
.saved,.unsaved{font-size:12px;font-weight:500;margin-left:8px}
.saved{background:var(--lg-raised);color:var(--lg-secondary);border-radius:6px;padding:4px 8px}
.on{color:var(--lg-accent);background:var(--lg-tint)}
.unsaved,.attention{color:var(--lg-warn)}
.admin-toolbar{align-items:center;margin:20px 0 0}
.admin-toolbar .unsaved{margin-left:0}
form{font-size:14px}legend{padding-right:8px}
form fieldset{display:flex;align-items:center;flex-wrap:wrap;gap:1rem;border:1px solid var(--lg-line);border-radius:.5rem;margin:1.1rem 0;padding:1rem 1.2rem}
legend{font-weight:600}label{display:inline-flex;gap:.4rem;align-items:center}input,select{max-width:100%;padding:.3rem}
</style>

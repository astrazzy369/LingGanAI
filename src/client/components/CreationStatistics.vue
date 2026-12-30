<script setup lang="ts">
import {onBeforeUnmount,ref,watch} from 'vue'
import {api} from '../services/auth'
import {useAuthStore} from '../stores/auth'
import StudioIcon from './StudioIcon.vue'
type Counts={images:number;videos:number;copywriting:number;succeeded:number}
const auth=useAuthStore(),days=ref(30),counts=ref<Counts>(),loading=ref(false),error=ref('')
const labels=[['images','图片'],['videos','视频'],['copywriting','文案'],['succeeded','成功任务']] as const
let turn=0,controller:AbortController|undefined
async function refresh(){
 const current=++turn,owner=auth.user?.id;controller?.abort();controller=new AbortController()
 counts.value=undefined;error.value='';loading.value=true
 if(!owner){loading.value=false;return}
 try{const result=await api<{counts:Counts}>('/dashboard/summary?days='+days.value,{signal:controller.signal});if(current===turn&&owner===auth.user?.id)counts.value=result.counts}
 catch(e){if(current===turn&&owner===auth.user?.id&&!(e instanceof Error&&e.name==='AbortError'))error.value='统计暂时无法读取，请重试'}
 finally{if(current===turn)loading.value=false}
}
watch([days,()=>auth.user?.id],()=>void refresh(),{immediate:true})
onBeforeUnmount(()=>{turn++;controller?.abort()})
</script>
<template>
 <article class="panel stats" :aria-busy="loading">
  <div class="panel-heading"><h2><StudioIcon name="chart"/>创作记录</h2><label>统计范围 <select v-model="days" aria-label="创作统计范围"><option :value="7">近7天</option><option :value="30">近30天</option></select></label></div>
  <div class="dashboard-usage"><div v-for="[key,label] in labels" :key="key"><strong data-stat-value>{{counts?counts[key].toLocaleString('zh-CN'):'—'}}</strong><span>{{label}}</span></div></div>
  <p v-if="error" role="alert" class="stats-note">{{error}} <button type="button" class="subtle-link" @click="refresh">重试统计</button></p>
  <p v-else class="stats-note">{{loading?'正在读取创作记录…':'按北京时间自然日统计成功生成记录，包含今天。'}} 图片、视频、文案各计一次；成功任务为三项合计。能力测试、识图、洗图和封装不计入。</p>
 </article>
</template>
<style scoped>.panel.stats{height:auto;min-height:304px}.panel-heading{flex-wrap:wrap}select{font:inherit;border:1px solid var(--lg-line);border-radius:6px;padding:5px;background:var(--lg-field)}.panel-heading label{font-size:12px;color:var(--muted,var(--lg-muted))}.stats-note{line-height:1.7}</style>

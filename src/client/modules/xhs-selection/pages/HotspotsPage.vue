<script setup lang="ts">
import {onMounted,onUnmounted,ref} from 'vue'
import {hotspotSubjects,type Hotspot,type StoredHotspotPage,type StoredHotspotQuery,type HotspotSort} from '../../../../../shared/xhs-hotspots'
import HotspotWorks from '../components/HotspotWorks.vue'
import PageHeader from '../components/PageHeader.vue'
import {selectionApi} from '../services/api'

const keyword=ref(''), sort=ref<HotspotSort>('updateTime')
const result=ref<StoredHotspotPage>(), applied=ref<StoredHotspotQuery>()
const selected=ref<Hotspot>(), subject=ref('')
const loading=ref(false), error=ref('')
let controller:AbortController|undefined
async function query(input:StoredHotspotQuery){
  controller?.abort()
  const current=new AbortController()
  controller=current
  loading.value=true
  error.value=''
  try{
    const next=await selectionApi.hotspots(input,current.signal)
    if(current.signal.aborted)return
    result.value=next
    applied.value=input
  }catch(e){
    if(!current.signal.aborted)error.value=e instanceof Error?e.message:'查询失败，请稍后再试'
  }finally{if(controller===current)loading.value=false}
}
function search(){void query({keyword:keyword.value.trim(),subject:subject.value,sort:sort.value,page:1})}
function turn(page:number){if(applied.value)void query({...applied.value,page,snapshot:result.value?.snapshot??undefined})}
onMounted(search)
onUnmounted(()=>controller?.abort())
</script>
<template>
  <section class="xhs-module">
    <PageHeader title="小红书热点" description="按更新时间或热度查看热点，也可以输入关键词查找相关话题。"/>
    <HotspotWorks v-if="selected" :key="selected.hotId" :hotspot="selected" @back="selected=undefined"/>
    <template v-else>
    <form class="xr-panel xr-trend-filters" @submit.prevent="search">
      <label>热点关键词<input v-model="keyword" type="search" maxlength="100" placeholder="留空查看全部热点"></label>
      <label>热点分类<select v-model="subject" @change="search"><option value="">全部分类</option><option v-for="name in hotspotSubjects" :key="name">{{name}}</option></select></label>
      <label>排序方式<select v-model="sort" @change="search"><option value="updateTime">最近更新</option><option value="hotView">热度优先</option></select></label>
      <button class="xr-button primary" :disabled="loading">{{loading?'查询中…':'查询热点'}}</button>
      <small>热点列表来自主库。同一热点、排序和页码当天共用笔记缓存，首次查询可能计费。</small>
    </form>
    <p v-if="error" class="xr-snapshot-warning" role="alert">{{error}}</p>
    <section v-if="result && applied" class="xr-panel xr-section" :aria-busy="loading">
      <div class="xr-panel-heading"><h2>{{[applied.subject,applied.keyword].filter(Boolean).join(' · ')||'全部热点'}}</h2><span>{{applied.sort==='hotView'?'热度优先':'最近更新'}} · 共 {{result.total}} 条</span></div>
      <p v-if="result.snapshot">数据日期 {{result.snapshot}} · 按热点名称自动归类</p>
      <p v-else role="status">暂无可展示的热点。</p>
      <div v-if="result.list.length" class="hotspot-scroll">
        <table class="xr-simple-table"><thead><tr><th>热点名称</th><th>分类</th><th>热度</th><th>创建时间</th><th>更新时间</th></tr></thead>
          <tbody><tr v-for="item in result.list" :key="item.hotId"><td><button class="xr-text-button" :disabled="loading" @click="selected=item">{{item.hotName}}</button></td><td>{{item.subject}}</td><td>{{item.hotView?.toLocaleString('zh-CN')??'—'}}</td><td>{{item.createTime||'—'}}</td><td>{{item.updateTime||'—'}}</td></tr></tbody>
        </table>
      </div>
      <p v-else-if="result.snapshot" role="status">没有找到相关热点，可更换分类或关键词。</p>
      <nav v-if="result.pages>1 || applied.page>1" class="hotspot-pages" aria-label="热点分页">
        <button class="xr-button" type="button" :disabled="loading||applied.page<=1" @click="turn(applied.page-1)">上一页</button>
        <span>第 {{applied.page}} 页 / 共 {{result.pages}} 页</span>
        <button class="xr-button" type="button" :disabled="loading||applied.page>=result.pages" @click="turn(applied.page+1)">下一页</button>
      </nav>
    </section>
    </template>
  </section>
</template>
<style scoped>
.hotspot-scroll{overflow-x:auto}.hotspot-scroll table{width:100%;text-align:left}.hotspot-scroll td:first-child{min-width:12em}.hotspot-scroll td:nth-child(n+2){white-space:nowrap}
.hotspot-pages{display:flex;align-items:center;justify-content:flex-end;gap:1rem;margin-top:1rem}.hotspot-pages button{padding:.4rem .75rem}
</style>

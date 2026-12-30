<script setup lang="ts">
import {onMounted,onUnmounted,ref} from 'vue'
import type {Hotspot,HotspotWorkPage,HotspotWorkSort} from '../../../../../shared/xhs-hotspots'
import {selectionApi} from '../services/api'
import NoteCover from './NoteCover.vue'

const props=defineProps<{hotspot:Hotspot}>()
defineEmits<{back:[]}>()
const page=ref(1),sort=ref<HotspotWorkSort>('likeNum'),result=ref<HotspotWorkPage>()
const loading=ref(false),error=ref(''),errorCode=ref('')
const controller=new AbortController()
async function load(nextPage:number,nextSort:HotspotWorkSort){
  if(loading.value)return
  loading.value=true
  error.value=''
  errorCode.value=''
  try{
    result.value=await selectionApi.hotspotWorks({hotId:props.hotspot.hotId,page:nextPage,sort:nextSort},controller.signal)
    page.value=nextPage
    sort.value=nextSort
  }catch(e){
    if(!controller.signal.aborted){
      error.value=e instanceof Error?e.message:'笔记查询失败'
      errorCode.value=e instanceof Error&&'code' in e&&typeof e.code==='string'?e.code:''
    }
  }finally{loading.value=false}
}
onMounted(()=>void load(1,'likeNum'))
onUnmounted(()=>controller.abort())
</script>
<template>
  <section class="xr-panel xr-section" aria-label="热点下的笔记" :aria-busy="loading">
    <button type="button" class="xr-text-button" @click="$emit('back')">← 返回热点列表</button>
    <div class="xr-panel-heading"><h2>{{hotspot.hotName}}</h2><span v-if="result">{{result.cached ? '当日缓存' : '已存入主库'}} · 共 {{result.total}} 篇笔记</span></div>
    <div class="work-sort" aria-label="笔记排序">
      <button v-for="opt in (['likeNum','publishTime'] as const)" :key="opt" class="xr-button" :class="{primary:opt===sort}" :aria-pressed="opt===sort" :disabled="loading || (opt===sort && !!result)" @click="load(1,opt)">{{opt==='likeNum'?'点赞最多':'最新发布'}}</button>
    </div>
    <p v-if="loading" role="status">正在查询热点笔记…</p>
    <p v-if="error" :class="{'xr-snapshot-warning':errorCode!=='REDFOX_HOTSPOT_NO_MATCH'}" :role="errorCode==='REDFOX_HOTSPOT_NO_MATCH'?'status':'alert'">{{error}}</p>
    <template v-if="result">
      <p v-if="!result.list.length">{{result.total===0?'RedFox 当前收录的该热点关联笔记为 0 篇。':'这一页暂无笔记。'}}</p>
      <div class="works-grid">
        <article v-for="work in result.list" :key="work.opusId" class="work-card">
          <NoteCover :url="work.cover" :title="work.title||'笔记'"/>
          <h3>{{work.title||'无标题笔记'}}</h3>
          <p>{{[work.nickname,work.type==='video'?'视频':work.type==='normal'?'图文':'',work.publishTime].filter(Boolean).join(' · ')}}</p>
          <div>点赞 {{work.likeNum?.toLocaleString('zh-CN')??'—'}} · 评论 {{work.commentNum?.toLocaleString('zh-CN')??'—'}}</div>
          <details v-if="work.description"><summary>查看正文</summary><p class="work-body">{{work.description}}</p></details>
          <a v-if="work.url" :href="work.url" target="_blank" rel="noopener noreferrer">打开原笔记 ↗</a>
        </article>
      </div>
      <nav v-if="result.pages>1||page>1" class="work-pages" aria-label="笔记分页">
        <button class="xr-button" :disabled="loading||page<=1" @click="load(page-1,sort)">上一页</button>
        <span>第 {{page}} 页 / 共 {{result.pages}} 页</span>
        <button class="xr-button" :disabled="loading||page>=result.pages" @click="load(page+1,sort)">下一页</button>
      </nav>
    </template>
  </section>
</template>
<style scoped>
.work-sort,.work-pages{display:flex;gap:.6rem;align-items:center;margin:1rem 0}.work-pages{justify-content:flex-end}
.works-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(min(100%,220px),1fr));gap:1rem;align-items:start}
.work-card{display:grid;gap:.55rem;padding:.8rem;border:1px solid var(--lg-line);border-radius:10px;min-width:0;overflow-wrap:anywhere}
.work-card .xr-cover{height:145px}.work-card p,.work-card div,.work-card summary,.work-card a{font-size:.84rem}
.work-card summary{cursor:pointer}.work-body{white-space:pre-wrap;margin-top:.5rem}
</style>

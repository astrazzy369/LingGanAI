<script setup lang="ts">
import { ref,computed,watch } from 'vue'
import { useRouter,useRoute } from 'vue-router'
import PageHeader from '../components/PageHeader.vue'
import ResourceState from '../components/ResourceState.vue'
import MetricValue from '../components/MetricValue.vue'
import NoteCover from '../components/NoteCover.vue'
import RadarIcon from '../components/RadarIcon.vue'
import AuthorAvatar from '../components/AuthorAvatar.vue'
import { useResource } from '../composables/resource'
import { selectionApi } from '../services/api'
import { parseRankingQuery,rankingQuery,rankingPath,rankingSorts,type RankingFilters } from '../services/navigation'
import { useSelectionStore } from '../stores/selection'
import type { RankedNote,MetricKey } from '../types'
const router=useRouter(),route=useRoute(),store=useSelectionStore()
const filters=computed(()=>parseRankingQuery(route.query)),draft=ref(filters.value.keyword)
watch(()=>filters.value.keyword,value=>draft.value=value)
const summary=useResource(signal=>selectionApi.summary(filters.value.date,signal),()=>filters.value.date)
const resolvedDate=computed(()=>filters.value.date||summary.data.value?.selectedDate||'')
const query=computed(()=>new URLSearchParams({...rankingQuery({...filters.value,date:resolvedDate.value}),sort:filters.value.sort,page:String(filters.value.page),limit:'12'}))
const list=useResource(async signal=>resolvedDate.value?selectionApi.rankings(query.value,signal):{items:[],total:0,page:filters.value.page,limit:12},()=>query.value.toString())
const error=computed(()=>list.error.value||summary.error.value)
const loading=computed(()=>list.loading.value||summary.loading.value)
const sortLabel=computed(()=>rankingSorts.find(x=>x.value===filters.value.sort)!.label)
const sortKey=computed(()=>filters.value.sort as MetricKey)
const busy=ref('')
function change(patch:Partial<RankingFilters>){void router.push({path:rankingPath,query:rankingQuery({...filters.value,...patch,page:1})})}
function field(event:Event){return (event.target as HTMLSelectElement).value}
async function reset(){const wasLatest=!filters.value.date;draft.value='';await router.push({path:rankingPath});if(wasLatest)await summary.reload()}
function paginate(page:number){void router.push({path:rankingPath,query:rankingQuery({...filters.value,page})})}
function detail(n:RankedNote){return {path:'/app/tools/xhs-selection/notes/'+n.id,query:{date:n.rank_date,category:n.category,returnTo:rankingPath+'?'+new URLSearchParams(rankingQuery({...filters.value,date:n.rank_date}))}}}
async function save(n:RankedNote){
  if(busy.value)return
  busy.value=n.id
  try{if(n.saved_id){await selectionApi.removeSaved(n.saved_id);store.notify('已取消收藏')}else{await selectionApi.save(n.id);store.notify('已收藏到我的选品')}await list.reload()}
  catch(e){store.notify((e as Error).message,true)}finally{busy.value=''}
}
const time=computed(()=>summary.data.value?.updatedAt?new Date(summary.data.value.updatedAt).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai',hour12:false}):'—')
</script>
<template>
<section class="xhs-module">
  <PageHeader title="爆款笔记" description="从内容热度中发现需求，找到值得研究的下一款好物。"><div class="xr-heading-note"><RadarIcon/><span>小红书<br><b>选品雷达</b></span></div></PageHeader>
  <div v-if="summary.data.value?.sample" class="xr-sample-note"><span>样例数据</span>当前展示固定测试样例。</div>
  <div class="xr-overview" aria-label="已存榜单概览">
    <article><span>已同步赛道 <small>当日覆盖</small></span><strong>{{summary.data.value?.syncedCategories??'—'}}<small>/ {{summary.data.value?.enabledCategories??'—'}}</small></strong><p><i class="xr-dot"/>{{summary.data.value?(summary.data.value.complete?'数据完整':'部分赛道 · 已入库'):'等待本地数据'}}</p></article>
    <article><span>当日笔记 <small>已去重</small></span><strong>{{summary.data.value?.noteCount??'—'}}<small>篇</small></strong><p>来自所选日期已保存的快照</p></article>
    <article><span>新增互动 <small>当日增量</small></span><strong>{{summary.data.value?.addedInteraction?.toLocaleString()??'—'}}</strong><p>{{summary.data.value?.addedInteraction!=null?'仅汇总精确数据':'精度不足或无数据，不汇总精确总量'}}</p></article>
    <article><span>新上榜笔记 <small>历史对比</small></span><strong>{{summary.data.value?.newCount??'—'}}<small>篇</small></strong><p>首次出现在已保存历史中</p></article>
  </div>
  <section class="xr-panel">
    <div class="xr-panel-heading"><div><h2>每日爆款榜单 <span class="xr-count">{{list.data.value?.total??'—'}} 篇</span></h2><p>发现高互动内容，收藏值得进一步研究的灵感</p></div><span class="xr-updated">快照更新 {{time}}（北京）</span></div>
    <form class="xr-filters" @submit.prevent="change({keyword:draft.trim()})">
      <label>榜单日期<select :value="filters.date" aria-label="榜单日期" @change="change({date:field($event)})"><option value="">最新已同步日期</option><option v-if="filters.date&&!summary.data.value?.dates.includes(filters.date)" :value="filters.date">{{filters.date}} · 尚未同步</option><option v-for="d in summary.data.value?.dates" :key="d" :value="d">{{d}}</option></select></label>
      <label>内容赛道<select :value="filters.category" aria-label="内容赛道" @change="change({category:field($event)})"><option value="">全部已同步赛道</option><option v-for="c in summary.data.value?.categories" :key="c" :value="c">{{c}}</option></select></label>
      <label class="xr-search-label">本地关键词<div class="xr-search"><RadarIcon name="search"/><input v-model="draft" maxlength="100" placeholder="搜索笔记标题、描述、话题" aria-label="本地关键词"><button type="submit">搜索</button></div></label>
      <label>排序方式<select :value="filters.sort" aria-label="排序方式" @change="change({sort:field($event)})"><option v-for="sort in rankingSorts" :key="sort.value" :value="sort.value">{{sort.label}}{{sort.value==='add_interactive'?'优先':''}}</option></select></label>
      <button class="xr-button xr-reset-filters" type="button" @click="reset">重置筛选</button>
    </form>
    <div class="xr-filter-hint"><span><i class="xr-dot"/>数据日期 {{filters.date||summary.data.value?.selectedDate||'—'}} · {{filters.category||'全部已同步赛道'}}</span><span>带「估」为近似或下界值 · 未知字段显示 —</span></div>
    <ResourceState :loading="loading" :error="error" :empty="!list.data.value?.items.length" message="没有找到符合条件的笔记" @retry="list.reload();summary.reload()"/>
    <div v-if="!loading&&!error&&list.data.value?.items.length" class="xr-table-wrap" tabindex="0" role="region" aria-label="爆款笔记榜单，可横向滚动">
      <table class="xr-rank-table"><thead><tr><th scope="col">赛道排名</th><th scope="col">笔记 / 作者</th><th scope="col">累计互动</th><th scope="col">当日新增</th><th scope="col" class="xr-sort-column" aria-sort="descending">{{sortLabel}} ↓</th><th scope="col">操作</th></tr></thead>
      <tbody><tr v-for="n in list.data.value.items" :key="n.id+n.category">
        <td><span class="xr-rank" :class="{top:n.rank_position<=3}">{{String(n.rank_position).padStart(2,'0')}}</span></td>
        <td><div class="xr-note-cell"><RouterLink :to="detail(n)" :aria-label="'查看 '+(n.title||'未提供标题')"><NoteCover :url="n.cover_url" :title="n.title" :category="n.category" :sample="n.sample"/></RouterLink><div>
          <div class="xr-note-tags"><span>{{n.category}}</span><small>{{n.sample?'SAMPLE':'REDFOX'}}</small></div>
          <RouterLink class="xr-note-title" :to="detail(n)">{{n.title||'未提供标题'}}</RouterLink><p class="xr-description">{{n.description||'—'}}</p>
          <div class="xr-author"><AuthorAvatar :url="n.author_avatar_url" :name="n.author_name"/>{{n.author_name||'—'}}<small>粉丝 <MetricValue :metric="n.fans"/></small></div><small class="xr-publish">发布 {{n.public_time||'—'}}</small>
        </div></div></td>
        <td><div class="xr-mini-metrics"><span>赞 <MetricValue :metric="n.metrics.like"/></span><span>藏 <MetricValue :metric="n.metrics.collected"/></span><span>评 <MetricValue :metric="n.metrics.comment"/></span><span>享 <MetricValue :metric="n.metrics.share"/></span></div></td>
        <td><div class="xr-mini-metrics xr-added"><span>赞 <MetricValue :metric="n.metrics.add_like" prefix="+"/></span><span>藏 <MetricValue :metric="n.metrics.add_collected" prefix="+"/></span><span>评 <MetricValue :metric="n.metrics.add_comment" prefix="+"/></span><span>享 <MetricValue :metric="n.metrics.add_share" prefix="+"/></span><span v-if="sortKey!=='add_interactive'" class="xr-added-total">互动 <MetricValue :metric="n.metrics.add_interactive" prefix="+"/></span></div></td>
        <td class="xr-total"><MetricValue :metric="n.metrics[sortKey]" :prefix="sortKey==='add_interactive'?'+':''"/></td>
        <td><div class="xr-row-actions"><button :disabled="!!busy" :class="{saved:n.saved_id}" :aria-label="(n.saved_id?'取消收藏 ':'收藏 ')+n.title" @click="save(n)"><RadarIcon name="bookmark"/>{{busy===n.id?'保存中…':n.saved_id?'已收藏':'收藏'}}</button><RouterLink :to="detail(n)">查看详情 <span>↗</span></RouterLink><a :href="n.note_url" target="_blank" rel="noopener noreferrer">原笔记 ↗</a></div></td>
      </tr></tbody></table>
    </div>
    <div v-if="list.data.value&&!error" class="xr-pagination"><span>共 {{list.data.value.total}} 篇 · 每页 12 篇</span><div><button class="xr-button" :disabled="filters.page<=1||loading" @click="paginate(filters.page-1)">上一页</button><b aria-live="polite">{{filters.page}} / {{Math.max(1,Math.ceil(list.data.value.total/12))}}</b><button class="xr-button" :disabled="filters.page*12>=list.data.value.total||loading" @click="paginate(filters.page+1)">下一页</button></div></div>
  </section>
  <p class="xr-footnote">互动热度仅作为内容研究参考，不代表商品销量、利润或实际转化。</p>
</section>
</template>

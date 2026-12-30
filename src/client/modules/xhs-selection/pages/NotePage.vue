<script setup lang="ts">
import { ref,watch,computed } from 'vue'
import { useRoute,useRouter } from 'vue-router'
import SelectionAnalysisPanel from '../components/SelectionAnalysisPanel.vue'
import PageHeader from '../components/PageHeader.vue'
import ResourceState from '../components/ResourceState.vue'
import MetricValue from '../components/MetricValue.vue'
import NoteCover from '../components/NoteCover.vue'
import AuthorAvatar from '../components/AuthorAvatar.vue'
import { useResource } from '../composables/resource'
import { selectionApi } from '../services/api'
import { rankingReturn } from '../services/navigation'
import { useSelectionStore } from '../stores/selection'
import type { Snapshot } from '../types'
const route=useRoute(),router=useRouter(),store=useSelectionStore()
const resource=useResource(signal=>selectionApi.note(String(route.params.noteId),signal),()=>route.params.noteId)
const groups=[{title:'累计互动',items:[{key:'like',label:'累计点赞'},{key:'comment',label:'累计评论'},{key:'collected',label:'累计收藏'},{key:'share',label:'累计分享'},{key:'interactive',label:'累计互动'}]},{title:'当日新增',items:[{key:'add_like',label:'新增点赞'},{key:'add_comment',label:'新增评论'},{key:'add_collected',label:'新增收藏'},{key:'add_share',label:'新增分享'},{key:'add_interactive',label:'新增互动'}]}] as const
const metrics=[...groups[0].items,...groups[1].items]
const selected=computed(()=>{
  if(('date' in route.query&&typeof route.query.date!=='string')||('category' in route.query&&typeof route.query.category!=='string'))return null
  const snapshots=resource.data.value?.snapshots??[]
  const date=typeof route.query.date==='string'?route.query.date:'',category=typeof route.query.category==='string'?route.query.category:''
  if(!date&&!category)return snapshots[0]??null
  return snapshots.find(s=>(!date||s.rank_date===date)&&(!category||s.category===category))??null
})
const analysis=useResource(async signal=>selected.value?selectionApi.analysis(String(route.params.noteId),selected.value.rank_date,selected.value.category,signal):null,()=>String(route.params.noteId)+'|'+(selected.value?snapshotKey(selected.value):''))
const viewNote=computed(()=>selected.value?.note??resource.data.value?.note)
const returnTo=computed(()=>rankingReturn(route.query.returnTo))
function snapshotKey(s:Snapshot){return s.rank_date+'|'+s.category}
const dateTime=(at:number)=>new Date(at).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai',hour12:false})
function choose(value:string){const snapshot=resource.data.value?.snapshots.find(s=>snapshotKey(s)===value);if(snapshot)void router.replace({query:{...route.query,date:snapshot.rank_date,category:snapshot.category}})}
const folder=ref(''),note=ref(''),saving=ref(false),formError=ref('');let operation=0
watch(()=>route.params.noteId,()=>{operation++;saving.value=false;formError.value='';folder.value='';note.value=''},{flush:'sync'})
watch(resource.data,d=>{if(d){folder.value=d.saved?.folder_name??'';note.value=d.saved?.note??''}})
async function save(){
  if(saving.value||!viewNote.value)return
  const id=viewNote.value.id,current=++operation;saving.value=true;formError.value=''
  try{await selectionApi.save(id,folder.value,note.value);if(current!==operation)return;store.notify('收藏与备注已保存');await resource.reload()}
  catch(e){if(current===operation){formError.value=(e as Error).message;store.notify(formError.value,true)}}finally{if(current===operation)saving.value=false}
}
async function candidate(){
  const n=viewNote.value;if(!n||saving.value)return
  const product=analysis.data.value?.products.products.find(p=>p.kind==='product')
  await router.push({path:'/app/tools/xhs-selection/products',query:{draftSource:n.id,draftName:(product?.name||n.title||'待研究商品').slice(0,100),draftCategory:product?.category||selected.value?.category||''}})
}
</script>
<template>
<section class="xhs-module">
  <RouterLink class="xr-back" :to="returnTo">← 返回爆款笔记</RouterLink>
  <PageHeader title="笔记详情" description="查看已保存的榜单快照，保留内容原貌与指标精度。"/>
  <ResourceState :loading="resource.loading.value" :error="resource.error.value" @retry="resource.reload"/>
  <template v-if="resource.data.value&&!resource.loading.value&&viewNote">
    <section class="xr-panel xr-snapshot-picker" aria-label="榜单快照选择">
      <div><span class="xr-eyebrow">SAVED SNAPSHOT</span><h2>{{selected?selected.rank_date+' · '+selected.category:'未选择有效快照'}}</h2><p v-if="selected">赛道排名 #{{selected.rank_position}} · 采集于 {{dateTime(selected.captured_at)}}（北京时间）</p><p v-else>只展示已保存的记录，不会在线回查或采集。</p></div>
      <label>查看快照<select :value="selected?snapshotKey(selected):''" aria-label="查看快照" @change="choose(($event.target as HTMLSelectElement).value)"><option v-if="!selected" value="" disabled>请选择已保存的快照</option><option v-for="s in resource.data.value.snapshots" :key="snapshotKey(s)" :value="snapshotKey(s)">{{s.rank_date}} · {{s.category}} · #{{s.rank_position}}</option></select></label>
    </section>
    <p v-if="!selected" class="xr-snapshot-warning" role="status">未找到所选榜单快照。以下仅为当前笔记资料；请从已保存记录中选择日期与赛道后查看指标。</p>
    <p v-else-if="!selected.note" class="xr-snapshot-warning">历史笔记资料未保存：标题、描述、作者与粉丝数展示当前资料；下方互动指标仍来自所选日期的快照。</p>
    <div class="xr-detail-grid">
      <section class="xr-panel xr-note-detail">
        <NoteCover :url="viewNote.cover_url" :title="viewNote.title" :category="selected?.category" :sample="viewNote.sample"/>
        <div class="xr-detail-copy">
          <span class="xr-tag">{{viewNote.sample?'SAMPLE 样例笔记':'REDFOX 真实榜单笔记'}}</span>
          <h2>{{viewNote.title||'未提供标题'}}</h2>
          <p class="xr-author"><AuthorAvatar :url="viewNote.author_avatar_url" :name="viewNote.author_name"/><a v-if="viewNote.author_profile_url" :href="viewNote.author_profile_url" target="_blank" rel="noopener noreferrer">{{viewNote.author_name||'—'}} ↗</a><span v-else class="xr-author-name">{{viewNote.author_name||'—'}}</span><span class="xr-author-fans">· 粉丝 <MetricValue :metric="viewNote.fans"/></span></p>
          <small>发布于 {{viewNote.public_time||'—'}}</small>
          <h3>接口描述 / 话题</h3><p class="xr-long-text">{{viewNote.description||'—'}}</p><p class="xr-muted">此字段为接口描述，不等同于完整笔记正文。</p>
          <a class="xr-button" :href="viewNote.note_url" target="_blank" rel="noopener noreferrer">打开小红书原笔记 ↗</a>
          <p v-if="viewNote.sample" class="xr-muted">样例作品 ID 仅用于测试，原链接可能不可用。</p>
        </div>
      </section>
      <form class="xr-panel xr-save-panel" @submit.prevent="save">
        <h2>留下这份灵感</h2><p>分类与备注跟随笔记保存，仅归当前用户所有</p>
        <label>收藏分类<input v-model="folder" maxlength="50" placeholder="例如：早餐灵感" :disabled="saving"></label>
        <label>选品备注<textarea v-model="note" maxlength="2000" rows="5" placeholder="记下卖点、需求与待验证的问题…" :disabled="saving"/></label>
        <p v-if="formError" class="xr-form-error" role="alert">{{formError}}</p>
        <button class="xr-button primary" type="submit" :disabled="saving">{{saving?'保存中…':resource.data.value.saved?'保存收藏与备注':'收藏到我的选品'}}</button>
        <button class="xr-button" type="button" :disabled="saving" @click="candidate">加入候选商品</button>
        <RouterLink class="xr-button" :to="'/app/tools/xhs-selection/comments/'+viewNote.id">查看评论分析 →</RouterLink>
      </form>
    </div>
    <section v-if="selected" class="xr-panel xr-section xr-selected-metrics" aria-label="所选快照互动指标">
      <div class="xr-panel-heading"><div><h2>所选快照互动</h2><p>{{selected.rank_date}} · {{selected.category}} · 指标保留接口原值，不跨日期或赛道混合</p></div><span class="xr-tag">D1 已存数据</span></div>
      <div v-for="(group,index) in groups" :key="group.title" class="xr-metric-group"><h3>{{group.title}}</h3><dl class="xr-detail-metrics"><div v-for="metric in group.items" :key="metric.key" :data-metric="metric.key"><dt>{{metric.label}}</dt><dd><MetricValue :metric="selected.metrics[metric.key]" :prefix="index===1?'+':''"/></dd></div></dl></div>
      <p class="xr-muted">「估」表示近似或下界估算，不能当作精确整数；未知值显示 —，精确的0仍显示0。互动不代表销量或转化率。</p>
    </section>
    <ResourceState v-if="selected" :loading="analysis.loading.value" :error="analysis.error.value" @retry="analysis.reload"/>
    <SelectionAnalysisPanel v-if="selected&&analysis.data.value&&!analysis.loading.value" :analysis="analysis.data.value"/>
    <section class="xr-panel xr-section">
      <div class="xr-panel-heading"><div><h2>历史榜单快照</h2><p>点击日期查看当时的资料与互动；未上榜或未采集的日期不补0。</p></div><span>{{resource.data.value.snapshots.length}} 条已存记录</span></div>
      <div v-if="resource.data.value.snapshots.length" class="xr-table-wrap" tabindex="0" role="region" aria-label="历史榜单快照，可横向滚动">
        <table class="xr-simple-table xr-history-table"><thead><tr><th scope="col">日期 / 赛道</th><th scope="col">排名</th><th v-for="metric in metrics" :key="metric.key" scope="col">{{metric.label}}</th><th scope="col">采集时间（北京）</th></tr></thead>
        <tbody><tr v-for="s in resource.data.value.snapshots" :key="snapshotKey(s)" :class="{'is-selected':selected&&snapshotKey(s)===snapshotKey(selected)}"><td><button type="button" class="xr-snapshot-link" :aria-pressed="!!selected&&snapshotKey(s)===snapshotKey(selected)" @click="choose(snapshotKey(s))">{{s.rank_date}}</button><small>{{s.category}}</small></td><td>#{{s.rank_position}}</td><td v-for="metric in metrics" :key="metric.key"><MetricValue :metric="s.metrics[metric.key]"/></td><td>{{dateTime(s.captured_at)}}</td></tr></tbody></table>
      </div>
      <ResourceState v-else :empty="true" message="尚无已保存的榜单快照"/>
    </section>
  </template>
</section>
</template>

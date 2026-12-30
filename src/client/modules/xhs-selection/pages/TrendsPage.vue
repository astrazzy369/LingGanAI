<script setup lang="ts">
import { computed } from 'vue'
import { useRoute,useRouter } from 'vue-router'
import PageHeader from '../components/PageHeader.vue'
import ResourceState from '../components/ResourceState.vue'
import MetricValue from '../components/MetricValue.vue'
import { useResource } from '../composables/resource'
import { selectionApi } from '../services/api'
import type { RankedNote } from '../types'
const route=useRoute(),router=useRouter()
const query=computed(()=>{const p=new URLSearchParams();for(const key of ['date','category']){const v=route.query[key];if(v!==undefined){if(Array.isArray(v))for(const x of v)p.append(key,x??'');else p.set(key,v??'')}}return p})
const resource=useResource(signal=>selectionApi.trends(signal,query.value),()=>query.value.toString())
function choose(key:string,value:string){void router.replace({query:{...route.query,[key]:value||undefined}})}
const source=(n:RankedNote)=>({path:'/app/tools/xhs-selection/notes/'+n.id,query:{date:n.rank_date,category:n.category}})
</script>
<template>
<section class="xhs-module">
  <PageHeader title="商品趋势" description="比较已保存的榜单，结合商品原文、评论与透明评分，寻找待验证的需求。"/>
  <div v-if="resource.data.value" class="xr-sample-note"><span>{{resource.data.value.sample?'样例历史':'真实榜单历史'}}</span>截至所选日期前30天的已存数据。规则提取商品词与使用场景；不代表全平台趋势或销量。</div>
  <section class="xr-panel xr-trend-filters">
    <label>截至日期<select aria-label="趋势截至日期" :value="resource.data.value?.selectedDate??route.query.date??''" @change="choose('date',($event.target as HTMLSelectElement).value)"><option v-for="date in resource.data.value?.dates" :key="date" :value="date">{{date}}</option></select></label>
    <label>内容赛道<select aria-label="趋势内容赛道" :value="resource.data.value?.selectedCategory??route.query.category??''" @change="choose('category',($event.target as HTMLSelectElement).value)"><option value="">全部已存赛道</option><option v-for="category in resource.data.value?.enabledCategories" :key="category" :value="category">{{category}}</option></select></label>
    <span>仅查询已保存记录 · 无数据日期不补0</span>
  </section>
  <ResourceState :loading="resource.loading.value" :error="resource.error.value" :empty="!resource.loading.value&&!resource.error.value&&!resource.data.value?.days.length" message="历史数据积累中" @retry="resource.reload"/>
  <template v-if="resource.data.value&&!resource.loading.value">
    <div class="xr-trend-grid">
      <section class="xr-panel xr-section"><div class="xr-panel-heading"><div><h2>每日上榜笔记</h2><p>每篇笔记每天只计一次；只含已保存日期</p></div><span class="xr-tag">{{resource.data.value.days.length}} 天</span></div>
        <div v-if="resource.data.value.enoughHistory" class="xr-chart"><div v-for="day in resource.data.value.days" :key="day.rank_date" class="xr-chart-col"><strong>{{day.count}} 篇</strong><div class="xr-bar" :style="{height:Math.max(8,day.count/Math.max(...resource.data.value.days.map(x=>x.count),1)*150)+'px'}"/><small>{{day.rank_date.slice(5)}}</small></div></div><ResourceState v-else-if="resource.data.value.days.length" empty message="历史数据积累中"/>
        <details v-if="resource.data.value.days.length" class="xr-daily-details"><summary>查看每日数值与精确新增互动</summary><div class="xr-table-wrap"><table class="xr-simple-table"><thead><tr><th>日期</th><th>笔记数</th><th>赛道数</th><th>精确新增互动合计</th></tr></thead><tbody><tr v-for="day in resource.data.value.days" :key="day.rank_date"><td>{{day.rank_date}}</td><td>{{day.count}}</td><td>{{day.categories}}</td><td>{{day.added??'—'}}</td></tr></tbody></table></div></details>
        <p class="xr-muted">有估算、缺失或跨赛道数值冲突时，新增互动合计显示 —。缺失日期不补值。</p>
      </section>
      <section class="xr-panel xr-section"><div class="xr-panel-heading"><div><h2>所选日期赛道分布</h2><p>{{resource.data.value.selectedDate}} · 同篇笔记可属于多个赛道</p></div></div><div class="xr-category-bars"><div v-for="(c,i) in resource.data.value.categories" :key="c.category"><span>{{c.category}}</span><div><i :class="'bar-'+i" :style="{width:c.count/Math.max(...resource.data.value.categories.map(x=>x.count),1)*100+'%'}"/></div><strong>{{c.count}} 篇</strong></div></div><p class="xr-muted">当前覆盖 {{resource.data.value.categories.length}} 个已入库赛道，不能代表全平台分布。</p></section>
    </div>
    <section class="xr-panel xr-section"><div class="xr-panel-heading"><div><h2>值得研究的商品线索</h2><p>所选日期前50篇高互动笔记中，展示最多12篇已识别商品或品类的线索。先按证据覆盖、再按已知得分排序。</p></div><span class="xr-tag">规则评分 · 待验证</span></div>
      <div v-if="resource.data.value.opportunities.length" class="xr-opportunities"><article v-for="item in resource.data.value.opportunities" :key="item.note.id" class="xr-opportunity"><div><span class="xr-tag">{{item.products.products[0].kind==='category'?'品类线索':'商品词线索'}}</span><small>{{item.note.category}} · {{item.note.rank_date}}</small></div><h3>{{item.products.products.map(p=>p.name).slice(0,3).join(' / ')}}</h3><p>{{item.note.title||'未提供标题'}}</p><blockquote>{{item.products.products[0].evidence[0]?.excerpt}}</blockquote><div class="xr-opportunity-score"><strong>{{item.score.total===null?'证据不足':item.score.total+' / 100'}}{{item.score.estimated?' · 估':''}}</strong><span>已知 {{item.score.observedPoints}} · 覆盖 {{item.score.coverageWeight}} / 100</span></div><RouterLink class="xr-button" :to="source(item.note)">查看原文与评分依据 →</RouterLink></article></div>
      <p v-else class="xr-analysis-empty">当前日期与赛道暂无可识别商品线索。补充榜单历史或人工研究后再判断。</p>
      <p class="xr-muted">内部评分不代表官方评级、销量、利润或转化；缺失项不补0，也不重新分配权重。候选商品需在详情中确认加入。</p>
    </section>
    <section class="xr-panel xr-section"><div class="xr-panel-heading"><div><h2>反复出现的商品词</h2><p>标题 / 描述中的商品与场景词；同篇笔记每天只计一次，不以评论增加词频</p></div><span class="xr-tag">规则提取</span></div><div class="xr-keywords"><div v-for="(k,i) in resource.data.value.keywords" :key="k.word"><span>{{String(i+1).padStart(2,'0')}}</span><strong>{{k.word}}</strong><small>{{k.count}} 次出现 · {{k.days}} 天</small><b v-if="k.days>1">持续出现</b></div></div><p v-if="!resource.data.value.keywords.length" class="xr-muted">暂无匹配关键词，旧快照缺少正文时不使用当前正文补齐。</p><p class="xr-muted">词频扫描 {{resource.data.value.scan.scannedRecords}} / {{resource.data.value.scan.totalRecords}} 篇日记录{{resource.data.value.scan.truncated?'，达到10000条扫描上限，当前词频不完整':'，未截断'}}；每日笔记总数独立全量聚合。</p></section>
    <div class="xr-trend-grid"><section class="xr-panel xr-section"><h2>低粉高互动候选</h2><p class="xr-muted">快照粉丝数精确且为1至4,999，新增互动排序值大于500；估算指标保留标记</p><RouterLink v-for="n in resource.data.value.lowFan" :key="n.id" class="xr-insight-row" :to="source(n)"><span>{{n.title||'未提供标题'}}<small>粉丝 <MetricValue :metric="n.fans"/></small></span><b>+<MetricValue :metric="n.metrics.add_interactive"/></b></RouterLink><p v-if="!resource.data.value.lowFan.length" class="xr-muted">暂无符合条件的已存笔记</p></section><section class="xr-panel xr-section"><h2>收藏增长值得关注</h2><p class="xr-muted">按所选日期新增收藏排序；估算值不代表购买行为</p><RouterLink v-for="n in resource.data.value.growing" :key="n.id" class="xr-insight-row" :to="source(n)"><span>{{n.title||'未提供标题'}}<small>{{n.category}}</small></span><b>+<MetricValue :metric="n.metrics.add_collected"/></b></RouterLink><p v-if="!resource.data.value.growing.length" class="xr-muted">暂无可用新增收藏记录</p></section></div>
  </template>
</section>
</template>

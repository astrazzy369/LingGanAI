<script setup lang="ts">
import type { SelectionAnalysis,AnalysisEvidence } from '../types'
import IntentEvidence from './IntentEvidence.vue'
defineProps<{analysis:SelectionAnalysis}>()
const source=(e:AnalysisEvidence)=>e.source==='title'?'标题':e.source==='description'?'描述 / 话题':'评论 '+((e.index??0)+1)
const facets=[['sellingPoints','卖点线索'],['prices','价格关注'],['questions','常见疑问'],['painPoints','痛点线索'],['scenarios','使用场景'],['alternatives','替代 / 对比']] as const
const time=(at:number)=>new Date(at).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai',hour12:false})
</script>
<template>
<section class="xr-panel xr-section xr-selection-analysis" aria-label="商品与选品分析">
  <div class="xr-panel-heading"><div><span class="xr-eyebrow">PRODUCT RESEARCH</span><h2>商品识别</h2><p>{{analysis.note.rank_date}} · {{analysis.note.category}} · {{analysis.note.sample?'样例数据':'真实已存数据'}} · 规则提取</p></div><span class="xr-tag">{{analysis.products.version}}</span></div>
  <div v-if="analysis.products.products.length" class="xr-product-hints"><article v-for="product in analysis.products.products" :key="product.name" class="xr-product-hint"><div><h3>{{product.name}}</h3><span class="xr-tag">{{product.category}} · {{product.kind==='category'?'仅品类线索':'商品词线索'}}</span></div><blockquote v-for="(e,i) in product.evidence" :key="i"><small>{{source(e)}}</small>{{e.excerpt}}</blockquote></article></div>
  <p v-else class="xr-analysis-empty">{{analysis.contentAvailable?'当前规则未识别到具体商品，请结合原文人工补充。':'所选快照未保存正文，无法据此识别商品。'}} 不生成默认商品。</p>
  <div class="xr-facets"><details v-for="[key,label] in facets" :key="key"><summary>{{label}} <span>{{analysis.products.facets[key].length}} 条</span></summary><blockquote v-for="(e,i) in analysis.products.facets[key]" :key="i"><small>{{source(e)}}</small>{{e.excerpt}}</blockquote><p v-if="!analysis.products.facets[key].length" class="xr-muted">暂无匹配依据</p></details></div>
  <div class="xr-score-heading"><div><span class="xr-eyebrow">INTERNAL POTENTIAL · {{analysis.score.version}}</span><h2>选品潜力评分</h2><p>已保存数据支持的研究优先级，按固定权重计算</p></div><div class="xr-score-total"><strong>{{analysis.score.total===null?'—':analysis.score.total}}<small v-if="analysis.score.total!==null"> / 100</small></strong><span>{{analysis.score.grade}}{{analysis.score.estimated?' · 含估算':''}}</span></div></div>
  <p class="xr-score-coverage">已知得分 {{analysis.score.observedPoints}} · 证据覆盖权重 {{analysis.score.coverageWeight}} / 100。{{analysis.score.total===null?'缺失项未归零或重新分配权重，暂不输出完整总分。':'各维度证据齐全，分值仍需人工验证。'}}</p>
  <div class="xr-score-dimensions"><article v-for="d in analysis.score.dimensions" :key="d.key" :data-score-dimension="d.key"><div><h3>{{d.label}}</h3><strong>{{d.points===null?'未评分':d.points+' / '+d.weight}} <small v-if="d.estimated">估</small></strong></div><p>输入：{{d.input}}</p><p>{{d.reason}}</p><details><summary>查看规则 · 权重 {{d.weight}}</summary><p>{{d.rule}}</p></details></article></div>
  <p class="xr-muted">{{analysis.score.disclaimer}}</p>
  <IntentEvidence v-if="analysis.comments.sampleCount" :analysis="analysis.comments"/>
  <p v-else class="xr-analysis-empty">所选榜单日期尚无已存评论样本，购买意向待补充。异步任务未完成不等于没有需求。</p>
  <p class="xr-muted">截至 {{analysis.history.throughDate}} 前30天：{{analysis.history.availableDays}} 个已存日，本笔记出现 {{analysis.history.appearedDays}} 日。评论对应 {{analysis.commentContext.rankDate??'尚无对应任务'}}<template v-if="analysis.commentContext.fetchedAt">，最近采集 {{time(analysis.commentContext.fetchedAt)}}（北京）</template>。</p>
  <details class="xr-analysis-limits"><summary>数据与规则边界</summary><p v-for="limit in [...analysis.limitations,...analysis.products.limitations]" :key="limit">{{limit}}</p></details>
</section>
</template>

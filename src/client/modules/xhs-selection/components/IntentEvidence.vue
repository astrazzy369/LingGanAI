<script setup lang="ts">
import type { PurchaseIntentAnalysis } from '../types'
defineProps<{analysis:PurchaseIntentAnalysis}>()
const labels={positive:'明确意向',negative:'否定 / 放弃',uncertain:'不确定 / 引用',none:'需求线索'}
</script>
<template>
<section class="xr-intent-section">
  <h3>购买意向线索</h3>
  <p class="xr-intent-summary">输入 {{analysis.inputCount}} 条 · 去重后 {{analysis.sampleCount}} 条 · 排除重复 {{analysis.duplicateCount}} 条</p>
  <div class="xr-intent-counts"><span>明确意向 <b>{{analysis.purchaseIntent}}</b></span><span>否定 / 放弃 <b>{{analysis.negativeIntent}}</b></span><span>不确定 / 引用 <b>{{analysis.uncertainIntent}}</b></span><span>价格关注 <b>{{analysis.priceQuestions}}</b></span><span>疑问 <b>{{analysis.questions}}</b></span></div>
  <p class="xr-muted">同条评论可包含多种需求标签；购买意向按去重评论互斥分类。假设、引用和正负混合不计入明确意向。这里只统计文本线索，不是购买转化率。</p>
  <details v-if="analysis.matches.length" class="xr-intent-evidence"><summary>查看 {{analysis.matches.length}} 条匹配原文与判定依据</summary><article v-for="m in analysis.matches" :key="m.commentId??m.index"><div><span class="xr-tag" :class="m.intent==='negative'?'error':m.intent==='positive'?'validated':'pending'">{{labels[m.intent]}}</span><small>评论 {{m.index+1}} · {{m.labels.join(' / ')}}</small></div><blockquote>{{m.excerpt}}</blockquote><p>{{m.reason}}</p></article></details>
  <p v-else class="xr-muted">当前样本未匹配需求或购买意向词，仍需结合原评论人工判断。</p>
  <p v-for="limit in analysis.limitations" :key="limit" class="xr-muted">{{limit}}</p>
</section>
</template>

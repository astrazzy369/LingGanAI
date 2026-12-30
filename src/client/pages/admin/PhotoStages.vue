<script setup lang="ts">
import type {SkillRow} from '../../../shared/skills'
defineProps<{items:SkillRow[]}>()
const emit=defineEmits<{sample:[stage:string];history:[feature:string];edit:[name:string]}>()
const stages=[
 {id:'observe',label:'01　主视觉识别',text:'观察本张原图及指定辅助图，区分商品、搭配和背景，记录原拍法与可见范围。',image:'image-observe-plan',full:'image-observe-plan'},
 {id:'plan',label:'02　专业拍摄规划',text:'根据已知商品信息安排构图和拍摄重点。',image:'image-inspire-plan',full:'image-batch-plan'},
 {id:'image',label:'03　最终生图',text:'核对商品特征，按本次要求生成单张图片。原笔记文案仅供文案环节使用。',image:'image-inspire-multi',full:'image-batch'}
]
</script>
<template>
<div class="flow">
 <article v-for="s in stages" :key="s.id" class="glass-panel">
  <h2>{{s.label}}</h2><p>{{s.text}}</p>
  <div><RouterLink :to="{path:'/admin/prompts',query:{feature:s.image,area:'base'}}">编辑图片模板 ↗</RouterLink>
   <RouterLink :to="{path:'/admin/prompts',query:{feature:s.full,area:'full'}}">编辑整篇模板 ↗</RouterLink></div>
  <div><button @click="emit('sample',s.id)">离线预览</button>
   <button @click="emit('history',s.image)">图片历史</button>
   <button v-if="s.image!==s.full" @click="emit('history',s.full)">整篇历史</button></div>
  <details><summary>查看与编辑补充规则</summary>
   <details v-for="r in items.filter(i=>i.modules.some(m=>['images','full-note'].includes(m))&&i.stages.includes(s.id)&&i.group!=='类目')" :key="r.id" class="rule">
    <summary>{{r.title}} · {{r.enabled?'v'+r.version:'已停用'}}</summary>
    <pre>{{r.body}}</pre><button @click="emit('edit',r.name)">编辑完整规则</button>
   </details>
  </details>
 </article>
 <p class="glass-panel wide">可在「规则编辑」按商品名搜索类目知识。实际任务请在任务详情打开「完整提示词追踪」，查看每一步的输入、原始回复、采用结果和复用记录。旧任务不补发识图。</p>
</div>
</template>
<style scoped>
.rule{margin:12px 0}.rule pre{white-space:pre-wrap;overflow-wrap:anywhere;font:inherit;line-height:1.75}.flow{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(300px,100%),1fr));gap:14px;margin:18px 0}.glass-panel{padding:22px;min-width:0}h2{font-size:18px}p{line-height:1.8;color:var(--lg-secondary)}article>div,details div{display:flex;align-items:center;flex-wrap:wrap;margin:16px 0;gap:12px}a{color:var(--lg-accent)}.wide{grid-column:1/-1}summary,button{cursor:pointer}button{background:var(--lg-raised);border:1px solid #8884;border-radius:8px;color:inherit;padding:8px 12px}button:hover{border-color:var(--lg-accent)}
</style>
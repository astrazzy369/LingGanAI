<script setup lang="ts">
import {computed,ref} from 'vue'
import {liveOrder,livePhases,livePhaseOf,type LivePhase} from '../../../shared/live-phases'
import {scopeKeys} from '../../../shared/prompt-scopes'
import LiveVariables from './LiveVariables.vue'
import {motionTypes} from '../../../shared/live-settings'
import type {SkillRow} from '../../../shared/skills'
const props=defineProps<{items:SkillRow[]}>()
defineEmits<{edit:[name:string];history:[];sample:[subject:string,action:string,amplitude:string,mode:string]}>()
const subject=ref('食饮生鲜'),action=ref<typeof motionTypes[number]>('subtle'),amplitude=ref('gentle')
const mode=ref('standard')
const labels={subtle:'轻微动态',camera:'镜头运动',product:'商品展示'}
const phase=ref<LivePhase>('vision'),query=ref('')
const all=computed(()=>props.items.filter(s=>s.modules.includes('live')&&s.stages.includes('video')))
const group=(k:LivePhase)=>all.value.filter(s=>livePhaseOf(s)===k)
const rows=computed(()=>{
 const term=query.value.trim().toLowerCase()
 const found=group(phase.value).filter(s=>[s.title,s.name,s.body,s.h3Zh,s.h3Body,s.h3Subject,s.subject,s.cues].join(' ').toLowerCase().includes(term))
 if(phase.value!=='category')return found
 const parent=subject.value.split(' / ')[0]
 const rank=(s:SkillRow)=>s.subject===subject.value?0:s.subject===parent?1:s.subject.startsWith(parent+' / ')?2:3
 return found.sort((a,b)=>rank(a)-rank(b))
})
const notes={
 vision:'标准生成仅复用已有资料，缺少资料时从原图出发，不请求文字模型。高级生成同批每张不同原图调用一次识图模型，合并场景识别、动作规划与英文改写。',
 scene:'按图匹配起始画面。可编辑场景提示词、匹配线索和展示方式，手选展示优先。',
 category:'预览类目及其细类排在列表前面。实际生成时优先匹配具体商品，再回到父类。MiniMax 的商品保护来自 Live 类目英文稿。可在上方编辑基础动作描述。',
 motion:'同组优先使用本图规划，否则按场景或类目匹配。轻柔、适中可分别编辑，主体与镜头配合在「首帧与连续性」。',
 camera:'按拍摄方式和运动类型匹配。镜头描述仅作为模型指引。',
 space:'保持原有空间关系、光向及受力。补充识图时可使用返回的背景描述。',
 continuity:'将首帧与连续性要求写进模型提示词。不会按相似度拒收视频或自动重试。',
 model:'按真实模型 ID 或系列匹配。文戏使用参考图，供应商没有承诺首帧像素完全一致。',
 output:'选择最终分镜结构。{{body}} 代表上面各阶段合成的文字。展开历史回放可对照供应商当时收到的完整提示词。'
}
</script>
<template>
<div class="live-flow">
 <div class="bar"><b>Live 图生成流程</b><button @click="$emit('history')">历史视频回放</button></div>
 <div class="samples">
  <div class="bar">
   <label>预览类目<select v-model="subject"><option v-for="key in scopeKeys" :key="key">{{key}}</option></select></label>
   <label>生成方式<select v-model="mode"><option value="standard">标准生成</option><option value="advanced">高级生成</option></select></label>
   <label>动态类型<select v-model="action"><option v-for="key in motionTypes" :key="key" :value="key">{{labels[key]}}</option></select></label>
   <label>动态幅度<select v-model="amplitude"><option value="gentle">轻柔</option><option value="moderate">适中</option></select></label>
   <button @click="$emit('sample',subject,action,amplitude,mode)">预览完整提示词</button>
   <RouterLink :to="{path:'/admin/prompts',query:{feature:'fragment:photography',subject,motion:action+'-'+amplitude}}">编辑动作描述 ↗</RouterLink>
   <RouterLink :to="{path:'/admin/prompts',query:{feature:'fragment:product-strategy',subject}}">编辑商品保护 ↗</RouterLink>
  </div>
  <small>所选条件用于离线预览和打开类目规则。下方展示各阶段全部规则，可按名称或正文搜索。</small>
 </div>
 <div class="layout"><div class="steps">
 <button v-for="(key,i) in liveOrder" :key="key" :aria-pressed="phase===key" @click="phase=key;query=''">{{i+1}}　{{livePhases[key]}} <small>{{group(key).length}}</small></button>
 </div>
 <section><h2>{{livePhases[phase]}}</h2><p>{{notes[phase]}}</p>
 <details><summary>可用变量与匹配条件</summary><LiveVariables/></details>
 <input type="search" placeholder="在本阶段搜索规则、类目、中英文正文" v-model="query">
 <details v-for="s in rows" :key="s.id" :open="rows.length===1">
 <summary>{{s.title}}　<small>v{{s.version}} {{s.enabled?'':'已停用'}}</small></summary>
 <small>{{s.subject||'全部类目'}} · {{s.model||s.adapter||'全部模型'}} · 优先级 {{s.priority}}<template v-if="s.exclusive"> · 互斥组 {{s.exclusive}}</template></small>
 <p v-if="s.h3Subject">英文商品名称　{{s.h3Subject}}</p>
 <p v-if="s.cues">匹配线索　{{s.cues}}</p><template v-if="s.h3Body"><small>中文审阅稿</small><pre>{{s.h3Zh||s.body}}</pre><small>{{s.livePhase==='vision'?'文字模型英文指令':'MiniMax H3 英文执行稿'}}</small><pre lang="en">{{s.h3Body}}</pre><template v-if="s.h3Zh&&s.h3Zh!==s.body"><small>其他模型正文</small><pre>{{s.body}}</pre></template></template><pre v-else>{{s.body}}</pre>
 <button @click="$emit('edit',s.name)">编辑完整规则 ↗</button></details>
 <p v-if="!rows.length">没有匹配的规则</p>
 </section></div>
</div>
</template>
<style scoped>
.samples{padding:14px;margin:0 0 16px;border:1px solid #ffffff18;border-radius:12px;background:#ffffff06}.samples .bar{margin-bottom:8px}.samples label{display:flex;gap:8px;align-items:center;max-width:100%;white-space:nowrap}.samples select{min-width:0;border:1px solid #ffffff18;background:#242528;color:inherit;border-radius:8px;padding:9px}
.live-flow{padding:18px 0}.bar,.layout{display:flex;gap:14px;align-items:center;flex-wrap:wrap}.bar{margin-bottom:16px}.bar b{margin-right:auto;font-size:18px}.layout{align-items:flex-start}.steps{flex:0 0 225px;display:grid;gap:6px}.steps small{float:right}.steps button{text-align:left}.steps [aria-pressed=true]{background:#27505b;color:#baf5ff}section{min-width:0;flex:1 1 360px;background:#ffffff06;border:1px solid #ffffff18;border-radius:12px;padding:20px}button,input{padding:10px 14px;border-radius:8px;border:1px solid #ffffff18;background:#ffffff08;color:inherit}input{width:100%;margin-bottom:10px}button,summary{cursor:pointer}details{padding:12px 0;border-top:1px solid #ffffff18}pre,p{white-space:pre-wrap;overflow-wrap:anywhere;line-height:1.7;font-family:inherit;color:#bfc7d0}a{color:#8deaff}small{color:#acb6be}@media(max-width:740px){.steps{flex:1 1 100%;grid-template-columns:1fr 1fr}}
</style>

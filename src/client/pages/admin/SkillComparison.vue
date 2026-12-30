<script setup lang="ts">
import {computed} from 'vue'
import {stages,type SkillTrace} from '../../../shared/skills'
import {displays,liveSupports} from '../../../shared/live-scene'
import RuleDiff from './RuleDiff.vue'
type Result={messages:{role:string;content:string}[];trace?:SkillTrace}
type LivePreview={generationMode?:string;warning?:string;rewritePrompt?:string;rewrite?:boolean;evidence?:{origin?:string;hints?:string;support?:string};analysis?:string;planner?:string;previousPlanner?:string;planId?:string}
const props=defineProps<{value:{lightingVersion?:string;live?:LivePreview;feature?:string;version?:string;previous:Result;candidate:Result;scope?:{sources?:Record<string,string>;focusSource?:string;adapter?:string};fragments?:Record<string,string>};history?:boolean}>()
const emit=defineEmits<{select:[name:string]}>()
const trace=computed(()=>props.value.candidate.trace)
const combined=(r:Result)=>r.messages.map(m=>m.content).join('\n\n')
const label=(name:string)=>trace.value?.hits.find(h=>h.name===name)?.title??name
const liveSource=computed(()=>{
 const live=props.value.live,ctx=trace.value?.context
 if(live?.evidence?.origin)return live.evidence.origin
 if(live?.generationMode==='advanced')return '未粘贴规划回复'
 if(!props.history&&(ctx?.elements?.length||ctx?.display&&ctx.display!=='unknown'))return '手选条件'
 return '无拍摄资料'
})
</script>
<template>
<div class="report">
 <p v-if="trace?.context">{{stages[trace.context.stage]}}　·　{{trace.context.subject}}　·　{{trace.context.model}}</p>
 <p v-if="history&&value.lightingVersion">候选栏按当前拍摄规则更新现场光线（{{value.lightingVersion}}），沿用原任务数据和已有规划。</p>
 <template v-if="value.live">
 <p v-if="history"><template v-if="value.live.generationMode">{{value.live.generationMode==='standard'?'标准生成':'高级生成'}}　·　</template>候选栏使用当前动作经验和已有场景资料。回放不重新识图，不重写历史动作规划。</p>
 <p v-else-if="value.live.generationMode">{{value.live.generationMode==='standard'?'标准生成 · 不调用文字模型':'高级生成 · 同批每张不同原图只识图规划一次'}}　·　离线预览</p>
 <p>场景依据　{{liveSource}}　{{displays[trace?.context.display||'']}}　{{trace?.context.camera}}　{{trace?.context.framing}}
 <template v-if="value.live.evidence?.support">　{{liveSupports[value.live.evidence.support]||value.live.evidence.support}}</template></p>
 <p v-if="value.live.warning" role="status" class="warning">{{value.live.warning}}</p>
 <details v-if="value.live.evidence"><summary>该图使用的场景资料</summary><pre>{{JSON.stringify(value.live.evidence,null,2)}}</pre></details>
 <details v-if="trace?.review" open><summary>中文审阅稿 · 仅供查看</summary><pre>{{trace.review}}</pre></details>
 <details v-if="value.live.rewritePrompt" open><summary>标准词库无法完整转换，请修改或切换高级生成。离线预览未调用模型</summary><pre>{{value.live.rewritePrompt}}</pre></details>
 <details v-if="value.live.analysis"><summary>当时实际提交的{{value.live.rewrite?'中文动作改写':'识图与动作规划'}} · {{value.live.planId}}</summary><pre>{{value.live.analysis}}</pre></details>
 <details v-if="value.live.previousPlanner!==undefined" open><summary>识图与动作规划指令 · 草稿与发布版差异</summary><RuleDiff :before="value.live.previousPlanner" :after="value.live.planner||''"/></details>
 <details v-if="value.live.previousPlanner!==undefined"><summary>识图与动作规划提示词 · 当前发布版</summary><pre>{{value.live.previousPlanner||'当前条件没有匹配识图指令'}}</pre></details>
 <details v-if="value.live.planner!==undefined" :open="!!value.live.warning||value.live.previousPlanner!==undefined"><summary>{{value.live.rewrite?'中文动作改写':'高级生成的识图与动作规划'}}提示词 · {{value.live.previousPlanner!==undefined?'候选版本':'当前版本'}}</summary><pre>{{value.live.planner||'当前条件没有匹配识图指令'}}</pre></details>
 </template>
 <p v-if="value.version">基础版本 {{value.version}}　{{value.scope?.focusSource}}　{{value.scope?.adapter}}</p>
 <details v-if="trace?.parts?.length" open><summary>继承顺序与段落来源</summary>
 <div v-for="(part,i) in trace.parts" :key="i" class="piece">
 <button @click="emit('select',part.name)">{{part.layer}}　/　{{label(part.name)}}　/　{{part.section}} ↗</button>
 <p v-if="part.review">{{part.review}}</p><div>{{part.text}}</div></div></details>
 <p v-if="trace?.skipped.length">未叠加　{{trace.skipped.join('、')}}</p>
 <p v-if="trace?.removed.length">已去重或排除　{{trace.removed.join('、')}}</p>
 <details v-if="value.feature"><summary>模板、类目与固定片段</summary>
 <p v-for="(s,k) in value.scope?.sources" :key="k">{{k}}　·　{{s}}</p>
 <p v-for="(s,k) in value.fragments" :key="k">{{k}}　·　{{s}}</p></details>
 <details open><summary>逐行差异 · 新增 / 删除 / 修改</summary>
 <RuleDiff :before="combined(value.previous)" :after="combined(value.candidate)"/></details>
 <div class="columns">
 <div v-for="(r,i) in [value.previous,value.candidate]" :key="i"><h3>{{i&&trace?.review?(value.live?.warning?'MiniMax 临时分镜 · ':'MiniMax 英文执行稿 · '):''}}{{i?(history?'当前规则回放':'候选完整提示词'):(history?'当时提交的原文':'当前生效版本')}}</h3>
 <div v-for="(m,j) in r.messages" :key="j"><small>{{m.role==='system'?'系统指令':'任务数据'}} · {{m.content.length}} 字符</small><pre>{{m.content}}</pre></div></div>
 </div>
</div>
</template>
<style scoped>
.warning{color:#f9cc89}
.report{line-height:1.65;font-size:14px;color:#d6dbe2}.columns{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:14px}pre,.piece{background:#0003;padding:14px;border-radius:10px;white-space:pre-wrap;overflow-wrap:anywhere;margin:8px 0;font:inherit}details{border-top:1px solid #ffffff1c;padding:12px 0}summary{cursor:pointer}button{padding:0;color:#8ee9fa;background:none;border:none;cursor:pointer;margin-bottom:6px}small{color:#95a2b1}@media(max-width:1160px){.columns{grid-template-columns:1fr}}
</style>

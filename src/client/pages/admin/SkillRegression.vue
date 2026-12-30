<script setup lang="ts">
import {computed,ref} from 'vue'
import {api} from '../../services/auth'
import {useAuthStore} from '../../stores/auth'
import {modules,stages,type Skill} from '../../../shared/skills'
import type {skillRegression} from '../../../../server/prompts/skill-regression'

const props=defineProps<{revision:number;active:string;enabled:boolean;rule?:Skill}>()
type Report=Awaited<ReturnType<typeof skillRegression>>
const auth=useAuthStore(),report=ref<Report>(),busy=ref(false),error=ref(''),onlyChanges=ref(false)
const draft=computed(()=>{
 const s=props.rule
 return s&&!s.modules.includes('live')&&!s.stages.includes('video')&&s.group!=='Live 场景'?s:undefined
})
const changes=computed(()=>report.value?.rows.filter(row=>row.changed).length??0)
const warned=computed(()=>report.value?.rows.filter(row=>row.after.warnings.length).length??0)
const covered=computed(()=>report.value?.rows.some(row=>row.before.hits.includes(draft.value?.name??'')||row.after.hits.includes(draft.value?.name??'')))
async function check(){
 if(busy.value)return
 busy.value=true;error.value='';report.value=undefined;onlyChanges.value=false
 try{
  const result=await api<Report>('/admin/prompts/skills/preview',{method:'POST',csrf:auth.csrfToken,body:{regression:true,expected:props.revision,skill:draft.value}})
  if(result.release!==props.active)throw Error('规则版本已更新，请刷新后重新检查')
  report.value=result
 }catch(e){error.value=e instanceof Error?e.message:'检查失败，请重试'}finally{busy.value=false}
}
function download(){
 if(!report.value)return
 const href=URL.createObjectURL(new Blob([JSON.stringify(report.value,null,2)],{type:'application/json'}))
 const a=document.createElement('a')
 a.href=href;a.download='Skill-回归-r'+props.revision+'.json';a.click()
 setTimeout(()=>URL.revokeObjectURL(href),5000)
}
</script>

<template>
 <section class="regression glass-panel">
  <header><h2>固定样例回归</h2><div class="actions">
   <button v-if="report" class="secondary-button" @click="download">导出检查摘要</button>
   <button class="primary-button" :disabled="busy||!active" @click="check">{{busy?'检查中…':'运行 8 组样例'}}</button>
  </div></header>
  <p v-if="draft">比较{{enabled?'当前发布版':'不叠加 Skill 的输入'}}与加入编辑内容后的结果。当前规则「{{draft.title||'未命名'}}」。</p>
  <p v-else>比较固定输入在叠加已发布规则前后的变化。要检查单条改动，请先到「规则编辑」修改或选择图文草稿。</p>
  <p>只检查商品事实、用户要求、单图指令和重复长句。使用模拟文字，无需读取用户任务或调用模型，不评估实际画质、费用、Live 或画布。</p>
  <p v-if="!enabled" class="warning">当前 Skill 引擎已停用，以下为模拟启用结果。</p>
  <p v-if="error" role="alert">{{error}}</p>
  <template v-if="report">
   <div class="summary"><strong role="status">共 {{report.rows.length}} 组　{{changes}} 组变化　{{warned}} 组需核对</strong>
    <label><input v-model="onlyChanges" type="checkbox"> 只看变化</label></div>
   <p v-if="draft&&!covered" class="warning">本组样例未覆盖这条规则的命中条件，建议通过「匹配预览」补查。</p>
   <p v-if="onlyChanges&&!changes">各组编译结果均未变化。</p>
   <details v-for="row in report.rows.filter(row=>!onlyChanges||row.changed)" :key="row.subject">
    <summary>
     <span>{{row.subject}}</span>
     <span>{{modules[row.module]}} · {{stages[row.stage]}}</span>
     <span>{{row.before.length}} → {{row.after.length}} 字</span>
     <strong :class="{warning:row.after.warnings.length}">{{row.after.warnings.length?'需核对':row.changed?'已变化':'无变化'}}</strong>
    </summary>
    <p>{{row.fact}} · {{row.request}}</p>
    <div class="pair"><div v-for="side in (['before','after'] as const)" :key="side">
     <strong>{{side==='before'?report.baseline:draft?'叠加编辑内容':'当前发布版'}} · 命中 {{row[side].hits.length}} 条</strong>
     <p>{{row[side].hits.join('、')||'未命中规则'}}</p>
     <p v-if="row[side].warnings.length" class="warning">{{row[side].warnings.join('、')}}</p>
     <small>内容指纹 {{row[side].hash.slice(0,16)}}</small>
    </div></div>
   </details>
  </template>
 </section>
</template>

<style scoped>
.regression{padding:22px;margin:16px 0;line-height:1.65;overflow-wrap:anywhere}
header,.summary,.actions{display:flex;gap:12px;align-items:center;justify-content:space-between;flex-wrap:wrap}
h2{margin:0;font-size:20px}
p{font-size:14px;margin:8px 0}
button{cursor:pointer}
button:disabled{opacity:.65;cursor:wait}
.summary{margin:24px 0 12px}
.summary input{width:auto;vertical-align:middle}
details{border-top:1px solid var(--lg-line);padding:14px 0}
summary{display:grid;grid-template-columns:1.4fr 1.6fr 1fr .62fr;align-items:center;gap:10px;cursor:pointer;font-size:14px}
summary span:first-child:before{content:'›';display:inline-block;margin-right:10px;color:var(--blue)}
details[open] summary span:first-child:before{transform:rotate(90deg)}
summary strong{color:var(--blue)}
.warning,[role=alert]{color:#d98a35}
.pair{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:14px}
.pair>div{padding:14px;border:1px solid var(--lg-line);border-radius:10px}
small{opacity:.76}
@media(max-width:840px){summary{grid-template-columns:1fr 1fr}.pair{grid-template-columns:1fr}.regression{padding:14px}}
</style>

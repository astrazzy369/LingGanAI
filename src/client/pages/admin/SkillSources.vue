<script setup lang="ts">
import {ref,computed,onMounted} from 'vue'
import {api} from '../../services/auth'
import {scopeKeys,scopeModules,scopeId,resolvedBody,type Overrides} from '../../../shared/prompt-scopes'
import {adapterNames} from '../../../shared/prompt-adapters'
interface Source {feature:string;name:string;activeVersionId:string}
type Version={id:string;versionNumber:number;body:string;overrides?:Overrides;fragments:Record<string,string>}
const props=defineProps<{subject:string}>()
const rows=ref<Source[]>([]),active=ref<Source>(),version=ref<Version>(),busy=ref(false),error=ref('')
const subject=ref(props.subject||'通用商品'),area=ref('base'),query=ref('')
const group=(s:string)=>s.startsWith('live')?'Live 图':s.includes('copy')||s.includes('title')||s.includes('topics')||s==='note-rewrite'?'文案与标题':s.startsWith('fragment:')?'共用策略与片段':s.includes('batch')||s.includes('redo')?'整篇生成':'图片与视觉'
const groups=computed(()=>['共用策略与片段','图片与视觉','整篇生成','文案与标题','Live 图'].map(label=>({label,items:rows.value.filter(s=>group(s.feature)===label&&(s.name+s.feature).toLowerCase().includes(query.value.trim().toLowerCase()))})))
const sources=computed(()=>[...new Set(['通用商品',subject.value.split(' / ')[0],subject.value])].map(s=>scopeId(area.value,s)))
const effective=computed(()=>version.value&&resolvedBody(version.value.body,version.value.overrides??{},area.value,subject.value))
const raw=computed(()=>{
 const body=version.value?.body??''
 try{return JSON.stringify(JSON.parse(body),null,2)}catch{return body}
})
async function select(s:Source){
 busy.value=true;active.value=s;area.value=s.feature.startsWith('image-batch')?'full':'base'
 version.value=undefined;error.value=''
 try{
  const info=await api<{versions:Version[];activeVersionId:string}>('/admin/prompts/'+encodeURIComponent(s.feature))
  version.value=info.versions.find(v=>v.id===info.activeVersionId)
  if(!version.value)error.value='此模板尚未发布'
 }catch(e){error.value=(e as Error).message}finally{busy.value=false}
}
onMounted(async()=>{
 try{rows.value=(await api<{items:Source[]}>('/admin/prompts')).items
 const first=rows.value.find(s=>s.feature==='image-inspire-multi')??rows.value[0]
 if(first)await select(first)
 }catch(e){error.value=(e as Error).message}
})
</script>
<template>
<div class="source-library">
 <aside class="glass-panel"><input type="search" placeholder="查找原模板、策略或片段" v-model="query">
 <nav><section v-for="g in groups" :key="g.label" v-show="g.items.length"><h3>{{g.label}} · {{g.items.length}}</h3>
 <button v-for="s in g.items" :key="s.feature" :disabled="busy" :class="{on:s.feature===active?.feature}" @click="select(s)">{{s.name}}</button></section></nav></aside>
 <article class="glass-panel"><p v-if="error" role="alert">{{error}}</p><p v-if="busy">正在读取已发布原文…</p>
 <template v-if="active&&version"><header><h2>{{active.name}} · v{{version.versionNumber}}</h2>
 <RouterLink :to="{path:'/admin/prompts',query:{feature:active.feature,subject,area}}">编辑原文与版本 ↗</RouterLink></header>
 <small>{{active.feature}}　/　{{version.id}}</small>
 <div v-if="!active.feature.startsWith('fragment:')">
 <select v-model="area" aria-label="创作入口"><option v-for="a in scopeModules(active.feature)" :key="a" :value="a">{{a==='full'?'整篇':a==='hot'?'热门标题':'独立创作'}}</option></select>
 <select v-model="subject" aria-label="原文类目"><option v-for="s in scopeKeys" :key="s">{{s}}</option></select>
 <h3>当前类目的完整模板</h3><pre>{{effective?.body}}</pre>
 <details v-for="s in sources" :key="s" :open="!!version.overrides?.[s]"><summary>{{s}} · {{version.overrides?.[s]?'类目原文':'沿用上层'}}</summary>
 <div v-for="(t,k) in version.overrides?.[s]" :key="k"><small>{{k}}</small><pre>{{t}}</pre></div></details>
 <details v-if="version.overrides?.['@models']"><summary>模型适配原文</summary>
 <div v-for="(t,k) in version.overrides['@models']" :key="k"><small>{{adapterNames[k]||k}}</small><pre>{{t}}</pre></div></details></div>
 <details :open="active.feature.startsWith('fragment:')"><summary>原始正文与片段版本</summary><pre>{{raw}}</pre>
 <p v-for="(id,name) in version.fragments" :key="name">{{name}} · {{id}}</p></details></template>
 </article>
</div>
</template>
<style scoped>
.source-library{display:grid;grid-template-columns:minmax(250px,28%) minmax(0,1fr);gap:16px}article,aside{padding:20px;min-width:0;align-self:start}nav{max-height:68vh;overflow:auto}h3{font-size:14px;color:#8fdde7;margin:20px 0 8px}input,select,button{padding:10px;background:#19191d;border-radius:9px;color:inherit;border:1px solid #ffffff18;margin:5px 5px 0 0;max-width:100%}input,button{width:100%;text-align:left}button,summary{cursor:pointer}.on,button:hover,a{color:#8eeafa;border-color:#8eeafa70}small{color:#aaa}header{display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:8px}details{padding:14px 0;border-top:1px solid #ffffff19}pre{white-space:pre-wrap;overflow-wrap:anywhere;font:inherit;font-size:14px;background:#08090c66;padding:14px;border-radius:9px;line-height:1.8}article{overflow-wrap:anywhere}@media(max-width:950px){.source-library{grid-template-columns:1fr}nav{max-height:210px}}
</style>
<script setup lang="ts">
import {computed,ref,watch} from 'vue'
import {copyDirections} from '../../../shared/copy-directions'
import {scopeModules} from '../../../shared/prompt-scopes'
const props=defineProps<{templates:{feature:string;name:string}[];feature:string;area:string;locked:boolean}>()
const emit=defineEmits<{select:[feature:string,area:string]}>()
const groups:Record<string,string[]>={
 '文案生成':['copywriting','copywriting-personal','fragment:copy-common','fragment:copy-selling',...copyDirections.map(d=>'fragment:'+d.key)],
 '图片生成':['image-observe-plan','image-inspire-plan','image-inspire-multi','image-free-plan','image-free-multi','image-scene-plan','image-scene-multi','image-inspire','image-free','image-scene','image-batch-plan','image-batch','image-fission-plan','image-fission','optimizer'],
 '整篇生成':['image-observe-plan','copywriting','image-batch-plan','image-batch','image-analysis','optimizer','note-image-redo','note-rewrite'],
 '热门标题':['title-variants','copywriting','copywriting-personal','topics'],
 '识图与检查':['product-locate','product-check','image-analysis'],
 'Live 图':['live-h3','live-delivery','live'],
 '商品策略与共享规则':['fragment:product-strategy','fragment:photography','fragment:visual-plan','fragment:identity','fragment:safety']
}
const other=computed(()=>props.templates.map(t=>t.feature).filter(f=>!Object.values(groups).flat().includes(f)))
const all=computed(()=>({...groups,'其他模板':other.value}) as Record<string,string[]>)
const tab=ref('文案生成')
const areaFor=(tab:string,f:string)=>scopeModules(f).find(m=>m===(tab==='整篇生成'?'full':tab==='热门标题'?'hot':'base'))??'base'
const label=(f:string)=>tab.value==='整篇生成'&&f==='image-batch-plan'?'整篇配图规划':tab.value==='整篇生成'&&f==='image-batch'?'整篇逐张出图':f==='copywriting'?(tab.value==='热门标题'?'按标题写文案':tab.value==='整篇生成'?'整篇文案':'基础文案'):f==='topics'?'历史话题推荐':props.templates.find(t=>t.feature===f)?.name
watch(()=>[props.feature,props.area,props.templates],()=>{
 if(all.value[tab.value]?.includes(props.feature)&&areaFor(tab.value,props.feature)===props.area)return
 tab.value=Object.keys(all.value).find(k=>all.value[k].includes(props.feature)&&areaFor(k,props.feature)===props.area)??'其他模板'
},{immediate:true})
function open(k:string){
 tab.value=k
 const f=all.value[k].find(label)
 if(f)emit('select',f,areaFor(k,f))
}
</script>
<template>
<nav aria-label="按功能选择提示词" class="modules">
 <div class="tabs"><button v-for="k in Object.keys(all)" :key="k" :disabled="locked" :aria-pressed="k===tab" @click="open(k)">{{k}}</button></div>
 <div class="steps"><template v-for="f in all[tab]" :key="f"><button v-if="label(f)" :disabled="locked" :aria-pressed="feature===f&&areaFor(tab,f)===area" @click="emit('select',f,areaFor(tab,f))">{{label(f)}}</button></template></div>
</nav>
</template>
<style scoped>
.modules{margin:0 0 16px;background:var(--lg-surface);border:1px solid var(--lg-line);border-radius:16px;padding:0 20px}
.modules div{display:flex;flex-wrap:wrap;gap:6px 12px}
.modules button{border:none;background:none;color:var(--lg-secondary);font-size:13px;padding:9px;cursor:pointer}
.tabs{border-bottom:1px solid var(--lg-line)}
.tabs button{font-size:14px;font-weight:600;padding:15px 5px;border-bottom:3px solid transparent}
.steps{padding:14px 0}
.steps button{background:var(--lg-field);border-radius:8px}
.tabs button[aria-pressed=true]{color:var(--lg-accent);border-color:currentColor}
.steps button[aria-pressed=true]{color:var(--lg-inverse);background:var(--lg-action)}
.modules button:hover:not(:disabled):not([aria-pressed=true]){background:var(--lg-tint);color:var(--lg-accent)}
.modules button:disabled{cursor:default}
</style>

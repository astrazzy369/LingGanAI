<script setup lang="ts">
import {computed,ref,watch} from 'vue'
import {actionNames,categories,isScene,initialChoice,modes,strengths,type Strategy,type Mode,availableHands} from '../../../shared/product-creation'
const props=defineProps<{modelValue:string;initialSubject?:string}>()
const emit=defineEmits<{'update:modelValue':[body:string];sample:[value:string]}>()
const rules=ref<Strategy>(JSON.parse(props.modelValue))
const [start,child='']=(props.initialSubject||'饰品 / 项链').split(' / ')
const category=ref(start),item=ref(child),mode=ref<Mode>('each'),action=ref(rules.value.catalog[start].actions.includes('手部动作')?'手部动作':'自然重拍'),strength=ref('轻微'),hand=ref('自动分配')
const config=computed(()=>rules.value.catalog[category.value])
watch(()=>props.modelValue,value=>{if(JSON.stringify(rules.value)!==value)rules.value=JSON.parse(value)})
watch(rules,v=>emit('update:modelValue',JSON.stringify(v)),{deep:true})
watch(category,()=>{item.value=categories[category.value][0]??'';action.value=config.value.actions[0];mode.value='each'})
watch(()=>config.value.actions,list=>{if(!list.includes(action.value))action.value=list[0]})
watch([category,item,action],()=>{hand.value='自动分配'})
const example=ref(false)
const sample=computed(()=>({...initialChoice(),category:category.value,item:item.value,mode:mode.value,standardId:mode.value==='standard'?'b':'',action:action.value,hand:hand.value,strength:strength.value}))
watch([sample,example],([v,custom])=>{
 const id=v.mode==='own'?'demo':v.mode==='standard'?'b':'a'
 const detail={assetId:'demo-crop',rect:{x:.2,y:.2,w:.6,h:.6}}
 const edit={action:'自然重拍',hand:'自动分配',strength:'轻微',controls:{背景:'锁定'}}
 const shots=[{id:'c',edit},...(isScene(v)?[]:[{id,detail}])]
 emit('sample',JSON.stringify(custom?{...v,shotSettings:{controls:{},shots}}:v))
},{immediate:true})
function setDetail(value:string){
 if(value)rules.value.protection[item.value]=value
 else delete rules.value.protection[item.value]
}
function first(a:string){config.value.actions=[a,...config.value.actions.filter(k=>k!==a)]}
</script>
<template>
<section class="strategy-editor">
 <header><h2>商品创作策略</h2><p>统一维护图片、整篇、文案与 Live 图类目。外观保护仅用于视觉任务。发布后新批次生效，运行中的批次继续使用提交时的版本。</p></header>
 <label>全局画面要求<textarea v-model="rules.common" rows="3" maxlength="500"/></label>
 <div class="strategy-row">
  <label>一级类目<select v-model="category"><option v-for="name in Object.keys(categories)" :key="name">{{name}}</option></select></label>
  <label>二级类目<select v-model="item"><option value="">全类通用</option><option v-for="name in categories[category]" :key="name">{{name}}</option></select></label>
  <label>显示顺序<input v-model.number="config.order" type="number" min="0" max="999"></label>
 </div>
 <label class="strategy-check"><input v-model="config.enabled" type="checkbox" :disabled="category==='通用商品'">启用此类目</label>
 <label>推荐关键词（用逗号分隔）<input v-model="config.keywords" maxlength="120"></label>
 <label>{{category}} · 外观保护{{category==='通用商品'?'（必填）':'（留空沿用通用商品）'}}<textarea v-model="rules.protection[category]" :placeholder="category==='通用商品'?'请填写通用保护要求':rules.protection['通用商品']" rows="2" maxlength="240"/></label>
 <label v-if="item">{{item}} · 额外保护（选填）<textarea :value="rules.protection[item]??''" rows="2" maxlength="240" @input="setDetail(($event.target as HTMLTextAreaElement).value)"/></label>
 <details><summary>调整可选动作 · 已开启 {{config.actions.length}} 项</summary>
  <div class="strategy-checks"><label v-for="a in actionNames" :key="a" class="strategy-check"><input v-model="config.actions" type="checkbox" :value="a" :disabled="a==='自然重拍'">{{a}}</label></div>
 </details>
 <div class="strategy-row">
  <label>默认动作<select :value="config.actions[0]" @change="first(($event.target as HTMLSelectElement).value)"><option v-for="a in config.actions" :key="a">{{a}}</option></select></label>
  <label>编辑与预览动作<select v-model="action"><option v-for="a in config.actions" :key="a">{{a}}</option></select></label>
  <label v-if="action==='手部动作'">模拟手势<select v-model="hand"><option v-for="a in availableHands(sample)" :key="a">{{a}}</option></select></label>
 </div>
 <label>{{action}} · 适用条件与执行要求（所有使用该动作的类目共用）<textarea v-model="rules.actions[action]" maxlength="240" rows="2"/></label>
 <div class="strategy-row">
  <label>商品处理<select v-model="mode" :disabled="isScene(sample)"><option v-for="(name,key) in modes" :key="key" :value="key">{{name}}</option></select></label>
  <label>变化幅度<select v-model="strength"><option v-for="s in strengths" :key="s">{{s}}</option></select></label>
 </div>
 <label v-if="!isScene(sample)">所选商品处理方式的补充规则（全局）<textarea v-model="rules.modes[mode]" maxlength="240" rows="2"/></label>
 <label>所选幅度规则（全局）<input v-model="rules.strengths[strength]" maxlength="240"></label>
 <label><input v-model="example" type="checkbox">模拟商品特写和第 3 张独立设置（自然重拍、锁定背景）</label>
 <p>预览使用 3 张模拟图片，统一款式时以第 2 张为标准。展示文案、规划、逐图策略及 Live 商品保护，不会调用模型。</p>
</section>
</template>
<style scoped>
.strategy-editor{display:grid;gap:12px;border:1px solid var(--lg-line);background:var(--lg-surface);border-radius:12px;padding:16px;min-width:0}
.strategy-editor h2{font-size:17px;margin:0}.strategy-editor p{font-size:12px;color:var(--lg-secondary);margin:6px 0}
.strategy-row{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(190px,100%),1fr));gap:12px}
.strategy-editor label{min-width:0;margin:0;display:grid;gap:5px;font-size:13px}
.strategy-editor .strategy-check{display:flex;align-items:center}.strategy-check input{width:16px;height:16px;accent-color:var(--lg-accent)}
.strategy-checks{display:flex;gap:10px;flex-wrap:wrap;padding:12px 0}.strategy-editor summary{cursor:pointer;color:var(--lg-accent)}
</style>

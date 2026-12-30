<script setup lang="ts">
import DisplayPreview from './DisplayPreview.vue'
import {confirmAction} from '../services/decision'
import {previewUrl} from "../services/preview"
import {computed,onMounted,onBeforeUnmount,ref,watch} from 'vue'
import {api} from '../services/auth'
import {imageUrl} from '../services/business'
import {useAuthStore} from '../stores/auth'
import ShotControls from './ShotControls.vue'
import ShotSettingsDialog from './ShotSettingsDialog.vue'
import ProductPresets from './ProductPresets.vue'
import {setReshootControls,reshootList,reshootSummary,reshootIssue,reshootRule,type ReshootPolicy} from '../../shared/natural-reshoot'
import {detailFor,shotsError,shotEdit,motionLabel,type ShotSettings,type Preset} from '../../shared/shot-settings'
import NoteProductPicker from './NoteProductPicker.vue'
import type {LinkedProductSelection} from '../services/note-creation-state'
import {categories,modes,choiceError,categoryLabel,availableHands,distributedHand,strengths,isScene,sceneActions,type ProductChoice,type Catalog,type Mode} from '../../shared/product-creation'
const props=defineProps<{choice:ProductChoice;ids:string[];data:Record<string,any>;context:string;disabled:boolean;imageOnly:boolean;inspiration?:boolean}>()
const emit=defineEmits<{upgrade:[];change:[ProductChoice,ShotSettings?];select:[LinkedProductSelection|undefined];busy:[boolean];error:[unknown]}>()
const controller=new AbortController(),catalog=ref<Catalog>(),failed=ref(false)
const recentKey='product-categories:'+useAuthStore().user!.id
const expanded=ref(props.choice.category)
const recent=ref<string[]>([]),query=ref(''),open=ref(false)
try{const saved=JSON.parse(localStorage.getItem(recentKey)??'[]');if(Array.isArray(saved))recent.value=saved.filter(k=>typeof k==='string').slice(0,3)}catch{}
const policy=ref<ReshootPolicy>()
async function load(){
 failed.value=false
 try{const result=await api<{catalog:Catalog;reshoot:ReshootPolicy}>('/prompts/product-catalog',{signal:controller.signal});catalog.value=result.catalog;policy.value=result.reshoot}
 catch{if(!controller.signal.aborted)failed.value=true}
}
onMounted(load)
onBeforeUnmount(()=>controller.abort())
const pictureModes={each:modes.each,own:modes.own}
const scene=computed(()=>props.data.imageMode==='scene-renew')
const actions=computed(()=>(catalog.value?.[props.choice.category]?.actions??[]).filter(a=>!scene.value||sceneActions.includes(a)))
const options=computed(()=>{
 const list=catalog.value
 if(!list)return []
 return Object.keys(categories).filter(k=>list[k]?.enabled).sort((a,b)=>list[a].order-list[b].order)
 .flatMap(category=>['',...categories[category]].map(item=>({category,item,label:item?category+' / '+item:category})))
})
const filtered=computed(()=>options.value.filter(o=>(o.category!=='通用商品'||o.item)&&(o.label+' '+catalog.value?.[o.category].keywords).toLowerCase().includes(query.value.trim().toLowerCase())))
// Only an explicitly adopted, already successful subject observation can suggest a category.
const observation=ref<{id:string;assetId:string;subject:string}>()
watch(()=>props.choice.category==='通用商品'&&!props.choice.item&&!props.data.referencePlan?.length
 ?props.data.referenceAnalysisId as string|undefined:undefined,async(id,_,cleanup)=>{
 observation.value=undefined
 if(!id)return
 const request=new AbortController()
 cleanup(()=>request.abort())
 try{
  const row=await api<{status:string;analysis:{assetId:string};result?:{subject?:string}}>('/image-analyses/'+encodeURIComponent(id),{signal:request.signal})
  if(!request.signal.aborted&&row.status==='succeeded'&&typeof row.result?.subject==='string')
   observation.value={id,assetId:row.analysis.assetId,subject:row.result.subject}
 }catch{ /* A suggestion must never block generation or trigger a new analysis. */ }
},{immediate:true})
const suggestion=computed(()=>{
 const a=observation.value
 const subject=a&&a.id===props.data.referenceAnalysisId&&props.ids.includes(a.assetId)?a.subject:''
 const text=[props.data.imageCategory,props.data.productFacts,subject,props.context].join(' ')
 return options.value.filter(o=>o.item&&text.includes(o.item)).sort((a,b)=>b.item.length-a.item.length)[0]??options.value.find(o=>o.category!=='通用商品'&&!o.item&&catalog.value?.[o.category].keywords.split(/[,，、 ]/).some(k=>k&&text.includes(k)))
})
const own=computed<string>(()=>props.data.imageOptions?.productAssetId??'')
const settings=computed<ShotSettings>(()=>props.data.imageOptions?.shotSettings??{controls:{},shots:[]})
const modal=ref(false),fine=ref(false)
const eligible=computed(()=>props.inspiration&&!isScene(props.choice))
const upgraded=computed(()=>eligible.value&&props.data.imageOptions?.reshoot==='v1')
const plans=computed(()=>upgraded.value?reshootList({...props.data,noteReferenceIds:props.ids},props.choice,policy.value):[])
const preview=computed(()=>plans.value.length?plans.value:[reshootRule({...props.choice,controls:settings.value.controls},0,props.choice.category,policy.value)])
const showReshoot=computed(()=>eligible.value&&preview.value.some(Boolean))
const limitedShots=computed(()=>preview.value.flatMap((s,i)=>
 s&&s.targets.length>0&&s.targets.length<s.goal?[(preview.value.length>1?'第'+(i+1)+'张 · ':'')+reshootSummary(s)]:[]))
const error=computed(()=>choiceError(props.choice,props.ids,own.value,scene.value,catalog.value)||shotsError(settings.value,props.choice,props.ids,own.value,scene.value,catalog.value)||reshootIssue(plans.value))
const extras=computed(()=>props.ids.filter(id=>detailFor(settings.value,props.choice,id,own.value)).length)
const protectedCount=computed(()=>props.ids.filter(id=>detailFor(settings.value,props.choice,id,own.value)?.segmented).length)
const tailored=computed(()=>props.ids.filter(id=>settings.value.shots.some(s=>s.id===id&&s.edit)).length)
function saveShots(value:ShotSettings){emit('change',props.choice,value);modal.value=false}
async function replaceDefaults(choice:ProductChoice,controls=settings.value.controls){
 const count=settings.value.shots.filter(s=>s.edit).length
 if(count&&!await confirmAction('更新整组设置？','更新整组设置会重置 '+count+' 张的独立动作和锁定项。','更新整组','warning'))return
 const shots=settings.value.shots.filter(s=>s.detail&&(choice.mode==='own'||s.id!==own.value)).map(({id,detail})=>({id,detail}))
 emit('change',choice,{controls,shots})
}
function applyPreset(p:Preset){
 const {controls,...edit}=p.edit
 replaceDefaults({...props.choice,category:p.category,item:p.item,...edit,...(isScene(p)?{mode:'each' as const,standardId:''}:{})},controls)
}
function change(patch:Partial<ProductChoice>){emit('change',{...props.choice,...patch})}
function choose(category:string,item:string){
 const label=item?category+' / '+item:category
 recent.value=[label,...recent.value.filter(x=>x!==label)].slice(0,3)
 try{localStorage.setItem(recentKey,JSON.stringify(recent.value))}catch{}
 const action=catalog.value?.[category].actions.find(a=>!scene.value||sceneActions.includes(a))??'自然重拍'
 replaceDefaults({...props.choice,category,item,action,hand:'自动分配',...(isScene({category,item})?{mode:'each',standardId:''}:{})})
 query.value='';open.value=false
}
function setMode(mode:Mode){if(props.choice.mode!==mode)change({mode,standardId:''})}
const summary=computed(()=>{
 const c=props.choice
 const who=isScene(c)?'保留各张主体':c.mode==='standard'?'统一用第 '+(props.ids.indexOf(c.standardId)+1)+' 张的商品':c.mode==='own'?'使用我的商品':'逐张保留'+(c.item||'原商品')
 return tailored.value?[who,'按逐张设置生成'].join(' · '):[who,c.action,c.strength].join(' · ')
})
</script>

<template>
<fieldset class="product-controls" :disabled="disabled" aria-label="商品与画面设置">
 <div class="pc-row"><strong>商品类目 <em>必选</em></strong><button type="button" class="pc-current" :title="choice.category==='通用商品'&&!choice.item?'请选择商品类目':categoryLabel(choice)" :class="{missing:choice.category==='通用商品'&&!choice.item}" :aria-expanded="open" @click="open=!open;query='';expanded=choice.category">{{choice.category==='通用商品'&&!choice.item?'请选择商品类目':categoryLabel(choice)}} <span>{{open?'⌃':'⌄'}}</span></button></div>
 <p v-if="failed" class="pc-alert">类目加载失败 <button type="button" @click="load">重新加载</button></p>
 <div v-if="open" class="pc-list">
  <input v-model="query" placeholder="搜索类目或商品，如项链" aria-label="搜索商品类目" @keydown.esc="open=false">
  <div class="pc-scroll">
   <template v-if="recent.length&&!query">
    <small>最近使用</small>
    <button v-for="r in options.filter(o=>(o.category!=='通用商品'||o.item)&&recent.includes(o.label))" :key="'recent'+r.label" type="button" @click="choose(r.category,r.item)">{{r.label}}</button>
   </template>
   <template v-if="!query.trim()">
    <small>一级类目</small>
    <div class="pc-group">
     <button v-for="o in options.filter(x=>!x.item)" :key="o.category" type="button" :aria-pressed="expanded===o.category" @click="expanded=o.category">{{o.category}}</button>
    </div>
    <template v-if="catalog?.[expanded]?.enabled">
     <small>二级类目 · {{expanded}}</small>
     <div class="pc-group"><button v-for="o in options.filter(x=>x.category===expanded&&(expanded!=='通用商品'||x.item))" :key="o.label" type="button" :aria-pressed="choice.category===expanded&&choice.item===o.item" @click="choose(expanded,o.item)">{{o.item||'全部'+expanded}}</button></div>
    </template>
   </template>
   <div v-else class="pc-group"><button v-for="o in filtered" :key="o.label" type="button" @click="choose(o.category,o.item)">{{o.label}}</button></div>
   <small v-if="!filtered.length">未找到匹配项，可在「通用商品」下选择细分类目</small>
  </div>
 </div>
 <button v-if="suggestion&&choice.category==='通用商品'&&!choice.item&&!open" type="button" class="pc-suggest" @click="choose(suggestion.category,suggestion.item)">建议选择 · {{suggestion.label}} ＋</button>
 <template v-if="!isScene(choice)">
  <strong>商品怎么处理</strong>
  <div class="pc-modes" :class="{paired:imageOnly}">
   <button v-for="(label,key) in (imageOnly?pictureModes:modes)" :key="key" type="button" :aria-pressed="key===choice.mode" :disabled="scene&&key!=='each'" @click="setMode(key)">{{label}}</button>
  </div>
  <div v-if="!imageOnly&&choice.mode==='standard'" class="pc-standards">
   <button v-for="(id,i) in ids" :key="id" type="button" :aria-pressed="choice.standardId===id" :aria-label="'设第'+(i+1)+'张为标准商品图'" @click="change({standardId:id})"><DisplayPreview decoding="async" loading="lazy" :src="previewUrl(imageUrl(id))" alt=""/><span>{{i+1}}</span></button>
  </div>
  <NoteProductPicker v-if="choice.mode==='own'" :product-id="data.productId" :sku="data.productSku" :asset-id="data.imageOptions?.productAssetId" :disabled="disabled" @select="emit('select',$event)" @busy="emit('busy',$event)" @error="emit('error',$event)"/>
 </template>
 <p v-if="error" class="pc-alert" role="status">{{error}}</p>
 <strong>想改哪里</strong>
 <div class="pc-grid"><button v-for="a in actions" :key="a" type="button" :aria-pressed="choice.action===a" @click="change({action:a,hand:'自动分配'})">{{a}}</button></div>
 <template v-if="choice.action==='手部动作'">
  <label class="pc-row">手部动作<select :value="choice.hand" aria-label="手部动作" @change="change({hand:($event.target as HTMLSelectElement).value})"><option v-for="h in availableHands(choice)" :key="h">{{h}}</option></select></label>
  <small v-if="choice.hand==='自动分配'&&ids.length&&!tailored">{{ids.map((_,i)=>(i+1)+' '+distributedHand(choice,i)).join(' · ')}}。不适用时保留原动作。</small>
 </template>
 <div class="pc-row"><strong>变化幅度</strong><div class="pc-strength" :class="{recommended:upgraded&&choice.action==='自然重拍'}"><button v-for="s in strengths" :key="s" type="button" :aria-pressed="choice.strength===s" @click="change({strength:s})">{{s}}{{s==='适中'&&upgraded&&choice.action==='自然重拍'?' · 推荐':''}}</button></div></div>
 <div v-if="showReshoot" class="retake">
  <template v-if="upgraded">
   <strong>本次自然重拍</strong>
   <p>保留款式、结构和原色。适中档优先换场景，同时改变主体摆放或人物动作。</p>
   <p v-for="line in limitedShots" :key="line">{{line}}</p>
  </template>
  <template v-else>旧版仅微调。建议切换新版后选择「适中」，同时换场景和主体展示。<button type="button" @click="emit('upgrade')">改用新版自然重拍</button></template>
 </div>
 <div class="pc-row pc-tools">
  <button type="button" :aria-expanded="fine" @click="fine=!fine">{{fine?'收起':'精细设置'}} · {{Object.keys(settings.controls).length}}</button>
  <button type="button" :disabled="!ids.length||!actions.length||!!choiceError(choice,ids,own,scene,catalog)" @click="modal=true">逐张设置 ({{ids.length}})</button>
 </div>
 <ShotControls v-if="fine" :scene="scene" :value="settings.controls" @change="saveShots(upgraded?setReshootControls(settings,$event):{...settings,controls:$event})"/>
 <ShotSettingsDialog v-if="modal&&!disabled" :choice="choice" :ids="ids" :own="own" :actions="actions" :settings="settings" :scene="scene" @apply="saveShots" @close="modal=false"/>
 <ProductPresets v-if="!imageOnly" :choice="choice" :controls="settings.controls" @apply="applyPreset"/>
 <small v-if="protectedCount">已启用商品区域保护 · {{protectedCount}} 张</small>
 <small v-if="extras">共增加 {{extras}} 次商品特写输入，可能增加输入费用。超出模型限制时请切换模型或移除特写。</small>
 <small v-if="tailored">{{tailored}} 张独立设置 · {{ids.map((id,i)=>(i+1)+' '+motionLabel(choice,shotEdit(choice,settings,id),i)).join(' · ')}}</small>
 <p v-if="!error" class="pc-summary" aria-live="polite">{{summary}}</p>
</fieldset>
</template>
<style scoped>
.product-controls{--accent:var(--lg-accent);display:flex;flex-direction:column;gap:8px;min-width:0;margin:12px 0;padding:12px 0;border:0;border-top:1px solid var(--lg-line);font-size:12px;color:var(--lg-text);break-inside:avoid}
.retake{padding:10px 12px;background:var(--lg-raised);border-radius:8px;line-height:1.55;overflow-wrap:anywhere}
.retake p{margin:4px 0;color:var(--lg-secondary)}
.product-controls .pc-current{padding:6px 10px}
.pc-tools button{flex:1;font:inherit;cursor:pointer;border:1px solid var(--lg-line);background:var(--lg-field);color:var(--lg-text);border-radius:6px;padding:8px 3px}
.pc-tools button:last-child,.pc-tools button[aria-expanded=true]{color:var(--accent);background:var(--lg-field);border-color:var(--lg-edge)}
.pc-row{display:flex;align-items:center;justify-content:space-between;gap:10px;margin:0}
.product-controls strong{font-weight:550;font-size:12px;flex:none}
.product-controls>strong{margin-top:5px}
.pc-row select,.pc-row .pc-current{min-width:0;max-width:72%;width:auto;font-size:12px;padding:6px 9px;overflow-wrap:anywhere}
.product-controls .pc-scroll{max-height:355px}
.pc-current span{margin-left:6px}
.product-controls :is(.pc-modes,.pc-grid,.pc-strength,.pc-list,.pc-standards,.pc-alert) button,.pc-row .pc-current,.product-controls .pc-suggest{border:1px solid var(--lg-line);background:var(--lg-field);color:var(--lg-text);font:inherit;border-radius:6px;min-width:0;padding:6px 3px;cursor:pointer}
.product-controls button:disabled{opacity:.5;cursor:not-allowed}
.product-controls button:enabled:hover{border-color:var(--accent)}
.product-controls :is(.pc-modes,.pc-grid,.pc-strength,.pc-list) button[aria-pressed=true]{color:var(--lg-inverse);background:var(--lg-accent);border-color:var(--lg-accent);color:var(--lg-inverse)}
.pc-grid,.pc-modes,.pc-strength,.pc-standards{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:5px}
.pc-modes{grid-template-columns:repeat(2,minmax(0,1fr))}
.pc-modes.paired{grid-template-columns:minmax(max-content,1fr) minmax(max-content,1fr)}
.pc-modes:not(.paired) button:first-child{grid-column:1/-1}
.pc-strength{flex:1}
.pc-strength.recommended{grid-template-columns:1fr minmax(max-content,1.55fr) 1fr}
.pc-strength.recommended button{white-space:nowrap}
.pc-strength.recommended button:nth-child(2){padding-inline:7px}
.pc-list{border:1px solid var(--lg-line);border-radius:9px;padding:8px}
.pc-scroll{max-height:200px;overflow:auto;scrollbar-width:thin}
.pc-group{padding:5px 0;border-bottom:1px solid var(--lg-line)}
.product-controls .pc-list button{margin:2px;border-color:transparent;padding:4px}
.product-controls .pc-list .parent{font-weight:600;color:var(--lg-text)}
.product-controls .pc-suggest,.pc-summary,.pc-alert{color:var(--accent);background:var(--lg-raised);border:none;border-radius:6px;padding:7px;margin:0;font-size:11px;line-height:1.6;overflow-wrap:anywhere}
.product-controls small{color:var(--lg-muted);line-height:1.6}
.pc-standards{grid-template-columns:repeat(5,minmax(0,1fr))}
.product-controls .pc-standards button{position:relative;padding:1px;overflow:hidden}
.pc-standards img{width:100%;aspect-ratio:1;object-fit:cover;display:block;border-radius:4px}
.pc-standards span{position:absolute;right:2px;top:2px;color:white;background:#222a;border-radius:50%;width:16px;line-height:16px}
.product-controls .pc-standards button[aria-pressed=true]{border-color:var(--accent);box-shadow:0 0 0 1px var(--accent)}
.pc-standards [aria-pressed=true] span{background:var(--lg-accent);color:var(--lg-inverse)}
.product-controls .note-product-picker{margin:0}
@media(min-width:1181px){
 .product-controls{gap:6px;margin:0 0 9px;padding:8px 0 0}
 .product-controls>strong{margin-top:3px}
 .product-controls :is(.pc-grid,.pc-strength,.pc-modes) button{padding-block:5px}
 .pc-modes{grid-template-columns:1fr 1fr}
 .pc-grid{grid-template-columns:repeat(auto-fit,minmax(60px,1fr))}
 .product-controls .pc-summary{padding:5px 8px}
}
.product-controls .pc-row .pc-current{flex:1;max-width:65%;height:32px;padding:0 8px;font-size:12px;font-weight:600;white-space:nowrap;text-overflow:ellipsis;overflow:hidden;color:var(--lg-accent);border-color:var(--lg-accent);background:color-mix(in srgb,var(--lg-accent) 10%,transparent)}
.product-controls .pc-row .pc-current.missing{background:var(--lg-accent);color:var(--lg-inverse)}
.pc-row strong em{font-size:11px;color:#ffad84;font-style:normal}
</style>

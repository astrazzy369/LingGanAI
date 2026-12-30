<script setup lang="ts">
import {localMotion,motionWarning} from '../../shared/live-motion'
import LiveRequirements from './LiveRequirements.vue'
import LiveCamera from './LiveCamera.vue'
import {ordered,qualityLabel,ratiosForLive,durationsForLive} from './live-options'
import PointPrice from './PointPrice.vue'
import {isPortrait34} from '../../shared/live-framing'
import ProductPresets from './ProductPresets.vue'
import LiveProfileHint from './LiveProfileHint.vue'
import {computed,onMounted,ref,watch} from 'vue'
import VideoJobRunner from './VideoJobRunner.vue'
import {liveBatchLimit,defaultLiveSettings,liveDimensions,durationLabel,liveModelSpec,validLiveSize,motionTypes,motionAmplitudes,androidProfiles,androidProfileLabel} from '../../shared/live-settings'
import {imageUrl} from '../services/business'
import type {VideoJob} from '../services/videos'
const props=defineProps<{ids:string[];initial:string[];existing:string[];single?:boolean}>()
const emit=defineEmits<{close:[];submitted:[job:VideoJob]}>()
const modal=ref<HTMLDialogElement>(),runner=ref<InstanceType<typeof VideoJobRunner>>()
const selected=ref([...props.initial]),busy=ref(false),settings=ref(defaultLiveSettings())
const ratios=ref<Record<string,number>>({})
const count=computed(()=>selected.value.length)
const output=computed(()=>selected.value.map(id=>liveDimensions(settings.value,ratios.value[id]||1)))
// The footer reads the runner's computed price. Keep its inputs stable when only the price rerenders.
const requestSettings=computed(()=>({...settings.value,quantity:count.value}))
const requestedSizes=computed(()=>output.value.map(o=>o.size))
const selectedRatios=computed(()=>selected.value.map(id=>ratios.value[id]))
const invalid=computed(()=>!count.value||selected.value.some(id=>!(ratios.value[id]>0))||output.value.some(d=>!validLiveSize(d,settings.value.quality))||settings.value.ratio==='custom'&&![settings.value.customWidth,settings.value.customHeight].every(v=>Number.isInteger(v)&&v>=1&&v<=100))
const labels={subtle:'轻微动态',camera:'镜头运动',product:'商品展示',gentle:'轻柔',moderate:'适中',apple:'iPhone',both:'兼容'}
const qualities=computed(()=>runner.value?.spec.qualities??liveModelSpec().qualities)
watch(()=>runner.value?.durations,values=>{
 if(values?.length&&!values.includes(settings.value.seconds as typeof values[number]))settings.value.seconds=values[0]
})
watch(qualities,values=>{
 if(!values.length||!runner.value?.activeModel||values.includes(settings.value.quality))return
 settings.value.quality=values[0]
})
function loaded(e:Event,id:string){const img=e.target as HTMLImageElement;ratios.value[id]=img.naturalWidth/img.naturalHeight}
function toggle(id:string){
 if(selected.value.includes(id))selected.value=selected.value.filter(x=>x!==id)
 else if(count.value<liveBatchLimit)selected.value.push(id)
}
onMounted(()=>modal.value?.showModal())
</script>
<template>
<Teleport to="body">
 <dialog ref="modal" aria-label="制作实况图" @cancel.prevent="!busy&&emit('close')">
  <header><strong>{{single?'生成 Live 图':'批量生成 Live 图'}}</strong><button :disabled="busy" aria-label="关闭" @click="emit('close')">×</button></header>
  <div class="body">
   <p v-if="runner&&!runner.activeModel" role="status">请在 <RouterLink to="/app/settings/models">API 与模型</RouterLink> 添加并启用支持参考图的视频模型。</p>
   <div class="hint"><b>选择要制作实况的图片</b><span>已选 {{count}} / {{liveBatchLimit}} 张</span></div>
   <p>仅影响本次生成，保留原来的发布顺序和静态图。</p>
   <fieldset :disabled="busy">
    <div class="tiles">
     <button v-for="(id,i) in ids" :key="id" type="button" :aria-label="'制作实况 '+(i+1)" :aria-pressed="selected.includes(id)" :disabled="!selected.includes(id)&&count>=liveBatchLimit" @click="toggle(id)">
      <img :src="imageUrl(id)" alt="" @load="loaded($event,id)" @error="ratios[id]=-1">
      <span>{{selected.includes(id)?selected.indexOf(id)+1:''}}</span><small v-if="existing.includes(id)">已有 LIVE</small>
     </button>
    </div>
    <p v-if="selected.some(id=>existing.includes(id))" class="warning">已选图片中包含实况版本，重新生成将再次消耗额度。</p>
    <div class="row"><b>画面比例</b><div class="options"><button v-for="r in ratiosForLive" :key="r" :aria-pressed="settings.ratio===r" @click="settings.ratio=r">{{r==='original'?'原图':r}}</button></div></div>
    <small v-if="runner?.miniMax&&output.some(isPortrait34)">{{runner?.wuxi?'武戏直接提交 3:4，原片比例有偏差时居中裁切。':'3:4 满屏输出，原图比例不同时会居中裁切。'}}</small>
    
    <div class="row"><b>视频时长</b><div class="options"><button v-for="n in runner?.durations.length?runner.durations:durationsForLive" :key="n" :aria-pressed="settings.seconds===n" @click="settings.seconds=n">{{durationLabel(n)}}</button></div></div>
    <small v-if="runner?.durationHint">{{runner.durationHint}}</small>
    <div class="row"><b>清晰度</b><div class="options"><button v-for="q in ordered(qualities)" :key="q" :aria-pressed="settings.quality===q" @click="settings.quality=q">{{qualityLabel(q)}}</button></div></div>
    <ProductPresets v-model="settings.productSubject" live :disabled="busy"/>
<div class="row"><b>生成方式</b><div class="options"><button type="button" :aria-pressed="settings.generationMode!=='advanced'" @click="settings.generationMode='standard'">标准生成</button><button type="button" :aria-pressed="settings.generationMode==='advanced'" @click="settings.generationMode='advanced'">高级生成</button></div></div>
    <div class="row"><b>动态类型</b><div class="options"><button v-for="t in motionTypes" :key="t" :aria-pressed="settings.motionType===t" @click="settings.motionType=t">{{labels[t]}}</button></div></div>
    <div class="row"><b>动态幅度</b><div class="options"><button v-for="a in motionAmplitudes" :key="a" :aria-pressed="settings.motionAmplitude===a" @click="settings.motionAmplitude=a">{{labels[a]}}</button></div></div>
    <div class="row"><b>交付平台</b><div class="options"><button :aria-pressed="settings.targets==='apple'" @click="settings.targets='apple'">iPhone</button><button :aria-pressed="settings.targets==='both'" @click="settings.targets='both'">兼容</button>
     <select v-if="settings.targets==='both'" aria-label="Android 品牌" v-model="settings.androidProfile"><option v-for="p in androidProfiles" :key="p" :value="p">{{androidProfileLabel[p]}}</option></select>
    </div></div>
    <p v-if="settings.targets==='both'">混合扫码使用 iPhone 快捷指令。Android 动态照片可在 Live 图创作的对应记录中封装。</p>

       <LiveRequirements v-model="settings.requirements"/>
    <small v-if="runner?.miniMax && settings.generationMode!=='advanced' && localMotion(settings.requirements)===null" role="alert">{{motionWarning}}</small>
   </fieldset>
   <p v-if="invalid&&count" class="warning">请检查图片加载状态、比例和输出尺寸。</p>
   <LiveCamera v-model="settings.cameraModel" :disabled="busy"/>
      <VideoJobRunner ref="runner" inline simple :source-asset-id="selected[0]" :source-asset-ids="selected" :requested-sizes="requestedSizes" :settings="requestSettings" :locked="invalid" @busy="busy=$event" @result="emit('submitted',$event)"/>
  </div>
  <footer>
   <LiveProfileHint v-if="count&&!invalid&&runner?.offerVerification" :settings="settings" :ratios="selectedRatios" :supports-size="runner.supportsSize" :qualities="qualities" :disabled="busy" @apply="Object.assign(settings,$event)"/>
   <button :disabled="busy" @click="emit('close')">取消</button>
   <button v-if="runner?.canVerify" class="start" @click="runner.create(false,true)">生成 1 条并验证组合<PointPrice :price="runner.unitLabel"/></button>
   <button v-else class="start" :disabled="!runner||runner.blocked" @click="runner?.create()">开始生成 {{count}} 张 Live 图<PointPrice :price="runner?.pointLabel"/></button>
  </footer>
 </dialog>
</Teleport>
</template>
<style scoped>
dialog{width:min(680px,94vw);max-height:90dvh;overflow:hidden;padding:0;margin:auto;border:none;border-radius:18px;background:var(--lg-surface);color:var(--lg-text);font-size:13px}
dialog[open]{display:flex;flex-direction:column}
dialog::backdrop{background:#15192868}
header,footer,.options,.hint{display:flex;align-items:center;gap:8px}
header,.hint{justify-content:space-between}
header,footer{padding:15px 22px;border-bottom:1px solid var(--lg-line)}
header strong{font-size:17px}
header button{border:none;font-size:22px}
.body{overflow:auto;padding:18px 22px}
p{font-size:12px;color:var(--lg-muted);margin:5px 0 10px}
footer{flex-shrink:0;border-top:1px solid var(--lg-line);flex-wrap:wrap}
footer>button:first-of-type{margin-left:auto}
fieldset{padding:0;border:0;min-width:0;margin:0}
button,input,select,textarea{font:inherit;background:var(--lg-field);border:1px solid var(--lg-line);border-radius:7px;padding:7px 10px;color:inherit}
textarea{box-sizing:border-box;width:100%;margin:14px 0 6px}
button{cursor:pointer}
button:disabled{opacity:.52;cursor:default}
.row button[aria-pressed=true]{background:var(--lg-accent);color:var(--lg-inverse);border-color:var(--lg-accent)}
button.start{background:var(--lg-action);color:var(--lg-inverse);border-color:var(--lg-action)}
.start{font-weight:600;padding:10px 16px}
.body{--field-start:82px;--row-space:16px;--control:36px}
.row,.body :deep(.preset-box label),.body :deep(.live-camera),.body :deep(.creation-picker label){
 display:grid;grid-template-columns:calc(var(--field-start) - 8px) minmax(0,1fr);gap:8px;align-items:center;margin:0;font-size:13px;font-weight:500
}
.body fieldset>.row,.body :deep(.preset-box),.body :deep(.motion-input),.body :deep(.live-camera),.body :deep(.creation-picker){margin:var(--row-space) 0 0}
.body :deep(.preset-box){gap:0}
.body :deep(.preset-box label+label){margin-top:var(--row-space)}
.body :deep(:is(.preset-box,.live-camera,.creation-picker) select),.options select{
 width:100%;min-width:0;box-sizing:border-box;height:var(--control);font-size:13px;padding:0 9px;border-radius:7px
}
.options{flex-wrap:wrap;gap:6px;min-width:0}
.options button{min-height:var(--control);white-space:nowrap;padding:6px 9px}
.options select{flex:1 1 140px}
.row b{font-weight:500;align-self:start;line-height:var(--control)}
.body fieldset>small,.body :deep(.preset-box small),.body fieldset>.row+p{
 display:block;margin:5px 0 0 var(--field-start);color:var(--lg-muted);font-size:12px;line-height:1.55
}
.body fieldset>small[role=alert]{color:var(--lg-danger)}
.body :deep(.motion-input button){justify-content:start;gap:0;font-size:13px;font-weight:500;padding:0;min-height:30px;display:grid;grid-template-columns:var(--field-start) auto;text-align:left}
.body :deep(.motion-input textarea){box-sizing:border-box;margin-top:8px}
@media(max-width:560px){
 .body{--field-start:72px;--row-space:14px;padding:14px}
 header,footer{padding:12px 14px}
 .options button{padding:5px 8px}
}
.tiles{display:grid;grid-template-columns:repeat(auto-fit,minmax(88px,1fr));gap:9px}
.tiles button{position:relative;padding:2px;border:2px solid transparent;max-height:126px;overflow:hidden;background:var(--lg-field);aspect-ratio:4/5}
.tiles img{display:block;width:100%;height:100%;object-fit:cover;border-radius:5px}
.tiles span{position:absolute;top:6px;right:6px;background:color-mix(in srgb,var(--lg-surface) 80%,transparent);color:white;display:grid;place-items:center;width:21px;height:21px;border:1px solid var(--lg-line);border-radius:50%}
.tiles button[aria-pressed=true] span{background:var(--lg-accent);color:var(--lg-inverse)}
.tiles small{position:absolute;bottom:5px;left:5px;background:#181923ae;color:white;padding:2px 5px;border-radius:5px}
.warning{color:var(--lg-danger)}
.body :deep(.video-jobs){border:0;box-shadow:none;margin:0;padding:0;background:none}
</style>

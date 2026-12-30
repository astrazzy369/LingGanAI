<script setup lang="ts">
import DisplayPreview from '../../components/DisplayPreview.vue'
import {localMotion,motionWarning} from '../../../shared/live-motion'
import ImageModeSwitch from '../../components/ImageModeSwitch.vue'
import LiveRequirements from '../../components/LiveRequirements.vue'
import LiveCamera from '../../components/LiveCamera.vue'
import {ordered,qualityLabel,ratiosForLive,durationsForLive} from '../../components/live-options'
import PointPrice from '../../components/PointPrice.vue'
import {previewUrl} from '../../services/preview'
import LiveProfileHint from '../../components/LiveProfileHint.vue'
import {computed,onBeforeUnmount,ref,toRef,watch} from 'vue'
import {onBeforeRouteLeave,onBeforeRouteUpdate,useRoute} from 'vue-router'
import ProductPresets from '../../components/ProductPresets.vue'
import NoteLinkInput from '../../components/NoteLinkInput.vue'
import {usableNoteAsset,type ResolvedNoteLink} from '../../services/note-link-input'
import StudioIcon from '../../components/StudioIcon.vue'
import VideoJobRunner from '../../components/VideoJobRunner.vue'
import {usePrivateImages} from '../../composables/usePrivateImages'
import {api} from '../../services/auth'
import {imageUrl,uploadImage,type Asset} from '../../services/business'
import type {VideoJob} from '../../services/videos'
import {liveBatchLimit,manualDuration,durationLabel,defaultLiveSettings,liveDimensions,liveModelSpec,validLiveSize,motionTypes,motionAmplitudes,liveTargets,androidProfiles,androidProfileLabel} from '../../../shared/live-settings'
import {useAuthStore} from '../../stores/auth'

import type {LiveTab} from './live-tab'
const props=defineProps<{tab:LiveTab}>()
const emit=defineEmits<{lock:[boolean];create:[];video:[string];link:[]}>()
const settings=toRef(props.tab,'settings')
settings.value.seconds??=manualDuration
settings.value.sceneDisplay=undefined
if(settings.value.ratio==='custom')settings.value.ratio='original'
const customQuantity=ref(false)
function changeQuantity(event:Event){
 customQuantity.value=true
 const field=event.target as HTMLInputElement
 const value=Math.min(liveBatchLimit,Math.max(1,Math.trunc(field.valueAsNumber||1)))
 settings.value.quantity=value
 field.value=String(value)
}
let settingsTouched=!!props.tab.video&&!!(props.tab.direct.length||props.tab.post)
watch(settings,()=>{settingsTouched=true},{deep:true,flush:'sync'})
const ratios=ref<Record<string,number>>({})
const incompatibleModel=computed(()=>!qualities.value.includes(settings.value.quality))
function sourceLoaded(event:Event,id:string){
 const image=event.target as HTMLImageElement
 if(image.naturalWidth&&image.naturalHeight)ratios.value[id]=image.naturalWidth/image.naturalHeight
 else ratios.value[id]=-1
}
const ratioLabel=(ratio:string)=>ratio==='original'?'原图比例':ratio
const motionLabel={subtle:'轻微动态',camera:'镜头运动',product:'商品展示'}
const amplitudeLabel={gentle:'轻柔',moderate:'适中'}
const targetLabel={apple:'iPhone',android:'Android',both:'兼容'}
const auth=useAuthStore(),route=useRoute()
const {assets,add,load}=usePrivateImages()
const runner=ref<InstanceType<typeof VideoJobRunner>>()
const qualities=computed(()=>runner.value?.spec.qualities??liveModelSpec().qualities)
watch(()=>runner.value?.durations,values=>{
 if(!values?.length||values.includes(settings.value.seconds as typeof values[number]))return
 const touched=settingsTouched
 settings.value.seconds=values[0]
 settingsTouched=touched
})
watch(qualities,values=>{
 if(!values.length||!runner.value?.activeModel||values.includes(settings.value.quality))return
 const touched=settingsTouched
 settings.value.quality=values[0]
 settingsTouched=touched
})
const picker=ref<HTMLDialogElement>(),fileInput=ref<HTMLInputElement>()
const sourceTab=toRef(props.tab,'source')
const directSources=ref<Asset[]>([]),linkedSources=ref<Asset[]>([]),linkedNote=ref<ResolvedNoteLink>()
const sources=computed(()=>sourceTab.value==='link'?linkedSources.value:directSources.value)
const source=computed(()=>sources.value[0])
const multi=computed(()=>sources.value.length>1)
const sourceIds=computed(()=>sources.value.map(a=>a.id))
const effectiveSettings=computed(()=>({...settings.value,quantity:multi.value?sources.value.length:settings.value.quantity}))
const dimensions=computed(()=> (sources.value.length?sources.value:[undefined]).map(a=>liveDimensions(settings.value,a&&ratios.value[a.id]||9/16)))
const sizes=computed(()=>[...new Set(dimensions.value.map(d=>d.size))])
const invalidSettings=computed(()=>incompatibleModel.value||![settings.value.customWidth,settings.value.customHeight].every(n=>Number.isInteger(n)&&n>=1&&n<=100)||dimensions.value.some(d=>!validLiveSize(d,settings.value.quality)))
const parsing=ref(false),uploading=ref(false),processing=ref(false)
const importing=ref(false)
const inputBusy=computed(()=>parsing.value||uploading.value||processing.value||importing.value)
watch(inputBusy,value=>emit('lock',value),{immediate:true,flush:'sync'})
const waitingForImage=computed(()=>importing.value||sources.value.some(asset=>!ratios.value[asset.id]||ratios.value[asset.id]<0))
const previewError=computed(()=>sources.value.some(a=>ratios.value[a.id]<0))
onBeforeRouteLeave(()=>!uploading.value)
onBeforeRouteUpdate(()=>!uploading.value)
const listing=ref(false),pickerError=ref(''),inputError=ref('')
const controller=new AbortController()
let restoredSource=''
const canUse=(asset:Asset)=>asset.available&&asset.size<=8*1024*1024

async function restoreDirect(){
 const ids=[...props.tab.direct]
 if(!ids.length)return
 const request=controller,owner=auth.user?.id,epoch=auth.identityEpoch
 const current=()=>!request.signal.aborted&&owner===auth.user?.id&&epoch===auth.identityEpoch
 importing.value=true
 try{
  if(ids.length>liveBatchLimit||new Set(ids).size!==ids.length||ids.some(key=>typeof key!=='string'||!/^[A-Za-z0-9_-]{1,100}$/.test(key)))throw Error()
  const assets=await Promise.all(ids.map(key=>api<Asset>('/assets/'+encodeURIComponent(key!),{signal:request.signal})))
  if(!current())return
  if(assets.some(asset=>props.tab.imported&&asset.assetType!=='generated_image'||!asset.available||!asset.contentType.startsWith('image/')))throw Error()
  if(assets.some(asset=>!canUse(asset))){inputError.value='图片超过 8 MiB，请先压缩后上传。';return}
  directSources.value=assets
 }catch{
  if(current())inputError.value='这张生成图片已过期或不可用，请重新选图。'
 }finally{if(!request.signal.aborted)importing.value=false}
}
void restoreDirect()
watch(directSources,list=>{props.tab.direct=list.map(a=>a.id);props.tab.initial=false},{deep:true})
const linkedIds=computed(()=>linkedNote.value?linkedSources.value.map(a=>a.id):props.tab.linked)
function restoreLinked(note:ResolvedNoteLink){
 linkedNote.value=note
 selectLinkedImage(note.selectedIds)
}

function switchSource(tab:'link'|'direct'){
 if(inputBusy.value)return
 props.tab.initial=false
 restoredSource=''
 sourceTab.value=tab
}
function selectLinkedImage(ids:string[]){
 if(!linkedNote.value)return
 linkedSources.value=ids.map(id=>linkedNote.value?.assets.find(item=>item.asset?.id===id)?.asset)
  .filter((asset):asset is Asset=>!!asset&&usableNoteAsset(asset)&&canUse(asset)).slice(0,liveBatchLimit)
 props.tab.linked=linkedSources.value.map(a=>a.id)
}
function resolveSource(note:ResolvedNoteLink){
 restoredSource=''
 props.tab.initial=false
 props.tab.post=note.record.id
 props.tab.share=note.noteShareText??props.tab.share
 linkedNote.value=note
 const first=note.assets.find(item=>item.asset&&usableNoteAsset(item.asset)&&canUse(item.asset))?.asset
 selectLinkedImage(note.selectedIds.length?note.selectedIds:first?[first.id]:[])
}
async function openLibrary(){
 if(!picker.value?.open)picker.value?.showModal()
 if(listing.value)return
 listing.value=true;pickerError.value=''
 try{await load(controller.signal)}
 catch(error){if(!controller.signal.aborted)pickerError.value=error instanceof Error?error.message:'无法读取素材库'}
 finally{listing.value=false}
}

function removeDirect(id:string){
 directSources.value=directSources.value.filter(a=>a.id!==id)
 inputError.value=''
}
function choose(asset:Asset){
 if(inputBusy.value)return
 if(directSources.value.some(a=>a.id===asset.id)){removeDirect(asset.id);return}
 if(directSources.value.length>=liveBatchLimit)return
 props.tab.imported=false
 directSources.value=[...directSources.value,asset]
 inputError.value=''
}

async function upload(event:Event){
 const input=event.target as HTMLInputElement
 const files=Array.from(input.files??[])
 input.value=''
 if(!files.length||inputBusy.value)return
 if(files.length+directSources.value.length>liveBatchLimit){inputError.value=`每批最多 ${liveBatchLimit} 张，请减少文件或移除已选图。`;return}
 if(files.some(file=>file.size>8*1024*1024)){inputError.value='每张原图不能超过 8 MiB。';return}
 const epoch=auth.identityEpoch
 uploading.value=true;inputError.value=''
 try{
  for(const file of files){
   const asset=await uploadImage(file,'reference_original',auth.csrfToken)
   if(controller.signal.aborted||epoch!==auth.identityEpoch)return
   props.tab.imported=false
   add(asset)
   directSources.value.push(asset)
  }
 }catch(error){if(!controller.signal.aborted&&epoch===auth.identityEpoch)inputError.value=error instanceof Error?error.message:'原图上传失败'}
 finally{uploading.value=false}
}

async function restoreSource(job:VideoJob){
 const saved=job.input.creationSettings
 if(!settingsTouched&&saved&&!props.tab.post&&!props.tab.direct.length){
  const defaults=defaultLiveSettings()
  settings.value={
   ...defaults,...saved,quantity:new Set(job.batch?.map(i=>i.sourceAssetId)).size>1?1:saved.quantity??1,
   targets:route.query.video===job.id?saved.targets??defaults.targets:defaults.targets,
   seconds:saved.seconds??manualDuration,ratio:saved.ratio==='custom'?'original':saved.ratio,sceneDisplay:undefined,
   quality:qualities.value.includes(saved.quality)?saved.quality:qualities.value[0],
   requirements:saved.requirements.slice(0,600),
  }
  settingsTouched=false
 }
 if(props.tab.post||props.tab.share||props.tab.direct.length||importing.value||source.value||uploading.value||parsing.value||linkedNote.value)return
 const id=restoredSource=job.sourceAssetId
 try{
  const ids=[...new Set(job.batch?.map(i=>i.sourceAssetId).filter((id):id is string=>!!id)??[])]
  const restored=await Promise.all((ids.length?ids:[id]).map(key=>api<Asset>('/assets/'+encodeURIComponent(key),{signal:controller.signal})))
  if(!controller.signal.aborted&&restoredSource===id&&!props.tab.post&&!props.tab.share&&!source.value&&!uploading.value&&restored.every(canUse)&&!parsing.value&&!importing.value){directSources.value=restored;sourceTab.value='direct'}
 }catch{/* Saved results remain accessible when the original expires. */}
}

onBeforeUnmount(()=>controller.abort())
</script>

<template>
 <div class="data-page creation-workspace live-studio">
  <div class="creation-studio">
   <header class="creation-header"><div class="creation-title"><h1>Live 图创作</h1></div><div class="creation-task-tools"><button type="button" class="secondary-button studio-action studio-new" :disabled="inputBusy" @click="emit('create')"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 4v16M4 12h16"/></svg>新建任务</button></div></header>
   <slot name="tabs"/>
   <div class="creation-grid live-grid" role="tabpanel" :id="'workspace-task-panel-'+tab.id" :aria-labelledby="'workspace-task-tab-'+tab.id">
    <section class="creation-materials live-input" aria-labelledby="live-source-heading">
     <h2 class="creation-region-heading" id="live-source-heading">输入与解析</h2>
     <div class="note-source-tabs" role="group" aria-label="参考来源方式">
      <button type="button" :aria-pressed="sourceTab==='link'" :disabled="inputBusy" @click="switchSource('link')">粘贴笔记链接</button>
      <button type="button" :aria-pressed="sourceTab==='direct'" :disabled="inputBusy" @click="switchSource('direct')">直接导入参考图</button>
     </div>
     <NoteLinkInput v-show="sourceTab==='link'" live-source :task-id="tab.id" :source-post-id="tab.post" :original-share="tab.share"
      :selected-ids="linkedIds" :disabled="processing||uploading" @restored="restoreLinked" @measure="sourceLoaded" @share="tab.share=$event;tab.initial=false"
      @busy="parsing=$event" @resolved="resolveSource" @update:selected-ids="selectLinkedImage"/>
     <section v-if="sourceTab==='direct'" aria-label="静态原图">
      <div class="creation-source-card live-drop" :class="{'live-drop--ready':source}">
       <div v-if="source" class="live-chosen" :class="{'live-multi':multi}">
        <figure v-for="(asset,i) in directSources" :key="asset.id">
         <img :src="imageUrl(asset.id)" alt="静态原图预览" @load="sourceLoaded($event,asset.id)" @error="ratios[asset.id]=-1">
         <span>{{i+1}}</span>
         <button type="button" :aria-label="'移除原图 '+(i+1)" :disabled="inputBusy" @click="removeDirect(asset.id)">×</button>
         <figcaption>{{asset.filename}}</figcaption>
        </figure>
       </div>
       <p v-else-if="importing" role="status">正在载入生成图片…</p>
       <StudioIcon v-else name="image" aria-hidden="true"/>
       <div class="live-source-actions">
        <button class="primary" :disabled="inputBusy||directSources.length>=liveBatchLimit" @click="fileInput?.click()">{{uploading?'上传中…':'本地上传'}}</button>
        <input ref="fileInput" type="file" multiple aria-label="上传静态原图" accept="image/jpeg,image/png,image/webp,image/gif,image/avif" hidden @change="upload">
        <button class="secondary-button" :disabled="inputBusy" @click="openLibrary">素材库</button>
       </div>
      </div>
      <p class="data-help">已选 {{directSources.length}} / {{liveBatchLimit}} 张 · 支持多选，每张最多 8 MiB</p>
      <p v-if="inputError"  class="data-error" role="alert">{{inputError}}</p>
     </section>
     <p v-if="previewError" class="data-error" role="alert">原图加载失败，请移除后重新选择。</p>
    </section>
    <div class="creation-results live-results">
     <VideoJobRunner ref="runner" simple :sheet="tab" @video="emit('video',$event)" @link="emit('link')" :source-asset-id="source?.id" :source-asset-ids="sourceIds" :settings="effectiveSettings" :requested-sizes="sizes" :locked="uploading||parsing||waitingForImage||invalidSettings" :navigation-locked="uploading||parsing" @busy="processing=$event" @result="restoreSource"/>
    </div>
    <aside class="creation-settings live-settings" aria-labelledby="live-settings-heading">
     <header class="creation-settings-heading"><h2 id="live-settings-heading">创作设置</h2><span>AI 动态 · 静音</span></header>
     <div class="creation-settings-scroll">
      <ImageModeSwitch :standard="settings.generationMode!=='advanced'" :disabled="processing||uploading" @change="settings.generationMode=$event?'advanced':'standard'"/>

      <fieldset :disabled="processing||uploading">
       <legend>画面比例</legend>
       <div class="live-choices live-ratios">
        <button v-for="ratio in ratiosForLive" :key="ratio" :aria-pressed="settings.ratio===ratio" @click="settings.ratio=ratio">{{ratioLabel(ratio)}}</button>
       </div>
       
      </fieldset>
      <fieldset class="live-inline" :disabled="processing||uploading">
       <legend>视频时长</legend>
       <div class="live-choices live-duration"><button v-for="seconds in runner?.durations.length?runner.durations:durationsForLive" :key="seconds" :aria-pressed="settings.seconds===seconds" @click="settings.seconds=seconds">{{durationLabel(seconds)}}</button></div>
       <p v-if="runner?.durationHint" class="data-help">{{runner.durationHint}}</p>
      </fieldset>
      <fieldset class="live-inline" :disabled="processing||uploading">
       <legend>生成数量</legend>
       <strong v-if="multi" class="live-total">{{sources.length}} 张原图 · 每张 1 条</strong>
       <div v-else class="live-choices live-quantity"><button v-for="quantity in 3" :key="quantity" :aria-pressed="settings.quantity===quantity" @click="customQuantity=false;settings.quantity=quantity">{{quantity}} 条</button>
        <input type="number" min="1" :max="liveBatchLimit" step="1" aria-label="自定义生成数量，最多10条" placeholder="自定义" :value="customQuantity||(settings.quantity??1)>3?settings.quantity:''" @input="changeQuantity" @focus="($event.target as HTMLInputElement).select()"></div>
      </fieldset>
      <fieldset class="live-definition"  :disabled="processing||uploading">
       <legend>视频清晰度</legend>
       <p v-if="!invalidSettings" class="data-help">预计输出 {{sizes.map(size=>size.replace('x',' × ')).join('、')}}</p>
       <div class="live-choices live-quality"><button v-for="quality in ordered(qualities)" :key="quality" :aria-pressed="settings.quality===quality" @click="settings.quality=quality">{{qualityLabel(quality)}}</button></div>
       <p v-if="invalidSettings" class="data-error" role="alert">请调整比例或降低清晰度，当前尺寸超出支持范围。</p>
      </fieldset>
      <fieldset class="live-prompt" :disabled="processing||uploading">
       <ProductPresets v-model="settings.productSubject" live :disabled="inputBusy"/>
      </fieldset>
      <fieldset class="live-inline" :disabled="processing||uploading">
       <legend>动态类型</legend>
       <div class="live-choices"><button v-for="type in motionTypes" :key="type" :aria-pressed="settings.motionType===type" @click="settings.motionType=type">{{motionLabel[type]}}</button></div>
      </fieldset>
      <fieldset class="live-inline" :disabled="processing||uploading">
       <legend>动态幅度</legend>
       <div class="live-choices"><button v-for="amplitude in motionAmplitudes" :key="amplitude" :aria-pressed="settings.motionAmplitude===amplitude" @click="settings.motionAmplitude=amplitude">{{amplitudeLabel[amplitude]}}</button></div>
      </fieldset>
      
      <fieldset class="live-inline" :disabled="processing||uploading">
       <legend>交付平台</legend>
       <div class="live-choices"><button v-for="target in liveTargets" :key="target" :aria-pressed="settings.targets===target" @click="settings.targets=target">{{targetLabel[target]}}</button></div>
       <label v-if="settings.targets!=='apple'" class="live-brand">Android 品牌
        <select v-model="settings.androidProfile">
         <option v-for="profile in androidProfiles" :key="profile" :value="profile">{{androidProfileLabel[profile]}}{{profile==='google'?'':' · 图库未验证'}}</option>
        </select>
       </label>
      </fieldset>
      <fieldset class="live-prompt" :disabled="processing||uploading">

       <LiveRequirements v-model="settings.requirements"/>
    <small v-if="runner?.miniMax && settings.generationMode!=='advanced' && localMotion(settings.requirements)===null" role="alert">{{motionWarning}}</small>
      </fieldset>
      <LiveCamera v-model="settings.cameraModel" :disabled="inputBusy"/>
      <div id="live-model-choice"></div>
      <LiveProfileHint v-if="multi&&!waitingForImage&&!invalidSettings&&runner?.offerVerification" :settings="settings" :ratios="sources.map(a=>ratios[a.id])" :supports-size="runner.supportsSize" :qualities="qualities" :disabled="processing||uploading" @apply="Object.assign(settings,$event)"/>
     </div>
     <footer class="creation-submit">

      <button class="primary live-submit" :disabled="!runner||runner.blocked" @click="runner?.create()">{{multi?'批量生成 '+sources.length+' 张 Live 图':'生成 Live 图'}}<PointPrice :price="runner?.pointLabel"/></button>
      <button v-if="!multi&&runner?.offerVerification" class="secondary-button live-submit" :disabled="!runner.canVerify" @click="runner.create(false,true)">生成 1 条并验证组合<PointPrice :price="runner.unitLabel"/></button>
     </footer>
    </aside>
   </div>
  </div>

  <dialog ref="picker" class="live-library" aria-labelledby="live-library-heading">
   <header>
    <h2 id="live-library-heading">从素材库选图</h2>
    <form method="dialog"><button class="secondary-button" autofocus>完成（{{directSources.length}} / {{liveBatchLimit}}）</button></form>
   </header>
   <p v-if="listing" role="status">正在加载图片…</p>
   <div v-else-if="pickerError" role="alert">
    <p>{{pickerError}}</p>
    <button class="secondary-button" @click="openLibrary">重新加载</button>
   </div>
   <template v-else>
    <p v-if="!assets.some(canUse)">素材库里还没有可用的图片。</p>
    <div v-else class="live-library-grid">
     <button v-for="asset in assets.filter(canUse)" :key="asset.id" class="live-asset" :aria-pressed="sourceIds.includes(asset.id)" :disabled="!sourceIds.includes(asset.id)&&directSources.length>=liveBatchLimit" @click="choose(asset)">
      <DisplayPreview :src="previewUrl(imageUrl(asset.id))" decoding="async" alt="" loading="lazy"/>
      <b v-if="sourceIds.includes(asset.id)" aria-hidden="true">{{sourceIds.indexOf(asset.id)+1}}</b><span>{{asset.filename}}</span>
     </button>
    </div>
   </template>
  </dialog>
 </div>
</template>

<style scoped>
.live-input h2{font-weight:500;margin-top:0}
.live-studio .primary{min-width:0;height:auto}
.live-drop{min-height:clamp(200px,32vh,320px);display:flex;flex-direction:column;justify-content:center;align-items:center;gap:16px}
.live-drop>.icon{width:36px;height:36px;color:var(--lg-muted)}
.live-drop--ready{padding:10px 10px 14px}
.live-drop figure{width:100%;margin:0;text-align:center}
.live-drop img{display:block;width:100%;height:clamp(210px,43vh,460px);object-fit:contain;background:var(--lg-raised);border-radius:7px}
.live-drop figcaption{font-size:12px;color:var(--lg-muted);margin:8px 0 0;overflow-wrap:anywhere}
.live-source-actions{display:flex;flex-wrap:wrap;align-items:center;justify-content:center;gap:8px}
.live-source-actions button{min-height:34px;padding:7px 10px;line-height:1.4}
.live-library{width:min(640px,calc(100% - 32px));max-height:85dvh;padding:24px;border:1px solid var(--lg-line);border-radius:18px;color:var(--lg-secondary);background:var(--lg-surface)}
.live-library::backdrop{background:#2f233d75}
.live-library header{display:flex;justify-content:space-between;align-items:center;gap:16px;margin-bottom:16px}
.live-library h2{margin:0;font-size:18px}
.live-library-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(112px,1fr));gap:12px}
.live-asset{display:grid;gap:7px;text-align:left;padding:8px;font-size:12px;border:1px solid var(--lg-line);border-radius:11px;background:var(--lg-surface);overflow-wrap:anywhere}
.live-asset:hover{border-color:var(--lg-accent);background:var(--lg-raised)}
.live-asset img{width:100%;height:100px;object-fit:contain;border-radius:7px;background:var(--lg-raised)}

/* Keep the shared runner's other views (model verification and task history) unchanged. */
.live-results :deep(.video-jobs--simple){min-height:100%;max-width:none;margin:0;padding:0;border:0;border-radius:0;background:none;overflow-wrap:anywhere}
.live-results :deep(.video-jobs--simple>h2){font-size:13px;font-weight:500;color:var(--lg-muted);margin:0 0 22px}
.live-results :deep(.video-jobs--simple>h2::before){background:var(--lg-accent-fill);width:6px;height:6px;vertical-align:2px}
.live-results :deep(.primary){min-width:0;height:auto;white-space:normal}
.live-results :deep(.video-jobs--simple>.data-actions>label){margin:0;display:grid;gap:5px;width:100%;min-width:0}
.live-results :deep(.download-links){padding:14px 16px;margin-top:16px;border:1px solid var(--lg-line);border-radius:10px}
.live-results :deep(.download-links>h3){margin:0 0 8px;font-size:14px}
.live-results :deep(.download-links>.data-help){margin:6px 0 10px}
.live-results :deep(.download-links details){font-size:12px;margin-top:10px}
.live-results :deep(.video-job-result>video:not(:fullscreen)){display:block;width:min(100%,40dvh,440px);height:auto;aspect-ratio:3/4;object-fit:cover;border-radius:10px}
.live-results :deep(.video-job-result>video+.data-help){text-align:center;margin:8px 0 12px}
.live-results :deep(.video-jobs--simple:has(>.result-delivery-actions)){display:flex;flex-direction:column}
.live-results :deep(.video-jobs--simple>.result-delivery-actions){margin-top:auto}
.live-results :deep(.video-empty){gap:18px;min-height:clamp(220px,46vh,520px)}
.live-results :deep(.video-empty .icon){color:var(--lg-muted);width:52px;height:52px}
.live-results :deep(.video-empty p){color:var(--lg-text)}
.live-results :deep(.live-batch-download){padding:14px 16px;border:1px solid var(--lg-line);border-radius:10px;margin-top:16px;background:var(--lg-surface)}
.live-results :deep(.live-batch-download>h3){margin:0;font-size:14px}
.live-results :deep(.live-batch-download>.data-help){margin:4px 0 8px}
.live-results :deep(.batch-candidate){display:flex;margin:0}
.live-results :deep(.live-batch-download:has(>.secondary-button)){display:grid;grid-template-columns:1fr auto;column-gap:12px;align-items:center}
.live-results :deep(.live-batch-download>.secondary-button){grid-column:2;grid-row:1/3}
.live-results :deep(.live-batch-download:has(>.secondary-button)>.data-help){margin-bottom:0}
.live-settings{--space:11px;--control:32px;min-width:0}
.live-settings .creation-settings-heading{padding:16px 18px 12px}
.live-settings .creation-settings-scroll{padding:4px 18px 14px;columns:auto;scroll-padding-block:12px}
.live-settings fieldset:not(.image-mode){display:block;margin:0 0 var(--space);padding:0;min-inline-size:0}
.live-settings legend{padding:0;font-size:12px;color:var(--lg-secondary);margin:0 0 6px}
.live-settings .data-help{margin:5px 0 0;line-height:1.5}
.live-settings .creation-settings-scroll>.data-help{margin:0 0 10px}
.live-settings .live-definition:has(>.data-help) legend{float:left;margin-right:6px}
.live-settings .live-definition .data-help{text-align:right;line-height:17px;margin:0 0 6px}
.live-quality{clear:both}
.live-choices{display:grid;grid-auto-flow:column;grid-auto-columns:minmax(0,1fr);gap:4px}
.live-choices button{min-width:0;min-height:var(--control);padding:5px 1px;border:1px solid var(--lg-line);border-radius:6px;background:var(--lg-field);font-size:12px;color:var(--lg-text)}
.live-settings .live-choices button[aria-pressed=true]{background:var(--lg-accent)!important;border-color:var(--lg-accent)!important;color:var(--lg-inverse)}
.live-choices button:focus-visible{outline:2px solid var(--lg-accent);outline-offset:1px}
.live-quantity{grid-auto-flow:row;grid-template-columns:repeat(3,minmax(0,1fr)) minmax(80px,1.4fr)}
.live-quantity input{min-width:0;width:100%;height:var(--control);padding:4px 6px;font-size:13px}
.live-ratios,.live-quality{grid-auto-flow:row;grid-template-columns:repeat(4,minmax(0,1fr))}
.live-ratios{grid-template-columns:repeat(3,minmax(0,1fr))}
.live-quality{grid-template-columns:repeat(3,minmax(0,1fr))}
.live-custom{display:flex;align-items:end;gap:8px;margin-top:8px}
.live-custom span{line-height:var(--control)}
.live-custom label,.live-settings .live-brand{flex:1;min-width:0;align-items:center;margin:0;grid-template-columns:auto minmax(0,1fr);gap:6px}
.live-settings .live-inline legend{float:left;width:58px;margin:0;line-height:var(--control)}
.live-settings .live-inline .live-choices{margin-left:58px}
.live-settings .live-inline .live-duration{grid-template-columns:repeat(auto-fit,minmax(92px,1fr))}
.live-settings .live-brand{clear:both;margin-top:6px}
.live-settings :is(.live-brand select,.live-custom input[type=number]),#live-model-choice :deep(select){height:var(--control);padding:4px 7px;font-size:12px}
.live-settings .live-prompt :deep(.preset-box label){grid-template-columns:73px minmax(0,1fr);margin:0;font-size:12px}
.live-settings .live-prompt :deep(.preset-box){margin-bottom:8px}
.live-settings .live-prompt :deep(.preset-box select){height:var(--control);padding-block:3px}
.live-settings .live-requirements{position:relative;margin:0;gap:6px}
.live-settings .live-requirements textarea{padding:6px 9px;font-size:12px;min-height:52px}
.live-count{position:absolute;right:0;top:0;font-size:11px;color:var(--lg-muted);margin:0}
#live-model-choice :deep(.creation-picker),#live-model-choice :deep(label){margin:0}
#live-model-choice :deep(label){grid-template-columns:6.25em minmax(0,1fr);align-items:center}
.live-settings .creation-submit{padding:12px 18px 10px}
.live-settings .live-submit{width:100%;min-height:44px;font-size:13px;padding:8px 10px}
.live-settings .live-submit+.live-submit{margin-top:6px;min-height:34px;font-size:12px;padding-block:6px}
.live-settings .live-cost{text-align:center;text-wrap:balance}
@media(min-width:1181px) and (max-height:950px){
 .live-settings{--space:9px;--control:30px}
 .live-settings .creation-settings-heading,.live-settings .creation-submit{padding-block:10px}
 .live-settings .creation-settings-scroll{padding-block:2px 8px}
}
@media(min-width:1181px) and (max-height:850px){
 .live-settings{--space:8px;--control:30px}
 .live-settings .creation-settings-heading,.live-settings .creation-submit{padding-block:8px}
 .live-settings legend{margin-bottom:4px}
 .live-settings .creation-settings-scroll{padding-block:2px 10px}
}
@media(min-width:1181px) and (max-height:800px){
 .live-studio .creation-header{min-height:46px;padding-block:8px}
 .live-settings{--space:6px;--control:28px}
 .live-settings .live-choices button{padding-block:3px}
 .live-settings .live-requirements{gap:4px}
 .live-settings .live-requirements textarea{min-height:44px;line-height:1.5;padding-block:3px}
 .live-settings .creation-submit{padding-block:6px}
 .live-settings .live-submit{min-height:40px;padding-block:6px}
 .live-settings .live-cost{margin-top:4px}
}
@media(max-width:1180px){
 .live-settings .creation-settings-scroll,.live-settings .creation-submit{width:100%;max-width:550px;margin-inline:auto}
 .live-settings .creation-settings-heading{width:100%;max-width:550px;margin-inline:auto}
 .live-input .live-drop{padding-inline:8px}
 .live-results :deep(.live-batch-download:has(>.secondary-button)){display:block}
 .live-results :deep(.live-batch-download>.secondary-button){margin-top:8px}
}
.live-chosen{width:100%}
.live-multi{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px}
.live-multi img{height:auto;aspect-ratio:3/4;object-fit:contain}
.live-chosen figure,.live-asset{position:relative;min-width:0}
.live-asset[aria-pressed=true]{border-color:var(--lg-accent);background:var(--lg-raised)}
.live-asset:disabled{opacity:.5}
.live-chosen figcaption{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.live-chosen figure>span,.live-asset b,.live-chosen figure>button{display:grid;place-items:center;position:absolute;top:5px;left:5px;height:24px;width:24px;background:var(--lg-action);color:var(--lg-inverse);border-radius:50%;font-size:12px}
.live-chosen figure>button{left:auto;right:5px;background:#20222bbf;border:none;font-size:17px;cursor:pointer}
.live-total{line-height:var(--control);font-size:13px;color:var(--lg-accent)}
</style>

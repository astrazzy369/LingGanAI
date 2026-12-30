<script setup lang="ts">
import RollingProgress from './RollingProgress.vue'
import DeliveryBadge from './DeliveryBadge.vue'
import {previewSession,taskPreviews} from '../services/preview-session'
import {computed,ref,watch,onBeforeUnmount,inject} from 'vue'
import ImageOptions from './ImageOptions.vue'
import ProductCheck from './ProductCheck.vue'
const checking=ref(''),checked=ref('')
import {imageUrl} from '../services/business'
import {videoStatus,terminalVideo} from '../services/videos'
import type {LiveVariant} from '../../shared/note-delivery'
const preview=ref<HTMLDialogElement>()
import {useAuthStore} from '../stores/auth'
const props=defineProps<{gallery?:{id:string;index:number;inspect:boolean;asset?:import('../services/business').Asset|null;createdAt?:number}[];candidates?:string[];choosingDisabled?:boolean;inspect?:boolean;version?:LiveVariant;phase?:string;generating?:boolean;assetId:string;index:number;order:number;ready:boolean;single?:boolean;locked?:boolean}>()
watch(()=>props.assetId,()=>{checking.value='';checked.value=''})
defineEmits<{choose:[next:string];toggle:[];make:[];switch:[]}>()
const auth=useAuthStore()
const shared=inject(taskPreviews,null)
const session=shared??previewSession()
watch(()=>auth.identityEpoch,()=>{checking.value='';session.clear()},{flush:'sync'})
if(!shared){
 watch(checking,id=>{if(!id)session.clear()})
 onBeforeUnmount(session.clear)
}
const pictures=computed(()=>props.gallery??[{id:props.assetId,index:props.index,inspect:!!props.inspect}])
const position=computed(()=>pictures.value.findIndex(p=>p.id===checking.value))
const current=computed(()=>pictures.value[position.value])
function open(){
 if(props.version?.active&&props.version.videoId){
  preview.value?.showModal()
  preview.value?.querySelector('video')?.play().catch(()=>{})
 }else{checking.value=props.assetId}
}
function move(delta:number){
 const items=pictures.value
 if(items.length>1)checking.value=items[(position.value+delta+items.length)%items.length].id
}
</script>
<template>
 <figure class="generated-picture" :class="{'is-single':single}">
  <div class="picture" :data-preview-asset="assetId">
   <slot/>
   <DeliveryBadge v-if="!version?.active" :image="assetId"/>
   <button v-if="ready" class="zoom" :aria-label="'预览图片 '+(index+1)" @click="open">
    <video v-if="version?.active&&version.videoId" :src="imageUrl(version.videoId)" :poster="imageUrl(assetId)+'&preview=640'" preload="none" muted playsinline loop @mouseenter="($event.currentTarget as HTMLVideoElement).play().catch(()=>{})" @mouseleave="($event.currentTarget as HTMLVideoElement).pause()"/>
   </button>
   <span v-if="version?.active" class="badge">◎ LIVE</span>
   <span v-if="phase&&phase!=='succeeded'" class="phase">{{phase==='queued'?'等待生成':!terminalVideo(phase)?'正在生成…':videoStatus[phase]??phase}}<RollingProgress v-if="!terminalVideo(phase)" compact label="实况图生成进度" :waiting="phase==='queued'"/></span>
   <dialog v-if="version?.active&&version.videoId" ref="preview" aria-label="图片预览" @click="preview?.close()" @close="preview?.querySelector('video')?.pause()">
    <button aria-label="关闭预览">×</button>
    <video v-if="version?.active&&version.videoId" :src="imageUrl(version.videoId)" muted playsinline loop preload="none" @click.stop="($event.currentTarget as HTMLVideoElement).play().catch(()=>{})"/>

   </dialog>
   <span v-if="!single" class="picture-name">图片 {{index+1}}</span>
   <button type="button" role="checkbox" :aria-checked="order>0&&ready" :aria-label="'选择生成图片 '+(index+1)"
    class="picture-toggle" :disabled="!ready||locked" @click="$emit('toggle')">
    <span>{{ready&&order>0?order:''}}</span>
   </button>
  </div>
  <figcaption>
   <a v-if="!single&&ready" :href="'/api/v1/assets/'+encodeURIComponent(assetId)+'/download'">下载图片</a>
   <button v-if="version" class="switch" :disabled="locked" :aria-pressed="version.active" @click="$emit('switch')">{{version.active?'静态  /  ✓ 实况':'✓ 静态  /  实况'}}</button>
   <button v-if="ready" type="button" class="live-link" :disabled="generating||locked" @click="auth.allow('/app/live')&&$emit('make')">
    <svg width="15" height="15" viewBox="0 0 20 20" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.5"><circle cx="10" cy="10" r="8.5" stroke-dasharray="1.6 1.75"/><circle cx="10" cy="10" r="5.5"/><circle cx="10" cy="10" r="2.3" fill="currentColor" stroke="none"/></svg>
    {{version?'重做实况图':phase&&terminalVideo(phase)?'重试实况图':'生成实况图'}}
   </button>
   <a v-if="version?.videoId" :href="'/api/v1/assets/'+encodeURIComponent(version.videoId)+'/download'">下载视频</a>
   
   <ImageOptions v-if="candidates&&candidates.length>1" :ids="candidates" :current="assetId" :locked="choosingDisabled||locked||generating" @choose="$emit('choose',$event)"/>
   <button v-if="inspect&&ready"  type="button" :disabled="locked||generating" @click="checking=assetId">{{checked||'商品检查与重做'}}</button>
   <ProductCheck v-if="current" :session="session" :asset-id="current.id" :info="current" :count="pictures.length" :position="position"
    :locked="locked||generating" @move="move" @close="checking=''" @checked="checking===assetId&&(checked=$event)"/>
  </figcaption>
 </figure>
</template>
<style scoped>
.generated-picture{margin:0;min-width:0;border:1px solid var(--lg-line);border-radius:12px;overflow:hidden;background:var(--lg-surface);container-type:inline-size}
.picture{position:relative;display:grid;place-items:center;aspect-ratio:3/4;isolation:isolate}
.generated-picture:not(.is-single) .picture :slotted(img){position:absolute;inset:0}
.picture :slotted(img){display:block;min-width:0;width:100%;height:100%;object-fit:contain;min-height:0}
.picture-name{position:absolute;bottom:7px;left:7px;background:#15151ab5;padding:2px 6px;border-radius:5px;color:white;font-size:11px}
.picture-toggle{position:absolute;right:0;top:0;z-index:1;display:grid;place-items:center;width:38px;height:38px;background:none;border:none;padding:0;cursor:pointer}
.picture-toggle span{display:grid;place-items:center;border:1.5px solid var(--lg-line);background:color-mix(in srgb,var(--lg-surface) 70%,transparent);box-shadow:0 1px 5px #0003;width:22px;height:22px;border-radius:50%;font:600 12px/1 system-ui;color:#fff}
.picture-toggle[aria-checked=true] span{background:var(--lg-accent);color:var(--lg-inverse)}
.picture-toggle:focus-visible{outline:2px solid var(--lg-accent);outline-offset:-4px}
.picture-toggle:disabled{cursor:default}
figcaption{display:flex;align-items:stretch;justify-content:center;padding:7px;gap:5px;flex-wrap:wrap;font-size:11px}
figcaption:empty{display:none}
figcaption :is(a,button){display:inline-flex;align-items:center;justify-content:center;gap:4px;flex:1 0 auto;min-height:30px;padding:0 6px;border:1px solid var(--lg-line);border-radius:6px;background:var(--lg-field);color:var(--lg-text);font-size:12px;text-decoration:none;white-space:nowrap}
figcaption .live-link{background:var(--lg-raised);color:var(--lg-accent);border-color:var(--lg-edge)}
figcaption :is(a,button):hover{border-color:var(--lg-accent);color:var(--lg-accent)}
@container (max-width:185px){figcaption{flex-direction:column;padding:5px}figcaption :is(a,button){padding:0 2px}figcaption svg{display:none}}
.is-single{width:min(100%,540px);margin:14px auto}
.is-single .picture{aspect-ratio:auto}
.is-single .picture :slotted(img){width:100%;height:auto;max-height:540px;margin:0}
.is-single .live-link{flex:0 1 160px}
.zoom{position:absolute;inset:0;background:transparent;border:none;padding:0;cursor:zoom-in;width:100%;height:100%}
.zoom video{display:block;object-fit:contain;width:100%;height:100%}
.picture-name,.badge,.phase{pointer-events:none}
.badge,.phase{position:absolute;top:8px;left:7px;background:#1c1d26c9;color:white;border-radius:6px;padding:3px 6px;font-size:11px}
.phase{top:45%;right:7px;text-align:center}.phase .lg-roll{margin:6px auto;width:84%}
figcaption button{cursor:pointer}
figcaption .switch{flex:1 0 100%;color:var(--lg-accent)}
figcaption button:disabled{opacity:.5;cursor:default}
dialog{margin:auto;background:#141419;padding:0;border:0;border-radius:12px}
dialog::backdrop{background:#12121aca}
dialog button{position:absolute;top:8px;right:8px;border:none;border-radius:50%;width:32px;height:32px;font-size:20px;cursor:pointer}
dialog img,dialog video{display:block;max-width:90vw;max-height:85vh;object-fit:contain}
</style>

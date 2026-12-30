<script setup lang="ts">
import {computed,onMounted,onBeforeUnmount,ref,watch} from 'vue'
import {api} from '../services/auth'
import {useAuthStore} from '../stores/auth'
import {imageUrl} from '../services/business'
import type {LiveSource,VideoJob} from '../services/videos'
import {cutFrames,coverFrameAt,coverSourceMs,coverTimeSeconds} from '../../shared/live-cut'

const props=defineProps<{previous?:VideoJob['output'];cuts?:import('../pages/live/live-tab').LiveTab['cuts'];source:LiveSource;jobId:string;size:string;locked?:boolean}>()
const emit=defineEmits<{saved:[job:VideoJob];busy:[busy:boolean]}>()
const auth=useAuthStore(),player=ref<HTMLVideoElement>(),film=ref<HTMLCanvasElement>()
const max=Math.round(props.source.video.duration*1000)
const start=ref(0),end=ref(Math.min(3000,max)),speed=ref(1)
const playing=ref(false),busy=ref(false),error=ref(''),position=ref(0)
const cut=computed(()=>({startMs:start.value,endMs:end.value,speed:speed.value}))
const frames=computed(()=>cutFrames(cut.value,props.source.video.duration))
// Keep a source-time anchor so speed changes preserve the chosen image.
const coverMs=ref<number>(),coverPreview=ref<HTMLVideoElement>()
const coverFrame=computed(()=>coverFrameAt(cut.value,coverMs.value??start.value,frames.value))
const coverPosition=computed(()=>coverSourceMs(cut.value,coverFrame.value))
function updateCover(){
 const preview=coverPreview.value
 if(preview?.readyState)preview.currentTime=coverPosition.value/1000
}
watch(coverPosition,updateCover)
watch([start,end],()=>{
 if(coverMs.value!==undefined&&(coverMs.value<start.value||coverMs.value>=end.value))coverMs.value=undefined
})
function chooseFrame(frame:number){
 pause()
 coverMs.value=frame?coverSourceMs(cut.value,frame):undefined
 seek(coverPosition.value)
}
function chooseCurrent(){
 chooseFrame(coverFrameAt(cut.value,position.value,frames.value))
}
const time=(n:number)=>(n/1000).toFixed(2)+'s'
const draftId=props.previous?.assetId??props.jobId
const last=props.previous?.cut
const draft=props.cuts?.[draftId]??(last&&{start:last.startMs,end:last.endMs,speed:last.speed,position:last.startMs,coverMs:props.previous?.coverFrame?coverSourceMs(last,props.previous.coverFrame):undefined})
if(draft&&draft.start>=0&&draft.end<=max&&draft.start<draft.end){
 start.value=draft.start;end.value=draft.end;speed.value=draft.speed;position.value=draft.position;coverMs.value=draft.coverMs
}
const src=ref<string>()
const controller=new AbortController()
onMounted(async()=>{
 // Private downloads may not support HTTP range requests. A local blob is seekable
 // and lets the filmstrip and the player use a single authenticated download.
 try{
  const res=await fetch(imageUrl(props.source.assetId),{signal:controller.signal})
  if(!res.ok)throw Error()
  const data=await res.blob()
  if(alive)src.value=URL.createObjectURL(data)
 }catch{if(alive)error.value='原片预览不可用，请检查文件有效期。'}
})
function scrub(event:Event){
 pause()
 seek(Number((event.target as HTMLInputElement).value))
}
function point(event:PointerEvent){
 if(event.target instanceof HTMLInputElement||busy.value)return
 const element=event.currentTarget as HTMLElement
 if(event.type==='pointerdown')element.setPointerCapture(event.pointerId)
 else if(!element.hasPointerCapture(event.pointerId))return
 const rect=element.getBoundingClientRect()
 pause()
 seek(Math.max(start.value,Math.min(end.value-1,Math.round((event.clientX-rect.left)*max/rect.width))))
}
const [w,h]=props.size.split('x').map(Number)
let raf=0,alive=true,playTurn=0
const pause=()=>{playTurn++;cancelAnimationFrame(raf);player.value?.pause();playing.value=false}
function seek(ms:number){
 const video=player.value
 position.value=ms
 if(video?.readyState)video.currentTime=Math.max(0,Math.min(ms,max-1))/1000
}
function tick(){
 const video=player.value
 if(!video||!playing.value)return
 if(video.currentTime*1000>=end.value||video.ended){
  seek(start.value)
  if(video.paused)void video.play().catch(pause)
 }
 position.value=video.currentTime*1000
 raf=requestAnimationFrame(tick)
}
async function play(){
 if(playing.value){pause();return}
 if(!player.value||!src.value||busy.value)return
 const turn=++playTurn
 error.value=''
 seek(position.value>=start.value&&position.value<end.value?position.value:start.value)
 player.value.playbackRate=speed.value
 try{await player.value.play();if(alive&&turn===playTurn){playing.value=true;tick()}}catch{if(turn===playTurn)error.value='无法预览，请检查浏览器的视频支持。'}
}
function change(edge:'start'|'end',event:Event){
 pause()
 const value=Number((event.target as HTMLInputElement).value)
 if(edge==='start')start.value=Math.min(end.value-100,value)
 else end.value=Math.max(start.value+100,value)
 ;(event.target as HTMLInputElement).value=String(edge==='start'?start.value:end.value)
 seek(edge==='start'?start.value:end.value-40)
}
function reset(){pause();start.value=0;end.value=max;speed.value=1;seek(0)}
watch(speed,v=>{if(player.value)player.value.playbackRate=v})
// Sample a small number of frames from the same private preview in the browser.
let sampler:HTMLVideoElement|undefined
function releaseSampler(){
 if(!sampler)return
 sampler.onseeked=sampler.onloadeddata=sampler.onerror=null
 sampler.removeAttribute('src')
 sampler.load()
 sampler=undefined
}
function draw(){
 const ctx=film.value?.getContext('2d')
 if(!ctx||sampler)return
 const video=sampler=document.createElement('video')
 video.muted=true
 video.playsInline=true
 video.preload='auto'
 let index=0
 const sample=()=>{video.currentTime=video.duration*(index+.5)/12}
 video.onloadeddata=sample
 video.onseeked=()=>{
  const side=Math.min(video.videoWidth,video.videoHeight)
  ctx.drawImage(video,(video.videoWidth-side)/2,(video.videoHeight-side)/2,side,side,index*96,0,96,96)
  if(++index===12)releaseSampler()
  else sample()
 }
 video.onerror=releaseSampler
 video.src=src.value!
}
async function save(){
 if(busy.value||props.locked||!frames.value)return
 pause();error.value='';busy.value=true;emit('busy',true)
 try{
  const result=await api<VideoJob>('/video-jobs/'+props.jobId+'/compose',{method:'POST',csrf:auth.csrfToken,body:{...cut.value,coverFrame:coverFrame.value||undefined,expectedAssetId:props.previous?.assetId}})
  if(alive)emit('saved',result)
 }catch(e){if(alive)error.value=e instanceof Error?e.message:'合成未确认，请刷新核对原任务。'}
 finally{busy.value=false;if(alive)emit('busy',false)}
}
onBeforeUnmount(()=>{
 alive=false;pause();releaseSampler()
 if(src.value)URL.revokeObjectURL(src.value)
 if(props.cuts)props.cuts[draftId]={start:start.value,end:end.value,speed:speed.value,position:position.value,coverMs:coverMs.value}
 controller.abort()
 if(busy.value)emit('busy',false)
})
</script>
<template>
 <section class="clip-maker" aria-label="剪辑实况图">
  <header><strong>剪辑实况图</strong><span>原片 {{time(max)}} · {{source.video.width}} × {{source.video.height}}</span></header>
  <div class="clip-stage">
   <video ref="player" :src="src" :style="{aspectRatio:w+'/'+h}" aria-label="剪辑预览" muted playsinline preload="auto" @loadedmetadata="seek(position)" @loadeddata="draw" @click="play" @error="error='原片预览不可用，请检查文件有效期。'"/>
   <button type="button" :disabled="busy||!src" @click="play">{{playing?'Ⅱ 暂停':'▶ 循环预览'}}</button>
  </div>
  <fieldset :disabled="busy">
   <div class="cut-head"><b>保留片段</b><span>{{time(start)}} – {{time(end)}}</span><button type="button" @click="reset">使用整段</button></div>
   <div class="timeline" @pointerdown="point" @pointermove="point">
    <canvas ref="film" width="1152" height="96" aria-hidden="true"/>
    <div class="cut-area" :style="{left:start/max*100+'%',right:(1-end/max)*100+'%'}"></div>
    <span v-if="frames" class="cover-mark" :style="{left:coverPosition/max*100+'%'}" aria-hidden="true"></span>
    <i :style="{left:position/max*100+'%'}"></i>
    <input type="range" aria-label="片段起点" :value="start" min="0" :max="max" step="1" @input="change('start',$event)">
    <input type="range" aria-label="片段终点" :value="end" min="0" :max="max" step="1" @input="change('end',$event)">
   </div>
   <div class="cut-times"><span>0s</span><span>拖动红色滑块选段，点画面条定位</span><span>{{time(max)}}</span></div>
   <label class="scrub">预览位置<input type="range" aria-label="预览位置" :value="position" :min="start" :max="end-1" step="1" @input="scrub"><output>{{time(position)}}</output></label>
   <div class="rates"><b>整体变速</b><button v-for="n in [0.5,0.75,1,1.25,1.5,2]" :key="n" type="button" :aria-pressed="speed===n" @click="speed=n">{{n}}×</button></div>
   <div class="cover-picker">
    <video ref="coverPreview" :src="src" :style="{aspectRatio:w+'/'+h}" aria-label="实况封面预览" muted playsinline preload="auto" @loadedmetadata="updateCover"/>
    <div>
     <b>实况封面</b>
     <span aria-live="polite">{{!frames?'请先调整片段':coverFrame?'成片第 '+(coverFrame+1)+' 帧 · '+coverTimeSeconds(coverFrame)+' 秒':'成片首帧 · 0 秒'}}</span>
     <div class="cover-controls">
      <button type="button" :disabled="!src||!frames" @click="chooseCurrent">使用当前帧</button>
      <button type="button" :disabled="!coverFrame" @click="chooseFrame(coverFrame-1)">上一帧</button>
      <button type="button" :disabled="coverFrame>=frames-1" @click="chooseFrame(coverFrame+1)">下一帧</button>
      <button type="button" :disabled="!coverFrame" @click="chooseFrame(0)">恢复首帧</button>
     </div>
    </div>
   </div>
  </fieldset>
  <footer><span v-if="frames">成片 <strong>{{(frames/24).toFixed(2)}} 秒</strong> · {{w}} × {{h}}</span><span v-else>请调整选段或速度，成片需在 1–12 秒内</span>
   <button class="confirm" type="button" :disabled="busy||locked||!frames" @click="save">{{busy?'正在合成…':'确认合成 Live 图'}}</button></footer>
  <small v-if="busy" role="status">正在处理已保存的原片，服务繁忙时会自动重试，不会重新生成。</small>
  <small v-else-if="previous">从原片重新裁剪，不消耗模型额度。旧作品保留，修改后请重新扫码分享。</small>
  <small v-else>仅处理当前原片，不消耗模型额度。确认后可扫码下载。</small>
  <p v-if="error" role="alert" class="data-error">{{error}}</p>
 </section>
</template>
<style scoped>
.clip-maker{background:var(--lg-surface);border:1px solid var(--lg-line);padding:16px;border-radius:14px;max-width:730px;margin:12px auto;color:var(--lg-text);font-size:13px}
header,.cut-head,.cut-times,.rates,footer{display:flex;align-items:center;gap:10px;flex-wrap:wrap}
header,.cut-times,footer{justify-content:space-between}
header strong{font-size:16px}
header span,.cut-times,small{color:var(--lg-muted);font-size:12px}
.clip-stage{position:relative;display:flex;align-items:center;justify-content:center;background:var(--lg-raised);border-radius:10px;margin:14px 0;overflow:hidden}
.clip-maker .clip-stage video{width:auto;max-width:100%;height:clamp(150px,29vh,334px);object-fit:cover;border-radius:0;margin:0;cursor:pointer}
.clip-stage button{position:absolute;bottom:10px;color:white;background:#191b28cf;border-radius:22px;padding:7px 16px}
button{cursor:pointer;background:none;border:none;font:inherit;color:inherit}
fieldset{border:0;min-width:0;margin:0;padding:0}
.cut-head span,.cut-times{font-variant-numeric:tabular-nums}
.cut-head button{margin-left:auto;color:var(--lg-accent)}
.timeline{position:relative;overflow:hidden;height:52px;margin:10px 0 5px;border-radius:7px;background:#363444}
.timeline canvas{width:100%;height:100%;opacity:.86}
.cut-area{position:absolute;inset:0;border:3px solid var(--lg-accent);box-shadow:0 0 0 900px #191828aa}
.timeline{cursor:crosshair;touch-action:none}
.scrub{display:flex;align-items:center;gap:8px;font-size:13px;margin-top:10px;font-variant-numeric:tabular-nums}
.scrub input[type=range]{flex:1;min-width:0;accent-color:var(--lg-accent);margin:0;padding:0;height:24px}
.timeline i{position:absolute;top:0;bottom:0;width:2px;background:var(--lg-surface)}
.timeline input[type=range]{appearance:none;position:absolute;inset:0;width:100%;margin:0;background:transparent;border:none;padding:0;pointer-events:none;height:100%;box-shadow:none}
.timeline input::-webkit-slider-thumb{appearance:none;width:16px;height:52px;background:linear-gradient(90deg,var(--lg-accent-fill) 43%,var(--lg-field) 43% 57%,var(--lg-accent-fill) 57%) center/100% 14px no-repeat var(--lg-accent-fill);border-radius:5px;cursor:ew-resize;pointer-events:auto}
.timeline input::-moz-range-thumb{height:50px;width:14px;background:var(--lg-accent-fill);border:0;cursor:ew-resize;pointer-events:auto}
.cover-mark{position:absolute;top:3px;bottom:3px;border-left:2px solid var(--lg-accent);pointer-events:none}
.cover-mark::before{content:'';position:absolute;left:-6px;border:5px solid transparent;border-top:8px solid var(--lg-accent)}
.cover-picker{display:flex;align-items:center;gap:14px;background:var(--lg-raised);border-radius:10px;padding:10px 12px;margin-bottom:12px}
.clip-maker .cover-picker video{height:70px;max-width:25%;width:auto;object-fit:cover;background:var(--lg-raised);border-radius:6px;margin:0}
.cover-picker span{display:inline-block;font-size:12px;font-variant-numeric:tabular-nums;margin-left:8px;color:var(--lg-secondary)}
.cover-controls{display:flex;gap:6px;flex-wrap:wrap;margin-top:8px}
.cover-controls button{padding:6px 10px;background:var(--lg-field);border:1px solid var(--lg-line);border-radius:6px}
.cover-controls button:first-child,.cover-controls button:enabled:hover{background:var(--lg-tint);border-color:var(--lg-accent);color:var(--lg-accent)}
.rates{margin:15px 0;gap:6px}
.rates b{margin-right:6px}
.rates button{flex:1;border:1px solid var(--lg-line);border-radius:7px;min-width:48px;min-height:33px}
.rates button[aria-pressed=true]{background:var(--lg-tint);border-color:var(--lg-accent);color:var(--lg-accent);font-weight:600}
footer{border-top:1px solid var(--lg-line);padding:12px 0 6px}
.confirm{border-radius:8px;background:var(--lg-accent-fill);color:white;padding:10px 18px;font-weight:600}
button:disabled{opacity:.5;cursor:default}
</style>

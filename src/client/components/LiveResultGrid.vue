<script setup lang="ts">
import DisplayPreview from './DisplayPreview.vue'
import {previewUrl} from '../services/preview'
import {computed,onBeforeUnmount,ref,watch} from 'vue'
import type {LiveTab} from '../pages/live/live-tab'
import {getVideo,terminalVideo,videoStatus,type VideoJob,type VideoBatchItem} from '../services/videos'
import {imageUrl} from '../services/business'
import {coverTimeSeconds} from '../../shared/live-cut'
import LiveClipButton from './LiveClipButton.vue'
import JobProgress from './JobProgress.vue'
import LiveProgress from './LiveProgress.vue'

const props=defineProps<{job:VideoJob;sheet:LiveTab;busy:boolean;waiting?:string}>()
const emit=defineEmits<{choose:[job:VideoJob,video?:HTMLVideoElement];saved:[job:VideoJob];busy:[value:boolean];selection:[jobs:VideoJob[]]}>()
const rows=computed(()=>[...props.job.batch??[]].sort((a,b)=>a.outputIndex-b.outputIndex))
const records=ref<Record<string,VideoJob>>({}),failed=ref<Record<string,boolean>>({})
const requests=new Set<string>(),controller=new AbortController()
const clock=ref(Date.now()),timer=setInterval(()=>clock.value=Date.now(),10000)
onBeforeUnmount(()=>{controller.abort();clearInterval(timer)})
// Only retrieve sibling details when the status changes. The runner polls the batch.
async function load(row:VideoBatchItem){
 if(requests.has(row.id))return
 requests.add(row.id)
 failed.value[row.id]=false
 try{
  const record=await getVideo(row.id,controller.signal)
  if(!controller.signal.aborted&&props.job.id!==row.id)records.value[row.id]=record
 }catch{failed.value[row.id]=true}
 finally{requests.delete(row.id)}
}
watch(()=>props.job,job=>{
 records.value[job.id]=job
 failed.value[job.id]=false
 for(const row of rows.value){
  const cached=records.value[row.id]
  if(!terminalVideo(row.status)||job.id===row.id||failed.value[row.id])continue
  if(cached?.status!==row.status||!!cached.editSource!==Boolean(row.needsEdit)||row.outputAssetId&&row.outputAssetId!==cached.output?.assetId)void load(row)
 }
},{immediate:true})
function output(id:string){
 const job=records.value[id],file=job?.output??job?.editSource
 return file&&file.expiresAt>clock.value?file:undefined
}
const done=computed(()=>rows.value.filter(row=>row.status==='succeeded').length)
const android=computed(()=>props.job.input.creationSettings?.targets==='android')
const available=computed(()=>rows.value.filter(row=>row.status==='succeeded'&&!row.needsEdit&&records.value[row.id]?.output&&output(row.id)
 &&(android.value||['avc1','avc3','h264'].includes(output(row.id)!.video.codec))).map(row=>row.id))
const chosen=computed(()=>available.value.filter(id=>!props.sheet.excluded.includes(id)))
watch(chosen,ids=>emit('selection',ids.map(id=>records.value[id])),{immediate:true})
// As soon as one video is ready, put its actions beside the QR button.
watch(available,ids=>{
 if(ids.length&&!props.busy&&!terminalVideo(props.job.status))choose(ids[0])
},{flush:'post'})
const activeCount=computed(()=>rows.value.filter(r=>!terminalVideo(r.status)).length)
const batchProgress=computed(()=>Math.round(rows.value.reduce((n,r)=>n+(terminalVideo(r.status)?100:r.progress||0),0)/rows.value.length))
function choose(id:string,video?:HTMLVideoElement){
 if(!props.busy&&records.value[id])emit('choose',records.value[id],video)
}
function play(event:Event,id:string){
 const video=event.target as HTMLVideoElement
 video.closest('.tiles')?.querySelectorAll('video').forEach(v=>{if(v!==video)v.pause()})
 choose(id,video)
}
function updated(job:VideoJob){
 records.value[job.id]=job
 emit('saved',job)
}
function expiry(id:string){
 return new Date(output(id)!.expiresAt).toLocaleString('zh-CN',{month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit'})
}
function toggle(id:string){
 props.sheet.excluded=chosen.value.includes(id)?[...props.sheet.excluded,id]:props.sheet.excluded.filter(key=>key!==id)
}
function state(row:VideoBatchItem){
 if(!terminalVideo(row.status))return row.status==='queued'?'等待生成':row.status==='saving'?'正在保存':'生成中'
 if(failed.value[row.id])return '读取失败'
 if(row.status!=='succeeded')return videoStatus[row.status]??'未完成'
 if(!records.value[row.id])return '正在加载'
 if(!output(row.id))return '文件已过期'
 return row.needsEdit?'待剪辑':'已完成'
}
</script>
<template>
 <section class="batch" aria-label="本批生成结果">
  <header><strong role="status">已生成 {{done}} / {{rows.length}} 张</strong>
   <button type="button" class="text-button" :disabled="!available.length" @click="sheet.excluded=chosen.length===available.length?[...available]:[]">{{available.length&&chosen.length===available.length?'取消全选':'全选可用结果'}}</button>
  </header>
  <JobProgress v-if="activeCount" :label="waiting||'本批处理进度'" :waiting="!!waiting"  :count="'已生成 '+done+' / '+rows.length+' 张'" :percent="batchProgress||undefined"/>
  <div class="tiles" :class="{three:rows.length===3}">
   <article v-for="row in rows" :key="row.id" :class="{current:job.id===row.id}">
    <div class="frame">
     <video v-if="output(row.id)" :src="imageUrl(output(row.id)!.assetId)" :poster="row.sourceAssetId?previewUrl(imageUrl(row.sourceAssetId)):undefined" @play="play($event,row.id)" controls playsinline muted preload="none" :aria-label="'第 '+(row.outputIndex+1)+' 张视频'"/>
     <template v-else>
      <DisplayPreview decoding="async" loading="lazy" v-if="row.sourceAssetId&&!terminalVideo(row.status)" :src="previewUrl(imageUrl(row.sourceAssetId))" alt=""/>
      <LiveProgress v-if="!terminalVideo(row.status)" compact :status="row.status" :progress="row.progress"/>
      <span v-else class="tile-status">{{state(row)}}</span>
     </template>
     <span class="number">第 {{row.outputIndex+1}} 张</span>
     <label v-if="available.includes(row.id)" title="勾选后加入扫码清单">
      <input type="checkbox" :aria-label="'选择第 '+(row.outputIndex+1)+' 张 Live 图'" :checked="chosen.includes(row.id)" @change="toggle(row.id)">
     </label>
    </div>
    <footer v-if="terminalVideo(row.status)">
     <div v-if="terminalVideo(row.status)" class="line">
      <button v-if="records[row.id]" type="button" :aria-pressed="job.id===row.id" :disabled="busy" @click="choose(row.id,($event.currentTarget as HTMLElement).closest('article')?.querySelector('video')??undefined)">{{job.id===row.id?'当前操作':'设为当前'}}</button>
      <span>{{state(row)}}</span>
     </div>
     <template v-if="output(row.id)">
      <span>{{Number(output(row.id)!.video.duration.toFixed(2))}} 秒 · {{output(row.id)!.video.width}} × {{output(row.id)!.video.height}}</span>
      <small v-if="records[row.id]?.output?.cut">封面 {{records[row.id].output?.coverFrame?coverTimeSeconds(records[row.id].output!.coverFrame!)+' 秒':'首帧'}}</small>
      <small>有效至 {{expiry(row.id)}}</small>
      <div class="line">
       <LiveClipButton :job="records[row.id]" :cuts="sheet.cuts" :disabled="busy" @busy="emit('busy',$event)" @saved="updated"/>
       <a v-if="records[row.id].output" :href="imageUrl(output(row.id)!.assetId)" download>下载</a>
      </div>
     </template>
     <button v-if="failed[row.id]" type="button" class="text-button" @click="load(row)">重新读取</button>
     <small v-else-if="records[row.id]?.errorCode&&terminalVideo(row.status)">{{records[row.id].errorCode}}</small>
    </footer>
   </article>
  </div>
 </section>
</template>
<style scoped>
.batch{margin-bottom:14px;font-size:14px;min-width:0}
header,.line{display:flex;align-items:center;justify-content:space-between;gap:6px;flex-wrap:wrap}
.batch{container-type:inline-size}
.tiles{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:12px;margin:12px 0}
.tiles.three{grid-template-columns:repeat(3,minmax(0,1fr))}
@container(max-width:580px){.tiles{grid-template-columns:repeat(3,minmax(0,1fr))}}
@container(max-width:430px){.tiles,.tiles.three{grid-template-columns:repeat(2,minmax(0,1fr))}}
@container(max-width:290px){.tiles,.tiles.three{grid-template-columns:1fr}}
.overall{margin-top:10px;height:5px;border-radius:5px;background:var(--lg-raised);overflow:hidden}
.overall span{display:block;height:100%;border-radius:5px;background:linear-gradient(90deg,var(--lg-accent-fill),var(--lg-accent-fill));transition:width .6s}
.number{position:absolute;pointer-events:none;top:9px;left:8px;background:#23212cb3;color:white;font-size:11px;padding:3px 7px;border-radius:6px}
article{align-self:start;border:1px solid var(--lg-line);border-radius:12px;overflow:hidden;min-width:0}
.frame{aspect-ratio:3/4;position:relative;background:var(--lg-raised)}
.frame video,.frame img{display:block;width:100%;height:100%;object-fit:cover;background:var(--lg-raised)}
.frame img{opacity:.34;object-fit:cover}
.frame label{position:absolute;top:8px;right:8px;display:flex;padding:5px;border-radius:10px;background:var(--lg-surface);cursor:pointer;box-shadow:0 1px 6px #20203030;margin:0}
.frame input{width:19px;height:19px;accent-color:var(--lg-accent);margin:0;cursor:pointer}
.frame > .tile-status{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;gap:10px;font-weight:600;background:color-mix(in srgb,var(--lg-surface) 26%,transparent)}
.frame video:fullscreen{object-fit:contain;background:#111}
footer{display:grid;gap:6px;padding:9px 10px;font-size:12px;overflow-wrap:anywhere;color:var(--lg-secondary)}
.line button,.line a,footer :deep(.clip-action){font-size:12px;min-height:25px;cursor:pointer}
.line button{padding:2px 5px;border-radius:6px;border:1px solid var(--lg-line);background:var(--lg-field);color:var(--lg-secondary)}
.line button[aria-pressed=true]{color:var(--lg-accent);background:var(--lg-tint);border-color:var(--lg-edge)}
.line a{color:var(--lg-accent);line-height:25px}
.current footer{background:var(--lg-surface)}
small{display:block;color:var(--lg-muted);line-height:1.4;font-size:11px}
</style>

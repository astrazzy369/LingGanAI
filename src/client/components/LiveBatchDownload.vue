<script setup lang="ts">
import {previewUrl} from '../services/preview'
import {computed,onBeforeUnmount,ref} from 'vue'
import MobileShareButton from './MobileShareButton.vue'
import {listVideos,type VideoJob} from '../services/videos'
import {imageUrl} from '../services/business'

const dialog=ref<HTMLDialogElement>(),loading=ref(false),error=ref('')
const items=ref<VideoJob[]>([]),chosen=ref<string[]>([]),nextOffset=ref<number|null>(0)
const controller=new AbortController()
const selected=computed(()=>chosen.value.map(id=>items.value.find(item=>item.id===id)!).filter(Boolean))
let alive=true
const eligible=(job:VideoJob)=>job.kind==='live'&&job.status==='succeeded'&&job.input.creationSettings?.targets!=='android'
 &&job.output&&job.output.expiresAt>Date.now()&&['avc1','avc3','h264'].includes(job.output.video.codec)

async function load(reset=false){
 if(loading.value)return
 loading.value=true;error.value=''
 try{
  const result=await listVideos(undefined,controller.signal,reset?0:nextOffset.value??0)
  if(!alive)return
  const videos=result.items.filter(eligible)
  items.value=reset?videos:[...items.value,...videos.filter(video=>!items.value.some(item=>item.id===video.id))]
  nextOffset.value=result.nextOffset
  if(reset)chosen.value=[]
 }catch(e){if(alive)error.value=e instanceof Error?e.message:'读取视频失败'}
 finally{if(alive)loading.value=false}
}
function toggle(id:string){
 chosen.value=chosen.value.includes(id)?chosen.value.filter(value=>value!==id):[...chosen.value,id]
}
async function show(){
 dialog.value?.showModal()
 if(!items.value.length)await load(true)
}
onBeforeUnmount(()=>{alive=false;controller.abort()})
</script>

<template>
 <section class="live-batch-download" aria-label="iPhone 批量保存">
  <h3>跨任务保存</h3>
  <p class="data-help">从不同任务选择最多 9 张 iPhone 实况图。</p>
  <button type="button" class="secondary-button" @click="show">从历史记录选择</button>
  <Teleport to="body">
   <dialog ref="dialog" aria-label="从历史记录选择 Live 图">
    <header><strong>选择历史 Live 图</strong><button type="button" class="secondary-button" @click="dialog?.close()">关闭</button></header>
   <div class="data-actions"><button type="button" class="text-button" :disabled="loading" @click="load(true)">刷新视频列表</button><span>已选 {{chosen.length}} / 9 张</span></div>
   <p v-if="!items.length&&!loading" class="data-help">当前列表没有可用的 iPhone Live 视频，可以加载更早记录。</p>
   <div class="batch-candidates">
    <label v-for="item in items" :key="item.id" class="batch-candidate">
     <input type="checkbox" :aria-label="'选择视频 '+item.id" :checked="chosen.includes(item.id)" :disabled="(!chosen.includes(item.id)&&chosen.length>=9)" @change="toggle(item.id)">
     <video v-if="item.output" :src="imageUrl(item.output.assetId)" :poster="previewUrl(imageUrl(item.sourceAssetId))" preload="none" muted playsinline aria-hidden="true"/>
     <span><strong v-if="chosen.includes(item.id)">第 {{chosen.indexOf(item.id)+1}} 张 · </strong>{{new Date(item.createdAt).toLocaleString()}}<br>{{item.output?.video.duration}} 秒 · {{item.id.slice(0,8)}}</span>
    </label>
   </div>
   <button v-if="nextOffset!==null" class="text-button" :disabled="loading" @click="load()">{{loading?'正在加载':'加载更早视频'}}</button>
   <p v-if="selected.length" class="data-help">将按选择顺序保存 {{selected.length}} 张。</p>
   <MobileShareButton :disabled="loading" media="video" :asset-ids="selected.map(item=>item.output!.assetId)" :shortcut-video-job-ids="chosen"/>
   <p v-if="error" class="data-error" role="alert">{{error}}</p>
   </dialog>
  </Teleport>
 </section>
</template>

<style scoped>
.live-batch-download{margin-top:24px;padding-top:20px;border-top:1px solid var(--line,var(--lg-line))}
.batch-candidates{display:grid;grid-template-columns:repeat(auto-fit,minmax(230px,1fr));gap:12px;margin:12px 0}
.batch-candidate{display:flex;align-items:center;gap:10px;padding:12px;border:1px solid var(--line,var(--lg-line));border-radius:12px;font-size:14px}
.batch-candidate video{width:52px;height:64px;object-fit:contain;background:#181c24;border-radius:6px}
dialog{width:min(780px,90vw);padding:22px;border:0;border-radius:14px;color:var(--lg-text);max-height:80vh}
dialog::backdrop{background:#22243c66}
header{display:flex;align-items:center;justify-content:space-between}
.batch-candidate input{accent-color:var(--lg-accent)}
</style>

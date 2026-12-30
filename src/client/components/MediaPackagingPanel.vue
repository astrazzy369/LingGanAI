<script setup lang="ts">
import MobileShareButton from './MobileShareButton.vue'
import {computed,onMounted,onBeforeUnmount,ref,watch} from 'vue'
import {api} from '../services/auth'
import {useAuthStore} from '../stores/auth'
import DownloadLinks from './DownloadLinks.vue'
import PhotoSyncInbox from './PhotoSyncInbox.vue'
import {imageUrl} from '../services/business'
interface MediaJob{id:string;status:string;attempts:number;errorCode:string|null;expiresAt:number;result:null|{pairId:string;stillTime:number;expiresAt:number;coverAssetId:string;movAssetId?:string;zipAssetId?:string;motionAssetId?:string;mp4AssetId?:string;validationStatus?:string;durationMs?:number;files?:Array<{id:string;filename:string;bytes:number}>}}
const props=withDefaults(defineProps<{videoJobId:string;disabled:boolean;primaryShare?:boolean;target?:'ios'|'android';cover?:{mode:'source_image'|'video_frame';timestampMs:number};fallbackImageId?:string;fallbackVideoId?:string}>(),{target:'ios'})
const emit=defineEmits<{busy:[value:boolean];state:[value:string];androidFiles:[ids:string[]]}>(),auth=useAuthStore(),job=ref<MediaJob>(),busy=ref(false),loading=ref(true),error=ref(''),now=ref(Date.now())
watch(()=>job.value?.status,value=>emit('state',value??''))
const expired=computed(()=>!!job.value&&Math.min(job.value.expiresAt,job.value.result?.expiresAt??Infinity)<=now.value)
let alive=true,readTurn=0,timer:ReturnType<typeof setInterval>|undefined,controller=new AbortController()
const android=computed(()=>props.target==='android'),endpoint=computed(()=>android.value?'/motion-jobs':'/media-jobs')
const androidFiles=computed(()=>{
 const current=job.value,outputs=current?.result
 return android.value&&current?.status==='succeeded'&&!expired.value&&outputs?.motionAssetId&&outputs.mp4AssetId
  ?[outputs.motionAssetId,outputs.mp4AssetId,outputs.coverAssetId]:[]
})
watch(androidFiles,ids=>{if(android.value)emit('androidFiles',ids)})
const labels:Record<string,string>={queued:'等待媒体处理',processing:'正在处理视频与封面',succeeded:'配对文件已生成',failed:'媒体封装失败',cancelled:'媒体封装已停止'}
async function refresh(){if(!alive||busy.value)return;const turn=++readTurn;try{const data=await api<{items:MediaJob[]}>(endpoint.value+'?videoJobId='+encodeURIComponent(props.videoJobId),{signal:controller.signal});if(alive&&turn===readTurn){job.value=data.items[0];error.value=''}}catch(e){if(alive&&turn===readTurn&&!(e instanceof Error&&e.name==='AbortError'))error.value=e instanceof Error?e.message:'无法读取封装记录'}finally{if(alive&&turn===readTurn)loading.value=false}}
async function act(action:'create'|'cancel'|'retry'|'dispatch'){
 if(busy.value||props.disabled)return;readTurn++;busy.value=true;emit('busy',true);error.value=''
 try{const data=await api<MediaJob>(action==='create'?endpoint.value:endpoint.value+'/'+job.value!.id+'/'+action,{method:'POST',csrf:auth.csrfToken,body:action==='create'?{videoJobId:props.videoJobId,idempotencyKey:crypto.randomUUID(),...(props.cover?{cover:props.cover}:{})}:action==='retry'&&props.cover?{cover:props.cover}:{}});if(alive)job.value=data}catch(e){if(alive)error.value=(e instanceof Error?e.message:'操作未确认')+'。可刷新原封装记录。'}finally{if(alive){busy.value=false;emit('busy',false)}}
}
onMounted(async()=>{await refresh();if(alive)timer=setInterval(()=>{now.value=Date.now();if(!busy.value&&['queued','processing'].includes(job.value?.status??''))void refresh()},3000)})
onBeforeUnmount(()=>{alive=false;controller.abort();clearInterval(timer);emit('busy',false)})
</script>
<template>
 <section class="media-packaging" :aria-label="android?'Android Motion Photo封装':'JPEG与MOV配对封装'">
  <h3>{{android?'Android Motion Photo 与独立 MP4':'iPhone JPEG／MOV 配对文件'}}</h3>
  <p class="data-help">{{android?'动态照片也提供普通 JPEG 和独立 MP4。':'用 iPhone 扫码下载配对 ZIP，解压后将同名 JPEG 和 MOV 一起导入 PhotoSync。'}}</p>
  <div class="data-actions">
   <button v-if="!job" class="primary" :disabled="disabled||busy||loading" @click="act('create')">{{android?'生成Android动态照片':'生成封面与配对文件'}}</button>
   <button class="secondary-button" :disabled="busy" @click="refresh">{{android?'刷新Android封装记录':'刷新配对封装记录'}}</button>
   <button v-if="job?.status==='queued'&&job.errorCode&&!expired" class="secondary-button" :disabled="disabled||busy" @click="act('dispatch')">继续原封装</button>
   <button v-if="job&&['queued','processing'].includes(job.status)" class="text-button" :disabled="disabled||busy" @click="act('cancel')">{{android?'停止Android封装':'停止本地封装'}}</button>
   <button v-if="job?.status==='failed'&&!expired" class="secondary-button" :disabled="disabled||busy" @click="act('retry')">{{android?'重试Android封装':'重试媒体封装'}}</button>
  </div>
  <p v-if="error" role="alert" class="data-error">{{error}}</p>
  <template v-if="job">
   <p role="status">{{expired?'文件已到期':android&&job.status==='succeeded'?'Android文件已生成':labels[job.status]??job.status}} · 尝试{{job.attempts}}次</p>
   <p v-if="job.errorCode" class="data-help">{{job.errorCode==='LIVE_COVER_UNAVAILABLE'?'原图封面不可用，可选择视频帧重试。':job.errorCode}}</p>
  </template>
  <div v-if="job?.status==='failed'&&!expired&&fallbackVideoId" class="data-actions">
   <a v-if="fallbackImageId" class="secondary-button" :href="'/api/v1/assets/'+fallbackImageId+'/download'" download>下载原图</a>
   <a class="secondary-button" :href="'/api/v1/assets/'+fallbackVideoId+'/download'" download>下载普通 MP4</a>
  </div>
  <div v-if="job?.status==='succeeded'&&job.result&&!expired" class="paired-result">
   <img :src="imageUrl(job.result.coverAssetId)" :alt="android?'Android普通JPEG封面':'视频生成的JPEG封面'">
   <p v-if="job.result.validationStatus==='passed'" class="data-help">格式验证通过 · 真机图库未验证 · {{(job.result.durationMs??0)/1000}} 秒</p>
   <p class="data-help">封面 {{job.result.stillTime}} 秒 · 有效至 {{new Date(job.result.expiresAt).toLocaleString()}} · 剩余 {{Math.ceil((job.result.expiresAt-now)/60000)}} 分钟</p>
   <ul v-if="job.result.files?.length" class="data-help">
    <li v-for="file in job.result.files" :key="file.id">{{file.filename}} · {{(file.bytes/1024).toFixed(1)}} KiB</li>
   </ul>
   <div class="data-actions">
    <a class="secondary-button" :href="'/api/v1/assets/'+job.result.coverAssetId+'/download'" download>下载JPEG封面</a>
    <template v-if="android">
     <a class="secondary-button" :href="'/api/v1/assets/'+job.result.mp4AssetId+'/download'" download>下载Android独立MP4</a>
     <a class="primary" :href="'/api/v1/assets/'+job.result.motionAssetId+'/download'" download>下载Android动态照片</a>
    </template>
    <template v-else>
     <a class="secondary-button" :href="'/api/v1/assets/'+job.result.movAssetId+'/download'" download>下载配对MOV</a>
     <a class="primary" :href="'/api/v1/assets/'+job.result.zipAssetId+'/download'" download>下载JPEG/MOV配对ZIP</a>
    </template>
   </div>
   <MobileShareButton v-if="!primaryShare&&androidFiles.length" :asset-ids="androidFiles" :disabled="busy||disabled" media="android"/>
   <DownloadLinks v-else-if="job.result.zipAssetId" :asset-ids="[job.result.zipAssetId]" :disabled="busy||disabled" media="pair"/>
   <PhotoSyncInbox v-if="!android&&job.result.movAssetId" :key="job.id" :media-job-id="job.id" :disabled="busy||disabled"/>
  </div>
 </section>
</template>
<style scoped>.media-packaging{margin:20px 0;padding-top:16px;border-top:1px solid var(--line,var(--lg-line));overflow-wrap:anywhere}.paired-result img{display:block;max-width:100%;max-height:420px;border-radius:12px}</style>

<script setup lang="ts">
import DisplayPreview from '../../components/DisplayPreview.vue'
import RollingProgress from '../../components/RollingProgress.vue'
import {previewUrl} from '../../services/preview'
import {jobs,activeJob,trackTicket,progressLabel,type Ticket} from '../../services/studio-jobs'
import JobProgress from '../../components/JobProgress.vue'
import MobileShareButton from '../../components/MobileShareButton.vue'
import {defineAsyncComponent,computed,onMounted,onBeforeUnmount,ref,watch} from 'vue'
import StudioIcon from '../../components/StudioIcon.vue'
const LocationPicker=defineAsyncComponent(()=>import('./LocationPicker.vue'))
const ImageProvenancePanel=defineAsyncComponent(()=>import('../../components/ImageProvenancePanel.vue'))
import NotificationWashPreview from '../../components/NotificationWashPreview.vue'
import {api} from '../../services/auth'
import {uploadImage,imageUrl,type Asset} from '../../services/business'
import {useAuthStore} from '../../stores/auth'
const WashLibrary=defineAsyncComponent(()=>import('./WashLibrary.vue'))
import WashBadge from '../../components/WashBadge.vue'
import {isWashedImage,defaultWashSettings,washModels,parseWashSettings,type WashSettings,type WashBatch,type WashItem} from '../../../shared/photo-wash'
const mode=ref<'wash'|'detection'>('wash'),detecting=ref(false)
const auth=useAuthStore(),owner=auth.user?.id,settings=ref<WashSettings>(structuredClone(defaultWashSettings)),sources=ref<Asset[]>([]),selected=ref<string[]>([]),batch=ref<WashBatch|null>(null),history=ref<WashBatch[]>([])
const error=ref(''),notice=ref(''),uploading=ref(false),working=ref(false),pause=ref(false),libraryOpen=ref(false),preview=ref<HTMLDialogElement>(),previewId=ref('')
const filesInput=ref<HTMLInputElement>(),folderInput=ref<HTMLInputElement>()
const mapOpen=ref(false),historyDialog=ref<HTMLDialogElement>(),dragging=ref(false)
const resultFilter=ref('all'),uploadStep=ref(''),previewOutput=ref(false)
const statusNames={pending:'待处理',success:'成功',skipped:'跳过',failed:'失败'}
const counts=computed(()=>Object.fromEntries(Object.keys(statusNames).map(k=>[k,batch.value?.items.filter(i=>i.status===k).length??0])))
const results=computed(()=>batch.value?.items.filter(i=>resultFilter.value==='all'||i.status===resultFilter.value)??[])
const gpsMode=computed(()=>settings.value.location?'set':settings.value.gpsMode)
function setGPS(mode:'preserve'|'clear'){
 settings.value.location=null;settings.value.gpsMode=mode
}
function confirmPlace(location:WashSettings['location']){
 if(!locked.value&&!batch.value)settings.value.location=location
 mapOpen.value=false
}
const outputOf=(item:WashItem)=>item.status==='success'?item.outputId:undefined
const washedIds=computed(()=>batch.value?.items.flatMap(item=>outputOf(item)??[])??[])
const previewList=computed(()=>batch.value?batch.value.items.map(i=>({id:i.sourceId,name:i.name,output:outputOf(i)})):sources.value.map(i=>({id:i.id,name:i.filename,output:undefined})))
const position=computed(()=>previewList.value.findIndex(i=>i.id===previewId.value))
const slide=computed(()=>previewList.value[position.value])
function navigate(by:number){
 const list=previewList.value
 if(list.length)previewId.value=list[(position.value+by+list.length)%list.length].id
}
function onDrop(event:DragEvent){
 dragging.value=false
 if(!locked.value&&!batch.value&&event.dataTransfer)void importFiles(Array.from(event.dataTransfer.files))
}
const latestWash=computed(()=>jobs.value.find(j=>j.kind==='wash'&&j.resultId===batch.value?.id))
const ticket=computed(()=>latestWash.value&&activeJob(latestWash.value)?latestWash.value:undefined)
const running=computed(()=>!!ticket.value)
watch(latestWash,async(row,previous)=>{
 const id=batch.value?.id
 if(!id||!current()||(!row&&previous?.resultId!==id))return
 if(row&&previous&&row.id===previous.id&&row.done===previous.done&&row.failed===previous.failed&&row.state===previous.state)return
 try{
  const fresh=await api<WashBatch>('/photo-wash/'+id)
  if(!current()||id!==batch.value?.id||fresh.version<batch.value.version)return
  batch.value=fresh
  if((!row||!activeJob(row))&&!ticket.value){
   pause.value=false
   if(row?.error){error.value=row.error;notice.value='';refreshPrice()}
   else notice.value=pending.value?'已停止，可继续剩余图片':'本批处理结束，请查看逐张结果'
   void refreshHistory()
  }
 }catch(e){if(current())error.value=message(e)}
})
const selectedSize=computed(()=>sources.value.filter(a=>selected.value.includes(a.id)).reduce((n,a)=>n+a.size,0)),locked=computed(()=>uploading.value||running.value||working.value||detecting.value),pending=computed(()=>batch.value?.items.filter(i=>i.status==='pending').length??0)
const prefKey='linggan.photo-wash.settings.'+owner
let alive=true,requestKey='',requestIdentity=''
const current=()=>alive&&auth.user?.id===owner
const message=(e:unknown)=>e instanceof Error?e.message:'请求未完成，请重试'
watch(settings,value=>{if(current())try{localStorage.setItem(prefKey,JSON.stringify(value))}catch{}},{deep:true})
watch(selected,()=>{requestKey='';notice.value=''}, {deep:true})
const priceFailed=ref(false),unit=ref<number>()
const spent=computed(()=>batch.value?.items.reduce((n,i)=>n+(i.charged??0),0)??0)
const priceLabel=(n:number)=>unit.value===undefined?' · 正在读取设置':' · '+n+' 张'
async function loadPrice(){
 try{
  const rules=await api<{action:string;amount:number}[]>('/points/costs')
  if(current()){unit.value=rules.find(r=>r.action==='photo_wash')?.amount;priceFailed.value=unit.value===undefined}
 }catch{if(current()){unit.value=undefined;priceFailed.value=true}}
}
const refreshPrice=()=>{void loadPrice()}
onMounted(async()=>{
 if(!auth.canOpen('/app/tools/photo-wash')){mode.value='detection';return}
 window.addEventListener('focus',refreshPrice)
 refreshPrice()
 try{const saved=localStorage.getItem(prefKey);if(saved){settings.value=parseWashSettings(JSON.parse(saved))}}catch{}
 await refreshHistory()
 const id=new URLSearchParams(location.search).get('batch')
 if(id&&/^wash-[a-f0-9-]{36}$/.test(id)&&current()&&!batch.value)await restore({id})
})
onBeforeUnmount(()=>{window.removeEventListener('focus',refreshPrice);alive=false;pause.value=true})
const locationTimeoutMs=ref(10000)
async function refreshHistory(){try{const r=await api<{items:WashBatch[];locationTimeoutMs?:number}>('/photo-wash');if(current()){history.value=r.items;locationTimeoutMs.value=r.locationTimeoutMs??10000}}catch(e){if(current())error.value=message(e)}}
function add(asset:Asset){if(!sources.value.some(a=>a.id===asset.id))sources.value.push(asset);if(!selected.value.includes(asset.id))selected.value.push(asset.id)}
function upload(event:Event){
 const el=event.target as HTMLInputElement,files=Array.from(el.files??[]);el.value=''
 void importFiles(files)
}
async function importFiles(input:File[]){
 if(locked.value||batch.value||!input.length)return
 error.value='';notice.value=''
 const files=input.filter(f=>['image/jpeg','image/png','image/webp'].includes(f.type)&&f.size>0&&f.size<=8*1048576)
 const skipped=input.length-files.length
 if(!files.length){error.value='请选择 8 MB 以内的 JPG、PNG 或 WebP 图片';return}
 if(files.length+sources.value.length>100){error.value='每批最多导入100张图片';return}
 if(files.reduce((sum,f)=>sum+f.size,0)+sources.value.reduce((n,a)=>n+a.size,0)>32*1024*1024){error.value='每批原图合计不超过32MB，请拆分批次';return}
 uploading.value=true
 try{
  for(const [index,file] of files.entries()){
   if(!current())break
   uploadStep.value=(index+1)+' / '+files.length
   const asset=await uploadImage(file,'reference_original',auth.csrfToken)
   if(current())add(asset)
  }
  if(skipped)notice.value='已跳过 '+skipped+' 个格式不支持、空白或超过 8 MB 的文件'
 }catch(e){if(current())error.value=message(e)}finally{uploading.value=false;uploadStep.value=''}
}
function openLibrary(){
 if(!locked.value&&!batch.value)libraryOpen.value=true
}
function applySelection(assets:Asset[],ids:string[]){
 if(locked.value||batch.value)return
 sources.value=assets
 selected.value=ids
 error.value=''
 libraryOpen.value=false
}
async function restore(row:Pick<WashBatch,'id'>){
 if(locked.value)return
 working.value=true;error.value=''
 try{const fresh=await api<WashBatch>('/photo-wash/'+row.id);if(!current())return;resultFilter.value='all';mode.value='wash';batch.value=fresh;settings.value=structuredClone(fresh.settings);sources.value=await Promise.all(fresh.items.map(i=>api<Asset>('/assets/'+encodeURIComponent(i.sourceId)).catch(()=>({id:i.sourceId,filename:i.name,available:false,size:0} as Asset))));selected.value=fresh.items.map(i=>i.sourceId);notice.value=pending.value?'已恢复批次，可继续处理剩余图片':'已恢复批次，处理参数已锁定'}catch(e){error.value=message(e)}finally{working.value=false;refreshPrice()}
}
async function start(){
 if(locked.value)return
 error.value='';notice.value='';working.value=true
 try{
  const snapshot=parseWashSettings(JSON.parse(JSON.stringify(settings.value)))
  const identity=JSON.stringify({assetIds:selected.value,settings:snapshot});if(identity!==requestIdentity){requestKey='';requestIdentity=identity}
  requestKey||=crypto.randomUUID();const saved=await api<WashBatch>('/photo-wash',{method:'POST',csrf:auth.csrfToken,body:{expectedPoints:unit.value,background:true,assetIds:selected.value,settings:snapshot,idempotencyKey:requestKey}})
  if(!current())return;batch.value=saved;settings.value=structuredClone(snapshot);trackTicket();notice.value='已提交，可离开页面，进度见任务队列';void refreshHistory()
 }catch(e){if(current())error.value=message(e);return}finally{working.value=false;refreshPrice()}
}
async function run(){
 if(locked.value||!batch.value)return
 working.value=true;error.value=''
 try{
  const data=await api<WashBatch>('/photo-wash/'+batch.value.id+'/queue',{method:'POST',csrf:auth.csrfToken,body:{expectedPoints:unit.value,expectedVersion:batch.value.version,queueKey:crypto.randomUUID()}})
  if(current()){batch.value=data;trackTicket();notice.value='已提交，进度见任务队列'}
 }catch(e){error.value=message(e)}finally{working.value=false;refreshPrice()}
}
async function stopWash(){
 const row=ticket.value
 if(!row||pause.value)return
 pause.value=true
 try{
  const item=await api<Ticket>('/jobs/'+row.id+(row.state==='queued'?'/cancel':'/stop'),{method:'POST',csrf:auth.csrfToken,body:{}})
  if(current())trackTicket(item)
 }catch(e){error.value=message(e);pause.value=false}
}
async function retry(){if(locked.value||!batch.value)return;working.value=true;try{batch.value=await api<WashBatch>('/photo-wash/'+batch.value.id+'/retry',{method:'POST',csrf:auth.csrfToken,body:{expectedPoints:unit.value,background:true,expectedVersion:batch.value.version}});trackTicket()}catch(e){error.value=message(e);return}finally{working.value=false;refreshPrice()}}
function revealOptions(e:Event){
 const element=e.currentTarget as HTMLDetailsElement
 if(element.open)element.parentElement!.scrollTop=element.parentElement!.scrollHeight
}
function resetSettings(){settings.value=structuredClone(defaultWashSettings)}
function reset(){if(locked.value)return;resultFilter.value="all";batch.value=null;sources.value=[];selected.value=[];requestKey='';notice.value='';error.value=''}
function show(id:string,output=false){previewOutput.value=output;previewId.value=id;preview.value?.showModal()}
function csv(){if(!batch.value)return;const quote=(v:unknown)=>'"'+String(v??'').replace(/"/g,'""').replace(/^[=+@-]/,"'$&")+'"';const rows=[['原文件','输出文件','状态','拍摄时间','转换','说明'],...batch.value.items.map(i=>[i.name,outputOf(i)?i.filename:'',i.status,i.capturedAt,!outputOf(i)?'':i.converted?'是':'否',i.message])];const url=URL.createObjectURL(new Blob(['\ufeff'+rows.map(r=>r.map(quote).join(',')).join('\r\n')],{type:'text/csv;charset=utf-8'}));const a=document.createElement('a');a.href=url;a.download='批量洗图明细.csv';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000)}
</script>
<template>
 <section class="wash">
  <header class="top">
   <div><h1>批量洗图</h1><p>{{mode==='detection'?'查看图片来源信号，保留原图':'批量整理照片信息，原图保留不变'}}</p></div>
   <nav class="segments"><button v-for="(name,k) in {wash:'图片处理',detection:'来源检测'}" :key="k" :aria-pressed="mode===k" :disabled="locked" @click="(k==='detection'?auth.user?.modules?.includes('provenance'):auth.canOpen('/app/tools/photo-wash'))?mode=k:auth.denied()">{{name}}</button></nav>
   <div class="tools"><button :disabled="locked" @click="auth.allow('/app/tools/photo-wash')&&historyDialog?.showModal()"><StudioIcon name="history"/>{{mode==='detection'?'洗图批次':'最近批次'}}</button><button class="dark" :disabled="locked" @click="reset">＋ 新建批次</button></div>
  </header>
  <NotificationWashPreview v-if="auth.canOpen('/app/tools/photo-wash')" :locked="locked" @restore="restore"/>
  <p v-if="error||notice" class="feedback" :role="error?'alert':'status'">{{error||notice}}</p>
  <div class="desk" :class="{detect:mode==='detection'}">
   <section class="work">
    <div v-if="!batch||mode==='detection'" class="wash-panel originals" :class="{hover:dragging}" @dragover.prevent="dragging=!locked&&!batch" @dragleave.self="dragging=false" @drop.prevent="onDrop">
     <header class="row">
      <h2>{{mode==='detection'?'待检测图片':'原图列表'}} <span>{{sources.length}} / 100</span></h2>
      <div v-if="sources.length&&!batch" class="tools"><button :disabled="locked" @click="filesInput?.click()">＋ 添加图片</button><button :disabled="locked" @click="folderInput?.click()">文件夹</button><button :disabled="locked" @click="openLibrary">素材库</button></div>
     </header>
     <input ref="filesInput" hidden type="file" accept="image/jpeg,image/png,image/webp" multiple :disabled="locked||!!batch" @change="upload">
     <input ref="folderInput" hidden type="file" accept="image/jpeg,image/png,image/webp" webkitdirectory multiple :disabled="locked||!!batch" @change="upload">
     <div v-if="!sources.length" class="drop">
      <svg aria-hidden="true" viewBox="0 0 160 116" width="144" height="104">
       <rect x="24" y="21" width="88" height="72" rx="10" fill="#e4defb" transform="rotate(-16 68 57)"/>
       <g transform="rotate(7 90 58)">
        <rect x="46" y="17" width="90" height="77" rx="10" fill="#fff" stroke="#e1ddf2"/>
        <rect x="53" y="24" width="76" height="58" rx="6" fill="#f0edff"/>
        <circle cx="107" cy="40" r="8" fill="#ffbc91"/>
        <path fill="#c5b8f3" d="M53 75L76 42Q79 38 82 43L98 66L110 54Q113 51 116 55L129 70V76Q129 82 123 82H59Q53 82 53 75Z"/>
        <path fill="#a08adf" d="M53 75L72 58Q75 55 79 59L107 82H59Q53 82 53 75Z"/>
       </g>
       <circle cx="123" cy="86" r="19" fill="#c82040" stroke="#fff" stroke-width="4"/><path d="M123 94V79M117 85L123 79L129 85" fill="none" stroke="white" stroke-linejoin="round" stroke-linecap="round" stroke-width="2.4"/>
      </svg>
      <h3>{{uploading?'正在导入 '+uploadStep:dragging?'松开鼠标添加图片':'拖拽图片到这里'}}</h3>
      <p>支持 JPG、PNG、WebP · 单张不超过 8 MB</p>
      <div class="tools"><button class="red" :disabled="locked" @click="filesInput?.click()"><StudioIcon name="image"/>本地上传</button><button :disabled="locked" @click="folderInput?.click()"><StudioIcon name="folder"/>导入文件夹</button><button :disabled="locked" @click="openLibrary"><StudioIcon name="layers"/>素材库</button></div>
     </div>
     <template v-else>
      <p v-if="batch" class="locked-hint">已载入洗图批次的原图。要更换图片，请点击「新建批次」。</p>
      <div v-else class="row selects">
       <label><input type="checkbox" :checked="selected.length===sources.length" :indeterminate="!!selected.length&&selected.length!==sources.length" :disabled="locked||!!batch" @change="selected=selected.length===sources.length?[]:sources.map(a=>a.id)">全选</label>
       <button :disabled="locked||!!batch" @click="selected=sources.filter(a=>!selected.includes(a.id)).map(a=>a.id)">反选</button>
       <button :disabled="locked||!selected.length" @click="selected=[]">取消全选</button>
       <button :disabled="locked||!!batch||selected.length===sources.length" @click="sources=sources.filter(a=>selected.includes(a.id))">移除未选图片</button>
       <small>{{uploading?'正在导入 '+uploadStep:'已选 '+selected.length+' 张 · '+(selectedSize/1048576).toFixed(1)+' MB'}}</small>
      </div>
      <div class="tiles">
       <figure v-for="a in sources" :key="a.id" :class="{chosen:selected.includes(a.id)}">
        <button class="photo" :disabled="!a.available" @click="show(a.id)"><DisplayPreview decoding="async" v-if="a.available" :src="previewUrl(imageUrl(a.id))" :alt="a.filename" loading="lazy"/><span v-else>图片已失效</span><WashBadge :asset-id="a.id"/></button>
        <input v-model="selected" type="checkbox" :value="a.id" :aria-label="'选择 '+a.filename" :disabled="locked||!!batch">
        <figcaption :title="a.filename">{{a.filename}}</figcaption>
       </figure>
      </div>
     </template>
     <div class="wash-quota"><span>每批合计不超过 32 MB</span><span>单图上限 4000 万像素</span></div>
    </div>
    <div v-else class="wash-panel results">
     <JobProgress v-if="ticket" :waiting="ticket.state==='queued'" :label="progressLabel(ticket)" :percent="ticket.done?100*(ticket.done+ticket.failed)/ticket.total:undefined"/>
     <header class="row"><h2>{{running?'正在处理':pending?'批次已暂停':'处理完成'}} <span>{{batch.items.length-pending}} / {{batch.items.length}}</span></h2>

     </header>
     <RollingProgress v-if="!ticket" label="洗图进度" compact :paused="!running" :max="batch.items.length" :value="batch.items.length-pending"/>
     <div class="row filters"><button :aria-pressed="resultFilter==='all'" @click="resultFilter='all'">全部 {{batch.items.length}}</button>
      <button v-for="k in (['success','skipped','failed','pending'] as const)" :key="k" :aria-pressed="resultFilter===k" @click="resultFilter=k">{{statusNames[k]}} {{counts[k]}}</button>
     </div>
     <div class="tiles output">
      <figure v-for="item in results" :key="item.sourceId">
       <button class="photo" @click="show(item.sourceId,!!outputOf(item))"><DisplayPreview decoding="async" :src="previewUrl(imageUrl(outputOf(item)||item.sourceId))" :alt="item.name" loading="lazy"/><WashBadge :asset-id="outputOf(item)||item.sourceId"/></button>
       <b :class="item.status">{{statusNames[item.status]}}</b>
       <figcaption :title="item.name">{{outputOf(item)?item.filename:item.name}}</figcaption>
       <small v-if="item.capturedAt">{{item.capturedAt}}</small>
       <small v-if="item.message">{{item.message}}</small>
       <a v-if="outputOf(item)" :href="'/api/v1/assets/'+item.outputId+'/download'">下载图片 ↓</a>
      </figure>
     </div>
     <p v-if="!results.length">当前筛选下没有图片</p>
     <div class="tools result-delivery-actions">
      <MobileShareButton v-if="washedIds.length" :asset-ids="washedIds" :disabled="locked"/>
      <a v-if="counts.success" :href="'/api/v1/photo-wash/'+batch.id+'/download'">打包下载 ZIP</a>
      <button @click="csv">导出 CSV 明细</button>
      <small v-if="washedIds.length">仅分享本批成功处理的 {{washedIds.length}} 张图片</small>
     </div>
    </div>
    <ImageProvenancePanel v-if="mode==='detection'" :asset-ids="selected" :source-count="sources.length" :disabled="uploading||running||working" @busy="detecting=$event"/>
    <section v-else-if="!batch" class="wash-panel recent">
     <header class="row"><h2>最近处理</h2><button v-if="history.length" class="link" :disabled="locked" @click="auth.allow('/app/tools/photo-wash')&&historyDialog?.showModal()">查看全部 →</button></header>
     <p v-if="!history.length">处理完成后，可以在这里查看和下载最近的批次。</p>
     <button v-for="row in history.slice(0,3)" :key="row.id" class="recent-row" :disabled="locked" @click="restore(row)">
      <StudioIcon name="layers"/><strong>{{row.items.length}} 张图片</strong><time>{{new Date(row.createdAt).toLocaleString('zh-CN',{hour12:false})}}</time>
      <span>{{row.items.filter(i=>i.status==='success').length}} 张成功</span><em>{{row.items.some(i=>i.status==='pending')?'继续处理':'查看结果'}} →</em>
     </button>
    </section>
   </section>
   <aside v-if="mode==='wash'" class="wash-panel config">
    <header class="row"><h2>处理设置</h2><button v-if="!batch" class="link" :disabled="locked" @click="resetSettings">恢复默认</button><small v-else>本批参数已锁定</small></header>
    <fieldset :disabled="locked||!!batch">
     <section>
      <h3><StudioIcon name="image"/>相机与时间</h3>
      <label>机型模板<select v-model="settings.model"><option value="">沿用原图机型</option><option v-for="model in washModels" :key="model" :value="model">{{model}}</option></select></label>
      <label>拍摄时间<select v-model="settings.timeMode"><option value="current">当前北京时间</option><option value="original">保留原拍摄时间</option><option value="custom">指定北京时间</option></select></label>
      <input v-if="settings.timeMode==='custom'" v-model="settings.capturedAt" aria-label="指定拍摄时间" type="datetime-local" step="1">
      <label>时间间隔<select v-model="settings.interval"><option value="seconds">随机 1–5 秒</option><option value="minutes">随机 1–3 分钟</option></select></label>
     </section>
     <section>
      <h3><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M20 10c0 5-8 12-8 12S4 15 4 10a8 8 0 1116 0Z"/><circle cx="12" cy="10" r="3"/></svg>拍摄地点 <small>GPS</small></h3>
      <nav class="segments"><button :aria-pressed="gpsMode==='preserve'" @click="setGPS('preserve')">保留原图</button><button :aria-pressed="gpsMode==='clear'" @click="setGPS('clear')">清除位置</button><button :aria-pressed="gpsMode==='set'" @click="mapOpen=true">指定地点</button></nav>
      <button class="map-card" @click="mapOpen=true">
       <svg viewBox="0 0 80 62" aria-hidden="true"><rect width="80" height="62" fill="#ecebe4"/><path d="M55 -4L65 25L50 38L44 68" fill="none" stroke="#badcf2" stroke-width="12"/><path d="M6 4H33V19H6ZM57 44H77V57H57Z" fill="#bddfc9"/><path d="M-2 38L80 11M3 65L23 29L17 -3M56 67L32 18L37 -4" stroke="white" stroke-width="5" fill="none"/><path d="M41 45S29 33 29 24a12 12 0 0124 0c0 9-12 21-12 21Z" fill="#c91c40" stroke="white" stroke-width="2"/><circle cx="41" cy="24" r="4" fill="white"/></svg>
       <span><strong>{{settings.location?.address||(settings.location?'已指定地点':'地图选点')}}</strong>
        <small v-if="settings.location">{{settings.location.lat.toFixed(5)}}, {{settings.location.lng.toFixed(5)}} · {{(settings.location.crs||'wgs84').toUpperCase()}}</small>
        <small v-else>{{gpsMode==='clear'?'将移除照片中的 GPS 信息':'搜索地点或在地图上标记'}}</small>
       </span><b v-if="!batch">›</b>
      </button>
      <small v-if="settings.location">此位置将写入本批全部选中图片的副本。</small>
     </section>
     <details class="extra" @toggle="revealOptions">
      <summary><StudioIcon name="layers"/>格式与元数据 <span>{{settings.webp==='skip'?'跳过 WebP':'转 JPEG'}}</span></summary><div>
      <label>WebP 处理<select v-model="settings.webp"><option value="skip">跳过 WebP</option><option value="convert">转 JPEG（有损）</option></select></label>
      <label>补充模拟拍摄细节<input v-model="settings.simulateDetails" type="checkbox" role="switch"></label>
      <label>清理内容凭证 / APP11<input v-model="settings.clearCredentials" type="checkbox" role="switch"></label>
      <small v-if="settings.clearCredentials">将从输出副本中移除原有内容凭证。</small>
      <small v-else>默认跳过含内容凭证的图片、动图和 Live 配对图。</small>
     </div></details>
    </fieldset>
    <footer>
     <button v-if="priceFailed" @click="refreshPrice">洗图设置读取失败，点击重试</button>
     <template v-if="!batch"><button class="red" :disabled="locked||!selected.length||unit===undefined" @click="start">{{working?'正在准备…':'开始批量洗图'+(selected.length?'（'+selected.length+' 张）'+priceLabel(selected.length):'')}}</button>
      <small>{{unit===undefined?'正在读取洗图设置':'原图保留，洗图结果单独保存。'}}</small></template>
     <template v-else>
      <button v-if="running" :disabled="pause||!!ticket?.stopping" @click="stopWash">{{pause?'等待当前图片完成…':'暂停处理'}}</button>
      <button v-else-if="pending" class="red" :disabled="locked||unit===undefined" @click="run">继续处理剩余 {{pending}} 张{{priceLabel(pending)}}</button>
      <button v-else :disabled="locked" class="red" @click="reset">＋ 新建批次</button>
      <button v-if="counts.failed&&!running&&!pending" :disabled="locked||unit===undefined" @click="retry">只重试失败项（{{counts.failed}}）{{priceLabel(counts.failed)}}</button>
     </template>
    </footer>
   </aside>
  </div>
  <LocationPicker v-if="mapOpen" :timeout-ms="locationTimeoutMs" :location="settings.location" :count="selected.length" @close="mapOpen=false" @save="confirmPlace"/>
  <dialog ref="historyDialog" class="wash-modal" aria-label="最近批次">
   <header class="row"><h2>最近 20 个批次</h2><button @click="historyDialog?.close()">关闭</button></header>
   <p v-if="!history.length">暂无处理记录</p>
   <button v-for="row in history" :key="row.id" class="recent-row" :disabled="locked" @click="historyDialog?.close();restore(row)">
    <StudioIcon name="layers"/><strong>{{row.items.length}} 张图片</strong><time>{{new Date(row.createdAt).toLocaleString('zh-CN')}}</time><span>{{row.items.filter(i=>i.status==='success').length}} 张成功</span><em>打开 →</em>
   </button>
  </dialog>
  <WashLibrary v-if="libraryOpen" :sources="sources" :selected="selected" @close="libraryOpen=false" @apply="applySelection"/>
  <dialog ref="preview" class="wash-modal preview" aria-label="图片大图预览" @keydown.left.prevent="navigate(-1)" @keydown.right.prevent="navigate(1)" @close="previewId=''">
   <header class="row"><strong>{{position+1}} / {{previewList.length}}　{{slide?.name}}</strong><button @click="preview?.close()">关闭预览</button></header>
   <div v-if="slide" class="preview-frame">
    <img :src="imageUrl(previewOutput&&slide.output?slide.output:slide.id)" alt="图片预览">
    <WashBadge :asset-id="previewOutput&&slide.output?slide.output:slide.id"/>
   </div>
   <div class="row"><button @click="navigate(-1)">← 上一张</button>
    <nav v-if="slide?.output" class="segments"><button :aria-pressed="!previewOutput" @click="previewOutput=false">{{isWashedImage(slide.id)?'处理前':'原图'}}</button><button :aria-pressed="previewOutput" @click="previewOutput=true">处理后</button></nav>
    <span v-else>{{slide&&isWashedImage(slide.id)?'已洗图':'原图'}}</span><button @click="navigate(1)">下一张 →</button>
   </div>
  </dialog>
 </section>
</template>
<style scoped src="./photo-wash.css"></style>

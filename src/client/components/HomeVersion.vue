<script setup lang="ts">
import {ref,onMounted,onBeforeUnmount,watch,nextTick} from 'vue'
import {api} from '../services/auth'
import {useAuthStore} from '../stores/auth'
import {listAnnouncements,versionPath,type Announcement} from '../services/announcements'
import PublicationDialog from './PublicationDialog.vue'
const emit=defineEmits<{logs:[];refresh:[]}>()
const auth=useAuthStore(),label=ref(''),items=ref<Announcement[]>([]),box=ref<InstanceType<typeof PublicationDialog>>()
let controller:AbortController|undefined,timer:number,versionTurn=0,ownerKey=''
const day=()=>new Date(Date.now()+8*3600000).toISOString().slice(0,10)
const scope=()=> 'studio.home-popups.'+auth.user?.id
function close(suppress:boolean){
 if(suppress&&ownerKey)try{localStorage.setItem(ownerKey,day())}catch{}
}
async function show(){
 ownerKey=scope()
 await box.value?.open()
}
async function refreshVersion(){
 if(!auth.user||document.hidden)return
 const turn=++versionTurn
 try{
  const result=await api<{label:string}>(versionPath,{signal:controller?.signal})
  if(turn===versionTurn&&result.label)label.value=result.label
 }catch{/* A failed read must not replace a previously confirmed label. */}
}
async function refresh(){
 controller?.abort();controller=new AbortController()
 const {signal}=controller
 if(!auth.user)return
 void refreshVersion()
 try{
  const rows=await listAnnouncements<Announcement>(false,0,signal,'popups')
  if(signal.aborted)return
  items.value=rows.items.filter(r=>r.placement==='both'||r.placement==='only')
  if(!items.value.length){box.value?.close();return}
  const key=scope(),stamp=day()+'-'+items.value.map(r=>r.id+'.'+r.updatedAt).join(',')
  try{if(localStorage.getItem(key)===day()||sessionStorage.getItem(key)===stamp)return}catch{}
  await nextTick()
  if(signal.aborted||document.querySelector('dialog[open]'))return
  await show()
  if(!signal.aborted)try{sessionStorage.setItem(key,stamp)}catch{}
 }catch{/* Announcements and templates remain available independently. */}
}
function sync(event:StorageEvent){
 if(event.key==='studio.home-change'){emit('refresh');void refresh()}
}
watch(()=>auth.identityEpoch,()=>{versionTurn++;label.value='';box.value?.close();items.value=[];void refresh()},{immediate:true})
onMounted(()=>{
 window.addEventListener('storage',sync)
 document.addEventListener('visibilitychange',refreshVersion)
 timer=window.setInterval(refreshVersion,60000)
})
onBeforeUnmount(()=>{
 versionTurn++;controller?.abort();window.clearInterval(timer)
 window.removeEventListener('storage',sync)
 document.removeEventListener('visibilitychange',refreshVersion)
})
</script>
<template>
 <Teleport defer to="#workspace-home-actions">
  <button v-if="label" type="button" class="toolbar-action" :aria-label="label+' 查看更新日志'" title="查看更新日志" @click="emit('logs')">{{label}}</button>
 </Teleport>
 <div v-if="items.length" class="home-release">
  <button type="button" @click="show">最新消息</button>
 </div>
 <PublicationDialog ref="box" :items="items" automatic @close="close"/>
</template>
<style scoped>
.home-release{position:absolute;top:10px;left:var(--app-gutter);display:flex;gap:8px;align-items:center;z-index:1}
.home-release button{display:inline-flex;align-items:center;gap:8px;height:32px;line-height:1;padding:0 12px;color:#f5f8fa;font-size:13px;font-weight:600;letter-spacing:.02em;background:#111820a3;border:1px solid #ffffff40;backdrop-filter:blur(10px);border-radius:18px;cursor:pointer}
.home-release button:hover{background:#1f353bde;border-color:#b7eff1}
@media(max-width:1030px){.home-release{position:static;justify-content:center;margin-bottom:10px}}
</style>
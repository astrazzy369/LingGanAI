<script setup lang="ts">
import {computed,ref,watch} from 'vue'
import {useRoute,useRouter,onBeforeRouteUpdate} from 'vue-router'
import {useAuthStore} from '../../stores/auth'
import LiveWorkspace from './LiveWorkspace.vue'
import WorkspaceTaskTabs from '../../components/WorkspaceTaskTabs.vue'
import {newLiveTab,type LiveTab} from './live-tab'
import type {BusinessRecord} from '../../services/business'

const auth=useAuthStore(),route=useRoute(),router=useRouter()
const key=()=> 'studio-live-tabs-v1:'+auth.user?.id
const memoryError=ref(false),locked=ref(false),history=ref<HTMLDialogElement>()
type Board={open:LiveTab[];closed:LiveTab[];active:string;next:number}
function restore():Board{
 try{
  const data=JSON.parse(sessionStorage.getItem(key())||'null') as Board|null
  if(data&&Array.isArray(data.open)&&(data.open.some(t=>t.id===data.active)||!data.open.length&&!data.active)&&Array.isArray(data.closed))return data
 }catch{memoryError.value=true}
 const first=newLiveTab(1)
 first.initial=true
 return {open:[first],closed:[],active:first.id,next:2}
}
const board=ref(restore())
const active=computed(()=>board.value.open.find(t=>t.id===board.value.active)!)
const tabs=computed<BusinessRecord[]>(()=>board.value.open.map(t=>({id:t.id,name:t.name,kind:'live',version:1,data:{},createdAt:0,updatedAt:0,deletedAt:null,historyExpiresAt:null})))
watch(board,value=>{
 try{sessionStorage.setItem(key(),JSON.stringify(value));memoryError.value=false}
 catch{memoryError.value=true}
},{deep:true,immediate:true,flush:'sync'})
watch(()=>auth.user?.id,()=>{history.value?.close();board.value=restore();locked.value=false},{flush:'sync'})
function activate(sheet:LiveTab){
 board.value.active=sheet.id
 locked.value=false
 history.value?.close()
}
function add(){
 const sheet=newLiveTab(board.value.next++)
 board.value.open.push(sheet)
 activate(sheet)
 return active.value
}
function openVideo(id:string){
 const prev=board.value.open.find(t=>t.video===id||t.batch.includes(id))
 if(prev){
  if(prev.id!==active.value?.id)prev.video=id
  activate(prev)
  return
 }
 else{
  const closed=board.value.closed.find(t=>t.video===id||t.batch.includes(id))
  if(closed){closed.video=id;reopen(closed);return}
  else if(!active.value?.initial||active.value.share||active.value.post||active.value.direct.length)add()
 }
 active.value.video=id
 active.value.initial=false
}
function incoming(){
 const {source,video}=route.query
 if(typeof video==='string'&&video){if(video!==active.value?.video)openVideo(video);return}
 if(source!==undefined){
  const ids=(Array.isArray(source)?source:[source]).filter((id):id is string=>typeof id==='string')
  const prev=board.value.open.find(t=>t.imported&&JSON.stringify(t.direct)===JSON.stringify(ids))
  if(prev){activate(prev);return}
  else if(!active.value?.initial||active.value.share||active.value.post||active.value.direct.length)add()
  Object.assign(active.value,{initial:false,source:'direct',direct:ids,imported:true})
 }
}
incoming()
const path=route.path
onBeforeRouteUpdate(to=>to.path!==path||!locked.value||to.query.video===active.value?.video&&!!active.value?.video||to.query.video===route.query.video&&to.query.source===route.query.source)
watch(()=>[route.query.video,route.query.source,route.query.notice],()=>{if(route.path===path)incoming()})
function syncLink(){
 if(route.path!==path)return
 const id=active.value?.video
 if(id===route.query.video&&route.query.source===undefined&&route.query.task===undefined)return
 void router.replace({query:id?{video:id}:{}})
}
function select(id:string){
 if(locked.value||id===active.value?.id)return
 const tab=board.value.open.find(t=>t.id===id)
 if(tab){activate(tab);syncLink()}
}
function create(){
 if(locked.value)return
 add();syncLink()
}
function close(id:string){
 if(locked.value)return
 const list=board.value.open,index=list.findIndex(t=>t.id===id)
 if(index<0)return
 const wasActive=board.value.active===id
 const [tab]=list.splice(index,1)
 board.value.closed.unshift(tab)
 if(wasActive){
  if(list.length)activate(list[Math.min(index,list.length-1)])
  else {board.value.active='';locked.value=false}
  syncLink()
 }
}
function reopen(t:LiveTab){
 board.value.closed=board.value.closed.filter(old=>old.id!==t.id)
 board.value.open.push(t)
 activate(t)
}
function historyVideo(id:string){if(!locked.value){openVideo(id);syncLink()}}
</script>
<template>
 <div v-if="!active" class="live-empty">
  <h2>Live 图创作</h2>
  <button class="primary" @click="create">＋ 新建任务</button>
  <button class="secondary-button" @click="history?.showModal()">已关闭任务（{{board.closed.length}}）</button>
 </div>
 <LiveWorkspace v-else :key="active.id" :tab="active" @lock="locked=$event" @create="create" @video="historyVideo" @link="syncLink">
  <template #tabs>
   <WorkspaceTaskTabs :items="tabs" :active-id="active.id" :busy="locked" :dirty="false" :cached="false" @create="create" @select="select($event.id)" @close="close($event.id)" @history="history?.showModal()"/>
   <p v-if="memoryError" class="data-error">此浏览器无法暂存标签，请勿刷新。视频仍可从近期记录查看。</p>
  </template>
 </LiveWorkspace>
 <dialog ref="history" class="live-history" aria-label="已关闭任务">
  <header><strong>已关闭任务</strong><button type="button" aria-label="关闭窗口" @click="history?.close()">×</button></header>
  <p v-if="!board.closed.length">还没有关闭的 Live 任务</p>
  <div v-for="t in board.closed" :key="t.id"><span>{{t.name}}</span><button type="button" @click="reopen(t);syncLink()">恢复</button></div>
 </dialog>
</template>
<style scoped>
.live-empty{text-align:center;padding:15vh 12px}.live-empty button{margin:8px;padding:10px 20px}
.live-history{border:0;border-radius:16px;width:min(440px,88vw);padding:22px;color:var(--lg-text);max-height:75vh}
.live-history::backdrop{background:#17172b55}
.live-history header,.live-history div{display:flex;align-items:center;justify-content:space-between;padding:10px 0;gap:16px}
.live-history div{border-top:1px solid var(--lg-line);font-size:14px}
.live-history button{border:none;background:var(--lg-tint);color:var(--lg-accent);border-radius:7px;padding:6px 14px;cursor:pointer}
</style>

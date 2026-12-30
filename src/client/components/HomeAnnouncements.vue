<script setup lang="ts">
import {onBeforeUnmount,ref,watch} from 'vue'
import {useAuthStore} from '../stores/auth'
import {noticeKinds,listAnnouncements,type Announcement} from '../services/announcements'
import StudioIcon from './StudioIcon.vue'
import PublicationDialog from './PublicationDialog.vue'
const props=defineProps<{updates?:boolean;revision:number}>()
const title=props.updates?'更新日志':'公告中心'
const auth=useAuthStore(),rows=ref<Announcement[]>([]),list=ref<HTMLDialogElement>(),detail=ref<InstanceType<typeof PublicationDialog>>()
const busy=ref(false),error=ref(false),next=ref<number|null>(null)
let controller:AbortController|undefined
const date=(time:number|null,full=false)=>new Intl.DateTimeFormat('zh-CN',{timeZone:'Asia/Shanghai',year:full?'numeric':undefined,month:'2-digit',day:'2-digit'}).format(time!)
async function load(append=false){
 controller?.abort()
 controller=new AbortController()
 const signal=controller.signal
 busy.value=true;error.value=false
 try{
  const result=await listAnnouncements<Announcement>(false,append?next.value??0:0,signal,props.updates?'updates':'notices')
  if(signal.aborted)return
  const items=result.items.filter(r=>r.placement!=='only'&&(r.category==='update')===!!props.updates)
  rows.value=append?[...rows.value,...items.filter(r=>!rows.value.some(p=>p.id===r.id))]:items
  next.value=result.nextOffset
 }catch{if(!signal.aborted)error.value=true}finally{if(!signal.aborted)busy.value=false}
}
function open(){list.value?.showModal()}
defineExpose({open})
watch([()=>auth.identityEpoch,()=>props.revision],()=>{
 controller?.abort();rows.value=[];next.value=null;list.value?.close();detail.value?.close()
 if(auth.user)void load()
},{immediate:true})
onBeforeUnmount(()=>controller?.abort())
</script>
<template>
 <article class="panel" :class="updates?'changelog':'bulletins'" :aria-label="title">
  <div class="panel-heading"><h2><StudioIcon v-if="updates" name="calendar"/><svg v-else class="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 9h5l11-5v15L9 14H4a2 2 0 0 1-2-2v-1a2 2 0 0 1 2-2ZM9 9v5m-4 0 2 6h4l-2-6"/></svg>{{title}}</h2><button v-if="rows.length" class="subtle-link" @click="open">查看全部 <StudioIcon name="arrow"/></button></div>
  <button v-for="(item,i) in rows.slice(0,4)" :key="item.id" class="entry" @click="detail?.open(i)">
   <span :class="item.pinned?'pin':item.category">{{item.release||(item.pinned?'置顶':noticeKinds[item.category])}}</span><strong>{{item.title}}</strong><time>{{date(item.publishedAt)}}</time>
  </button>
  <div v-if="!rows.length" class="blank"><StudioIcon name="calendar"/><b>{{busy?'正在加载…':error?'暂时无法加载':updates?'暂无更新日志':'暂无公告'}}</b><button v-if="error" @click="load()">重新加载</button><small v-else-if="!busy">{{updates?'新功能与体验优化将在这里发布':'服务通知和使用指南将在这里发布'}}</small></div>
  <Teleport to="body"><dialog ref="list" :aria-label="title" class="notice-dialog glass-panel">
   <header><b>{{title}}</b><button aria-label="关闭列表" @click="list?.close()">×</button></header>
   <section>
    <button v-for="(item,i) in rows" :key="item.id" class="entry" @click="detail?.open(i)"><span :class="item.pinned?'pin':item.category">{{item.release||(item.pinned?'置顶':noticeKinds[item.category])}}</span><strong>{{item.title}}</strong><time>{{date(item.publishedAt,true)}}</time></button>
    <p v-if="!rows.length&&!busy&&!error">{{updates?'暂无更新日志':'暂无公告'}}</p>
    <button v-if="next!==null||error||busy" :disabled="busy" @click="load(!!rows.length)">{{error?'重新加载':busy?'加载中…':'加载更多'}}</button>
   </section>
  </dialog></Teleport>
  <PublicationDialog ref="detail" :items="rows"/>
 </article>
</template>
<style scoped>
:is(.bulletins,.changelog).panel{height:auto;min-height:280px;min-width:0}
:is(.bulletins,.changelog) .panel-heading{margin-bottom:12px}
:is(.bulletins,.changelog) button,.notice-dialog button{cursor:pointer;border:none;background:transparent;color:inherit}
:is(.bulletins,.changelog) .subtle-link{color:var(--lg-secondary);font-size:13px;padding:0}
.entry{width:100%;min-height:49px;padding:8px 0;display:grid;grid-template-columns:auto minmax(0,1fr) auto;align-items:center;gap:10px;text-align:left;border-bottom:1px solid color-mix(in srgb,var(--lg-line) 40%,transparent)!important}
.entry:last-child{border-bottom:0!important}
.entry strong{white-space:nowrap;text-overflow:ellipsis;overflow:hidden;font-size:14px;font-weight:500;color:var(--lg-text)}
.entry:hover strong{color:var(--lg-accent)}
.entry span{font-size:11px;padding:4px 7px;border-radius:6px;color:var(--lg-accent);background:var(--lg-raised);font-weight:600}
.entry .pin{color:var(--lg-accent);background:var(--lg-tint)}
.entry .update{color:var(--lg-accent);background:var(--lg-tint)}
.entry .guide{color:var(--lg-good);background:var(--lg-raised)}
time,.notice-dialog small,.blank{color:var(--lg-muted);font-size:12px}
.blank{display:grid;justify-items:center;align-content:center;gap:10px;min-height:176px}
.blank b{font-size:15px;color:var(--lg-secondary)}
.blank small{font-size:13px}
.blank .icon{width:33px;height:33px;color:var(--lg-muted)}
.notice-dialog{background:var(--lg-surface);margin:auto;border:0;padding:0;border-radius:22px;color:var(--lg-text);width:min(570px,92vw);box-shadow:0 22px 90px #21123429}
.notice-dialog::backdrop{background:#17152555;backdrop-filter:blur(4px)}
.notice-dialog header{display:flex;align-items:center;justify-content:space-between;padding:18px 24px;border-bottom:1px solid var(--lg-line)}
.notice-dialog header button:last-child{background:var(--lg-field);font-size:21px;width:32px;height:32px;border-radius:50%}
.notice-dialog section{max-height:65vh;overflow:auto;padding:22px 26px;overflow-wrap:anywhere}
.notice-dialog h2{font-size:22px;margin:10px 0}
.notice-dialog p{white-space:pre-wrap;line-height:1.85;color:var(--lg-secondary);font-size:15px}
</style>
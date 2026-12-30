<script setup lang="ts">
import {computed,onBeforeUnmount,onMounted,ref,watch} from 'vue'
import {useRoute,useRouter} from 'vue-router'
import {useAuthStore} from '../stores/auth'
import {api,ApiError} from '../services/auth'
import {validateNotificationTarget} from '../services/notifications'
import {navigationAttempts} from '../services/navigation-attempts'
import {notificationTitle,notificationTarget,type TaskNotification,type NotificationPage,type NotificationSummary} from '../../shared/notifications'
import StudioIcon from './StudioIcon.vue'
const auth=useAuthStore(),route=useRoute(),router=useRouter()
const root=ref<HTMLElement>(),bell=ref<HTMLButtonElement>(),open=ref(false),unreadOnly=ref(false),items=ref<TaskNotification[]>([]),unreadCount=ref(0),through=ref(0),listThrough=ref(0),nextCursor=ref<string|null>(null),loading=ref(false),busy=ref(false),viewing=ref(false),error=ref(''),loaded=ref(false),expanded=ref(false)
let epoch=0,identity=0,controller:AbortController|undefined,viewController:AbortController|undefined,timer:ReturnType<typeof setInterval>|undefined
let viewTurn=0,validatingView=false,last=0
const badge=computed(()=>unreadCount.value>99?'99+':String(unreadCount.value))
function abortRead(){epoch++;controller?.abort();loading.value=false}
function report(e:unknown){if(e instanceof ApiError&&e.status===401){items.value=[];unreadCount.value=0;nextCursor.value=null;error.value='登录已失效，请重新登录';return}error.value=e instanceof Error?e.message:'通知暂时无法读取，请重试'}
async function refresh(mode:'list'|'summary'|'more'='list'){
 if(!auth.user||busy.value)return
 last=Date.now()
 const owner=auth.user.id,own=identity;abortRead();controller=new AbortController();const turn=epoch
 loading.value=true;error.value=''
 try{
  const path=mode==='summary'?'/notifications/summary':'/notifications?limit=20&unread='+(unreadOnly.value?'1':'0')+(mode==='more'&&nextCursor.value?'&cursor='+encodeURIComponent(nextCursor.value):'')
  const result=await api<NotificationPage&NotificationSummary>(path,{signal:controller.signal})
  if(turn!==epoch||own!==identity||owner!==auth.user?.id)return
  unreadCount.value=result.unreadCount;through.value=result.through
  if(mode!=='summary'){
   const seen=new Set(items.value.map(n=>n.id));items.value=mode==='more'?[...items.value,...result.items.filter(n=>!seen.has(n.id))]:result.items
   nextCursor.value=result.nextCursor;loaded.value=true
   if(mode==='more')expanded.value=true
   else{listThrough.value=result.through;expanded.value=false}
  }
 }catch(e){if(turn===epoch&&own===identity&&!(e instanceof Error&&e.name==='AbortError'))report(e)}finally{if(turn===epoch&&own===identity)loading.value=false}
}
async function mark(id?:string){
 if(busy.value||!auth.user)return false
 const own=identity,owner=auth.user.id,csrf=auth.csrfToken;abortRead();busy.value=true;error.value=''
 try{await api('/notifications/'+(id?encodeURIComponent(id)+'/read':'read-all'),{method:'POST',csrf,body:id?{}:{through:listThrough.value}});if(own!==identity||owner!==auth.user?.id)return false;busy.value=false;await refresh(open.value?'list':'summary');return true}
 catch(e){if(own===identity&&owner===auth.user?.id)report(e);return false}finally{if(own===identity)busy.value=false}
}
async function view(item:TaskNotification){
 if(viewing.value)return
 const own=identity,turn=++viewTurn;viewing.value=true
 try{
  viewController?.abort();viewController=new AbortController()
  validatingView=true
  await validateNotificationTarget(item,viewController.signal)
  if(own!==identity||turn!==viewTurn||viewController.signal.aborted)return
  validatingView=false
  const target=router.resolve(notificationTarget(item))
  const failure=await router.push({path:target.path,query:{...target.query,notice:crypto.randomUUID()}})
  if(own!==identity||turn!==viewTurn)return
  if(failure){error.value='任务尚未切换，请先完成或保存当前操作后再试';return}
  if(item.readAt===null)await mark(item.id)
  close()
 }catch(e){if(own===identity&&turn===viewTurn&&!(e instanceof Error&&e.name==='AbortError'))report(e)}finally{if(own===identity&&turn===viewTurn){viewing.value=false;validatingView=false}}
}
function close(focus=false){open.value=false;if(focus)bell.value?.focus()}
function toggle(){open.value=!open.value;if(open.value)void refresh()}
function background(){if(open.value||Date.now()-last>=60000)poll()}
function poll(){if(document.visibilityState==='visible'&&!loading.value&&!busy.value)void refresh(open.value&&!expanded.value?'list':'summary')}
function outside(event:PointerEvent){if(open.value&&!root.value?.contains(event.target as Node))close()}
function escape(event:KeyboardEvent){if(event.key==='Escape'&&open.value){event.stopPropagation();close(true)}}
watch(()=>auth.user?.id,()=>{identity++;viewTurn++;validatingView=false;abortRead();viewController?.abort();open.value=false;items.value=[];unreadCount.value=0;through.value=0;listThrough.value=0;nextCursor.value=null;loaded.value=false;expanded.value=false;unreadOnly.value=false;busy.value=false;viewing.value=false;error.value='';if(auth.user)void refresh('summary')},{immediate:true,flush:'sync'})
watch(unreadOnly,()=>{if(open.value)void refresh()})
function cancelPendingView(){if(validatingView){viewTurn++;validatingView=false;viewController?.abort();viewing.value=false}}
watch(navigationAttempts(router),cancelPendingView,{flush:'sync'})
watch(()=>route.fullPath,()=>{cancelPendingView();close()},{flush:'sync'})
onMounted(()=>{timer=setInterval(background,20000);document.addEventListener('visibilitychange',poll);document.addEventListener('pointerdown',outside);document.addEventListener('keydown',escape)})
onBeforeUnmount(()=>{identity++;viewTurn++;validatingView=false;abortRead();viewController?.abort();clearInterval(timer);document.removeEventListener('visibilitychange',poll);document.removeEventListener('pointerdown',outside);document.removeEventListener('keydown',escape)})
</script>
<template><div ref="root" class="notification-center">
 <button ref="bell" type="button" class="notification" :aria-label="unreadCount?'查看通知，'+unreadCount+'条未读':'查看通知'" :aria-expanded="open" aria-controls="task-notification-panel" @click="toggle"><StudioIcon name="bell"/><span v-if="unreadCount" class="notification-badge" aria-hidden="true">{{badge}}</span></button>
 <section v-if="open" id="task-notification-panel" class="notification-panel" role="dialog" aria-label="通知中心" :aria-busy="loading">
  <header><h2>通知中心 <small>{{unreadCount}} 条未读</small></h2><button type="button" aria-label="关闭通知中心" @click="close(true)">×</button></header>
  <div class="notification-actions"><label><input v-model="unreadOnly" type="checkbox" :disabled="busy">只看未读</label><button type="button" :disabled="loading||busy" @click="refresh()">刷新通知</button><button type="button" :disabled="loading||busy||!unreadCount" @click="mark()">全部已读</button></div>
  <p v-if="error" role="alert" class="data-error">{{error}} <button type="button" :disabled="busy||loading" @click="refresh()">重试通知</button></p>
  <p v-if="through>listThrough&&expanded" class="notification-note">有新通知，刷新列表查看。</p>
  <p v-if="!items.length" role="status" class="notification-empty">{{loading?'正在读取通知…':loaded?(unreadOnly?'没有未读通知':'近30天暂无任务通知'):'通知尚未读取'}}</p>
  <ol v-else class="notification-list"><li v-for="item in items" :key="item.id" :class="{unread:item.readAt===null}" :data-notification-id="item.id">
   <div><strong>{{notificationTitle(item)}}</strong><span class="notification-state">{{item.readAt===null?'未读':'已读'}}</span></div>
   <p>{{item.outcome==='failed'?'请查看任务详情核对原因，系统不会自动重发。':item.outcome==='unknown_provider_state'?'供应商结果尚不确定，请先核对任务和用量，避免重复提交。':item.category==='edit'?'候选结果已生成，应用后才会更新作品。':'结果已记录，可查看任务或已有作品。'}}</p>
   <time :datetime="new Date(item.occurredAt).toISOString()">{{new Date(item.occurredAt).toLocaleString('zh-CN')}}</time>
   <div class="notification-item-actions"><button type="button" :disabled="busy||viewing" @click="view(item)">查看{{item.category==='wash'?'洗图记录':'任务'}}</button><button v-if="item.readAt===null" type="button" :disabled="busy||viewing" @click="mark(item.id)">标为已读</button></div>
  </li></ol>
  <button v-if="nextCursor" type="button" class="notification-more" :disabled="loading||busy" @click="refresh('more')">{{loading?'正在加载…':'加载更多通知'}}</button>
  <p class="notification-note">保留近30天任务结果。页面可见时每20秒更新；点击查看或标为已读后保存状态。</p>
 </section>
</div></template>
<style scoped>
.notification-center{position:relative}.notification-center .notification{position:relative;display:inline-grid;place-items:center;width:36px;height:36px;padding:0;vertical-align:middle}
.notification-center .notification :deep(.icon){width:20px;height:20px}
.notification-badge{position:absolute;top:-1px;right:-4px;min-width:16px;height:16px;line-height:16px;padding:0 4px;border-radius:10px;background:var(--lg-accent-fill);color:white;font-size:11px}.notification-panel{position:absolute;z-index:90;right:0;top:calc(100% + 12px);width:min(420px,calc(100vw - 32px));max-height:min(740px,calc(100dvh - 110px));overflow:auto;overscroll-behavior:contain;border:1px solid var(--lg-line);border-radius:16px;box-shadow:0 16px 50px #32224426;background:var(--lg-surface);color:var(--lg-text);padding:18px;text-align:left;box-sizing:border-box}.notification-panel header{display:flex;align-items:center;justify-content:space-between}.notification-panel h2{font-size:19px;margin:0}.notification-panel small{font-weight:400;font-size:12px;color:var(--lg-secondary);margin-left:6px}.notification-panel button{font:inherit;font-size:12px;border:1px solid var(--lg-line);background:var(--lg-field);color:var(--lg-secondary);padding:6px 9px;border-radius:7px;cursor:pointer}.notification-panel button:disabled{opacity:.5;cursor:default}.notification-actions{display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin:15px 0;font-size:12px}.notification-actions label{display:flex;align-items:center;gap:4px}.notification-list{list-style:none;margin:0;padding:0}.notification-list li{padding:14px 10px;border-top:1px solid var(--lg-line);overflow-wrap:anywhere}.notification-list li.unread{background:var(--lg-raised);border-radius:8px}.notification-list strong{font-size:14px}.notification-state{float:right;font-size:11px;color:var(--lg-muted)}.notification-list p{font-size:12px;color:var(--lg-muted);line-height:1.65;margin:7px 0}.notification-list time{font-size:11px;color:var(--lg-muted)}.notification-item-actions{display:flex;gap:8px;margin-top:9px}.notification-note{font-size:11px;color:var(--lg-muted);line-height:1.6;margin:14px 0 0}.notification-empty{padding:30px 0;text-align:center;color:var(--lg-muted);font-size:13px}.notification-more{margin-top:12px;width:100%}
</style>

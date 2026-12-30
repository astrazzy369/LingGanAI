<script setup lang="ts">
import {computed,onMounted,onUnmounted,ref,watch} from 'vue'
import {api} from '../services/auth'
import {useAuthStore} from '../stores/auth'
import {date} from '../services/admin'
const props=defineProps<{history?:boolean}>()
const auth=useAuthStore()
interface Alert {id:string;message:string;topic:string;createdAt:number;readAt:number|null}
const items=ref<Alert[]>([]),error=ref(''),busy=ref(false),panel=ref<HTMLDialogElement>()
const count=ref(0)
let timer:ReturnType<typeof setInterval>|undefined
let turn=0
async function load(){
 if(!auth.user||document.hidden||busy.value)return
 const current=++turn
 try{
  const data=await api<{items:Alert[];unread?:number}>('/account-alerts')
  if(current===turn){items.value=data.items;count.value=data.unread??data.items.filter(i=>!i.readAt).length;error.value=''}
 }catch{if(current===turn)error.value='提醒暂时无法加载'}
}
async function read(item?:Alert){
 if(busy.value||!count.value||!auth.user)return
 const current=++turn
 busy.value=true
 try{
  await api('/account-alerts/read',{method:'POST',csrf:auth.csrfToken,body:item?{id:item.id}:{all:true}})
  if(current!==turn)return
  const at=Date.now()
  for(const row of items.value)if(!row.readAt&&(!item||row.id===item.id))row.readAt=at
  count.value=item?Math.max(0,count.value-1):0
  error.value=''
  busy.value=false
  window.dispatchEvent(new Event('studio-alert-read'))
 }catch{
  if(current===turn){busy.value=false;error.value='未能标为已读，请重试'}
 }
}
const tabs=['全部','未读','登录提醒','用量提醒']
const tab=ref('全部')
const filtered=computed(()=>items.value.filter(i=>tab.value==='全部'||(tab.value==='未读'?!i.readAt:tab.value==='登录提醒'?i.topic==='login':i.topic!=='login')))
function open(){tab.value='全部';panel.value?.showModal();void load()}
watch(()=>auth.identityEpoch,()=>{turn++;items.value=[];count.value=0;busy.value=false;panel.value?.close();error.value='';void load()},{flush:'sync'})
onMounted(()=>{void load();timer=setInterval(load,60000);window.addEventListener('studio-alert-read',load)})
onUnmounted(()=>{turn++;clearInterval(timer);window.removeEventListener('studio-alert-read',load)})
</script>
<template>
 <button v-if="count||props.history||auth.user?.role==='admin'" class="alert-opener" type="button" @click="open" aria-haspopup="dialog">
  <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2 4 5v6q0 7 8 11 8-4 8-11V5Z M8 12l3 3 5-6"/></svg>
  <span>安全提醒</span><b v-if="count">{{count}}</b>
 </button>
 <dialog ref="panel" aria-label="安全与用量提醒" class="account-inbox">
  <div class="inbox-head">
   <div class="shield"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2 4 5v6q0 7 8 11 8-4 8-11V5Z M8 12l3 3 5-6"/></svg></div>
   <div><strong>安全与用量提醒</strong><small>近 30 天 · {{count?'有 '+count+' 条未读':'暂无未读消息'}}</small></div>
   <button type="button" aria-label="关闭" @click="panel?.close()">×</button>
  </div>
  <div class="tabs"><button v-for="t in tabs" :key="t" type="button" :aria-pressed="tab===t" @click="tab=t">{{t}}</button>
   <button type="button" class="read-all" :disabled="busy||!count" @click="read()">全部已读</button>
  </div>
  <div class="feed" :key="tab">
   <p v-if="error" role="alert">{{error}} <button @click="load">重试</button></p>
   <div v-else-if="!filtered.length" class="empty"><svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="10"/><path d="M7 12l3 3 7-7"/></svg>{{tab==='未读'?'提醒已全部读完':'暂无相关提醒'}}</div>
   <article v-for="item in filtered" :key="item.id" :class="{unread:!item.readAt}">
    <div class="event" :class="{login:item.topic==='login'}">
     <svg viewBox="0 0 24 24" aria-hidden="true"><path v-if="item.topic==='login'" d="M5 17V5h14v12H5ZM2 20h20"/><path v-else d="M4 20V4m0 16h16M9 16v-5m5 5V6m5 10V9"/></svg>
    </div>
    <div class="content"><div class="meta"><b>{{item.topic==='login'?'登录提醒':item.topic==='cost'?'模型用量':'额度提醒'}}</b><i v-if="!item.readAt" aria-label="未读"></i><time>{{date(item.createdAt)}}</time></div>
     <p>{{item.message}}</p>
     <div class="actions">
      <RouterLink v-if="item.topic==='login'" to="/app/settings/profile" @click="panel?.close()">管理登录设备 →</RouterLink>
      <button v-if="!item.readAt" :disabled="busy" @click="read(item)">我知道了</button>
      <small v-else>✓ 已读</small>
     </div>
    </div>
   </article>
  </div>
  <div class="foot">最多展示最近 30 条提醒，未读优先</div>
 </dialog>
</template>
<style scoped>
.alert-opener,.account-inbox button{font:inherit;border:0;cursor:pointer;color:inherit;background:none}
button.alert-opener{display:inline-flex;align-items:center;justify-content:center;gap:6px;padding:6px 9px;border-radius:20px;font-size:13px;font-weight:550;color:var(--lg-text);background:color-mix(in srgb,var(--lg-field) 70%,transparent);border:1px solid var(--lg-line);white-space:nowrap;line-height:20px;transition:.18s}
.alert-opener:hover{background:var(--lg-surface);border-color:var(--lg-accent);box-shadow:0 4px 14px #42336514}
.alert-opener svg,.account-inbox svg{display:block;width:18px;height:18px;fill:none;stroke:currentColor;stroke-width:1.8;stroke-linecap:round;stroke-linejoin:round}
.alert-opener svg{color:var(--lg-accent)}
.alert-opener b{border-radius:12px;background:var(--lg-accent-fill);color:white;padding:0 6px;font-size:11px;line-height:18px}
dialog.account-inbox{margin:auto;width:min(532px,94vw);max-height:84dvh;box-sizing:border-box;background:var(--lg-surface);color:var(--lg-text);font-size:14px;line-height:1.5;white-space:normal;text-align:left;padding:0;border:0;border-radius:24px;box-shadow:0 18px 90px #22143033;overflow:hidden}
.account-inbox[open]{display:flex;flex-direction:column}
.account-inbox::backdrop{background:#1e183950;backdrop-filter:blur(4px)}
.inbox-head,.meta,.tabs,.actions,article,.empty{display:flex;align-items:center;gap:10px}
.inbox-head{background:linear-gradient(115deg,var(--lg-raised),var(--lg-raised));gap:14px;padding:22px}
.inbox-head strong{font-size:19px}
.account-inbox small,time,.foot{display:block;color:var(--lg-muted);font-size:12px;font-weight:400}
.shield,.event{border-radius:14px;background:var(--lg-surface);color:var(--lg-accent);padding:11px}
.shield svg{width:26px;height:26px}
.inbox-head button{border-radius:50%;width:32px;height:32px;background:color-mix(in srgb,var(--lg-field) 78%,transparent);color:var(--lg-secondary);margin-left:auto;font-size:22px;line-height:1}
.tabs{flex-wrap:wrap;border-bottom:1px solid var(--lg-line);padding:14px 20px;gap:5px}
.tabs button{color:var(--lg-muted);font-size:13px;padding:6px 10px;border-radius:9px}
.tabs button.read-all{margin-left:auto;color:var(--lg-accent);font-weight:600}
.tabs button.read-all:hover:not(:disabled){background:var(--lg-tint)}
.tabs button[aria-pressed=true]{background:var(--lg-tint);color:var(--lg-accent);font-weight:600}
.feed{min-height:0;overflow:auto;overscroll-behavior:contain;padding:2px 22px}
.feed article{align-items:flex-start;border-bottom:1px solid var(--lg-line);padding:18px 0;gap:12px}
.event{border-radius:11px;padding:9px;background:var(--lg-tint);color:var(--lg-warn)}
.event.login{background:var(--lg-raised);color:var(--lg-accent)}
.content{flex:1;min-width:0}
.meta i{background:var(--lg-accent-fill);width:7px;height:7px;border-radius:50%}
.meta time,.actions button,.actions small{margin-left:auto}
.content p{line-height:1.7;color:var(--lg-secondary);margin:6px 0 10px;white-space:pre-wrap;overflow-wrap:anywhere}
.actions{font-size:12px}
.actions a{color:var(--lg-accent)}
.actions button{color:var(--lg-accent);background:var(--lg-tint);padding:5px 11px;border-radius:7px;font-weight:600}
.actions button:hover{background:var(--lg-tint)}
.foot{text-align:center;padding:13px}
.empty{justify-content:center;flex-direction:column;padding:60px 0;color:var(--lg-muted)}
.empty svg{width:32px;height:32px}
@media(max-width:640px){.tabs{padding:10px}.tabs button{padding:5px 7px}.feed{padding:0 14px}.meta{flex-wrap:wrap}.alert-opener span{position:absolute;clip-path:inset(50%);width:1px;height:1px;overflow:hidden}}
</style>
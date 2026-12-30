<script setup lang="ts">
import {confirmAction} from '../services/decision'
import {computed,ref,watch} from 'vue'
import AccountAlerts from './AccountAlerts.vue'
import {api} from '../services/auth'
import {useAuthStore} from '../stores/auth'
import {date} from '../services/admin'
interface Device{ref:string;current:boolean;device:string;os:string;browser:string;ip:string;location:string;createdAt:number;lastSeen:number;risk:string;fingerprint:string}
const auth=useAuthStore(),items=ref<Device[]>([]),busy=ref(false),loading=ref(false),error=ref('')
const expanded=ref(false),page=ref(1),detail=ref(''),size=3
const others=computed(()=>items.value.filter(i=>!i.current).sort((a,b)=>(b.lastSeen||b.createdAt)-(a.lastSeen||a.createdAt)))
const pages=computed(()=>Math.ceil(others.value.length/size))
const visible=computed(()=>items.value.filter(i=>i.current).concat(expanded.value?others.value.slice((page.value-1)*size,page.value*size):[]))
const name=(i:Device)=>[i.browser,i.os].filter(Boolean).join(' · ')||i.device||'历史登录'
const shortDate=(n:number)=>new Date(n).toLocaleString('zh-CN',{month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hour12:false})
let serial=0
async function refresh(){
 const version=++serial
 error.value='';loading.value=true
 try{
  const result=await api<{items:Device[]}>('/devices')
  if(version!==serial)return
  items.value=result.items
  page.value=Math.max(1,Math.min(page.value,pages.value))
  if(!others.value.length)expanded.value=false
 }catch{if(version===serial)error.value='设备暂时无法读取，请刷新'}
 finally{if(version===serial)loading.value=false}
}
async function remove(item?:Device){
 if(busy.value||loading.value||item?.current)return
 if(!await confirmAction('退出登录设备？',item?'确认退出 '+name(item)+' 的这次登录？':'确认退出本账号的所有其他登录？','确认退出','warning'))return
 const epoch=auth.identityEpoch
 busy.value=true
 try{
  await api(item?'/devices/revoke':'/auth/sessions/revoke-all',{method:'POST',body:item?{ref:item.ref}:{},csrf:auth.csrfToken})
  if(epoch===auth.identityEpoch){detail.value='';await refresh()}
 }catch(e){if(epoch===auth.identityEpoch)error.value=e instanceof Error?e.message:'退出失败'}
 finally{if(epoch===auth.identityEpoch)busy.value=false}
}
watch(()=>auth.identityEpoch,()=>{items.value=[];busy.value=false;expanded.value=false;detail.value='';page.value=1;void refresh()},{immediate:true})
</script>
<template>
 <section class="device-panel" aria-label="登录设备">
  <div class="device-head">
   <h2>登录设备 <span v-if="items.length">{{items.length}}</span></h2>
   <AccountAlerts history/>
   <button class="refresh" aria-label="刷新登录设备" title="刷新" :disabled="busy||loading" @click="refresh"><svg viewBox="0 0 24 24"><path d="M20 11a8 8 0 1 0-2 6M20 4v7h-7"/></svg></button>
  </div>
  <p v-if="error" role="alert">{{error}}</p>
  <p v-else-if="!items.length">{{loading?'正在读取登录设备…':'暂无登录记录'}}</p>
  <div v-for="i in visible" :key="i.ref" class="device-entry">
   <div class="device-row">
    <span class="symbol" :class="{here:i.current}">
     <svg v-if="/手机|平板/.test(i.device)" viewBox="0 0 24 24"><rect x="5" y="2" width="14" height="20" rx="3"/><path d="M11 18h2"/></svg>
     <svg v-else viewBox="0 0 24 24"><rect x="2" y="4" width="20" height="13" rx="2"/><path d="M12 17v4m-5 0h10"/></svg>
    </span>
    <div class="identity"><div><strong>{{name(i)}}</strong><span v-if="i.current" class="current">当前设备</span><span v-if="i.risk" class="risk">{{i.risk}}</span></div>
     <small>{{i.location||i.ip||'地区未知'}} · {{i.lastSeen?'最近活跃':'登录于'}} {{shortDate(i.lastSeen||i.createdAt)}}</small>
    </div>
    <button :aria-expanded="detail===i.ref" @click="detail=detail===i.ref?'':i.ref">{{detail===i.ref?'收起':'详情'}}<svg class="arrow" viewBox="0 0 16 16"><path d="m4 6 4 4 4-4"/></svg></button>
    <button v-if="!i.current" class="exit" :disabled="busy||loading" @click="remove(i)">退出登录</button>
   </div>
   <dl v-if="detail===i.ref">
    <div><dt>登录时间</dt><dd>{{date(i.createdAt)}}</dd></div>
    <div><dt>最近活跃</dt><dd>{{date(i.lastSeen)}}</dd></div>
    <div><dt>网络地址</dt><dd>{{i.ip||'未提供'}}</dd></div>
    <div><dt>设备标识</dt><dd>{{i.fingerprint?.slice(0,10)||'未记录'}}</dd></div>
   </dl>
  </div>
  <div v-if="others.length" class="foot">
   <button :aria-expanded="expanded" @click="expanded=!expanded;page=1;detail=''">{{expanded?'收起其他登录':'查看其他登录'}}（{{others.length}}）<svg class="arrow" viewBox="0 0 16 16"><path d="m4 6 4 4 4-4"/></svg></button>
   <div v-if="expanded&&pages>1" class="pager">
    <button :disabled="page===1" @click="page--;detail=''">上一页</button>
    <small>{{page}} / {{pages}}</small>
    <button :disabled="page===pages" @click="page++;detail=''">下一页</button>
   </div>
   <button class="exit" :disabled="busy||loading" @click="remove()">退出其他设备</button>
  </div>
 </section>
</template>
<style scoped>
.device-head,.device-row,.foot,.pager,.identity>div,h2,button{display:flex;align-items:center;gap:10px}
.device-head,.foot,.identity>div{flex-wrap:wrap}
h2{font-size:18px;margin:0 auto 0 0}
h2 span,.current,.risk{padding:3px 8px;border-radius:6px;font-size:12px;font-weight:500}
h2 span{background:var(--lg-raised);color:var(--lg-secondary)}
button{border:none;color:var(--lg-secondary);background:transparent;font:inherit;font-size:13px;gap:5px;padding:7px 8px;border-radius:8px;cursor:pointer}
button:not(:disabled):hover{background:var(--lg-raised);color:var(--lg-accent)}
button:disabled{opacity:.45;cursor:default}
button.refresh,.symbol{background:var(--lg-raised);border:1px solid var(--lg-line)}
svg{width:18px;height:18px;fill:none;stroke:currentColor;stroke-linecap:round;stroke-linejoin:round;stroke-width:1.6}
.arrow{width:14px;height:14px;transition:transform .2s}
[aria-expanded=true] .arrow{transform:rotate(180deg)}
.device-row{padding:14px 0}
.device-head{padding-bottom:12px}
.device-entry,.foot{border-top:1px solid var(--lg-line)}
.device-entry:last-child .device-row{padding-bottom:0}
.symbol{width:36px;height:36px;display:grid;place-items:center;flex:none;border-radius:11px}
.current,.here{background:var(--lg-tint);color:var(--lg-accent)}
.identity{flex:1;min-width:0;overflow-wrap:anywhere}
.identity>div{gap:7px;font-size:14px}
small,dt,p{color:var(--lg-muted);font-size:12px}
small{display:block;margin-top:4px}
.risk{background:var(--lg-raised);color:var(--lg-text)}
.exit:hover:not(:disabled),[role=alert]{color:var(--lg-danger)}
.foot{justify-content:space-between;padding-top:10px;margin-bottom:-6px}
.foot>button:first-child{color:var(--lg-accent);margin-left:-8px}
dl{display:grid;grid-template-columns:repeat(auto-fit,minmax(155px,1fr));gap:12px;margin:0 0 14px;border-radius:12px;background:var(--lg-raised);padding:14px}
dd{margin:4px 0 0;font-size:13px;overflow-wrap:anywhere}
@media(max-width:620px){.device-row{display:grid;grid-template-columns:auto 1fr auto;gap:6px}.device-row .exit{grid-column:3}.identity>div{gap:4px;font-size:13px}.pager{order:3;width:100%;justify-content:center}.device-head{gap:6px}h2{font-size:16px}}
</style>

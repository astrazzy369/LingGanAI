<script setup lang="ts">
import PublicationDialog from '../components/PublicationDialog.vue'
import {listAnnouncements,type Announcement} from '../services/announcements'
import {ref as noticeRef,nextTick as noticeTick} from 'vue'
const phoneDialog=noticeRef<InstanceType<typeof PublicationDialog>>(),phoneItems=noticeRef<Announcement[]>([]),phoneHint=noticeRef(''),readingNotices=noticeRef(false)
async function phoneNotices(){
 if(readingNotices.value)return
 const epoch=auth.identityEpoch
 phoneHint.value='';readingNotices.value=true
 try{
  const feed=await listAnnouncements<Announcement>(false,0,undefined,'notices')
  if(epoch!==auth.identityEpoch||!auth.user)return
  phoneItems.value=feed.items
  await noticeTick()
  if(feed.items.length)await phoneDialog.value?.open()
  else phoneHint.value='暂无公告'
 }catch{phoneHint.value='公告暂时无法读取，请稍后再试'}finally{readingNotices.value=false}
}
import {warmEditor} from '../pwa/client'
import JobCenter from '../components/JobCenter.vue'
import AccountAlerts from "../components/AccountAlerts.vue"
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import {pageModule} from '../../../shared/module-access'
import NotificationCenter from '../components/NotificationCenter.vue'
import StudioIcon from '../components/StudioIcon.vue'
import { canvasLinks, creationLinks, primaryLinks, searchableLinks } from '../router/navigation'
import { useAuthStore } from '../stores/auth'
import {useNetworkMode} from '../services/community'
const networkMode=useNetworkMode()
const notesOpen=ref(true),canvasOpen=ref(true)
function warmModule(path:string){
 if(!auth.user)return
 if(path==='/app/commerce')warmEditor()
 if(path==='/app/tools/photo-wash')void import('../pages/photo-wash/PhotoWashPage.vue').catch(()=>{})
}
// Only warm executable code on a visible, authorized workspace. Never prefetch private data.
let idleHandle:number|undefined
onMounted(()=>{
 const network=(navigator as Navigator & {connection?:{saveData?:boolean;effectiveType?:string}}).connection
 if(!auth.canOpen('/app/tools/photo-wash')||network?.saveData||network?.effectiveType?.includes('2g'))return
 if('requestIdleCallback' in window)idleHandle=window.requestIdleCallback(()=>{
  if(!document.hidden&&auth.user&&!auth.privacyBlocked&&auth.canOpen('/app/tools/photo-wash'))warmModule('/app/tools/photo-wash')
 },{timeout:3500})
})
onUnmounted(()=>{if(idleHandle!==undefined)window.cancelIdleCallback(idleHandle)})
const route = useRoute()
const router = useRouter()
const auth = useAuthStore()
// A tab can remain open across the expiry boundary or sleep past its timer.
const checkingExpiry = ref(false)
const protectedPage = computed(()=>!!pageModule(route.path))
let expiryTimer:ReturnType<typeof setTimeout>|undefined
let active=true
function scheduleExpiry(){
  clearTimeout(expiryTimer)
  const user=auth.user,expires=user?.membershipExpiresAt
  if(user?.role!=='user'||expires==null)return
  const remaining=expires-Date.now()
  if(remaining>0){
    expiryTimer=setTimeout(scheduleExpiry,Math.min(remaining,2147483647))
  }else if(user.modules?.length || protectedPage.value){
    void checkExpiry()
  }
}
async function checkExpiry(){
  if(checkingExpiry.value)return
  const owner=auth.user?.id
  checkingExpiry.value=true
  try{
    const user=await auth.refresh()
    if(!active||!protectedPage.value)return
    if(!user){window.location.replace('/app/home');return}
    if(user.id===owner && !auth.canEnter(route.path)){
      await router.replace({path:'/forbidden',query:{reason:user.membershipExpiresAt!=null&&user.membershipExpiresAt<=Date.now()?'expired':'membership'}})
    }
  }catch{
    // Keep the protected view covered until we can confirm the current term.
    if(active)expiryTimer=setTimeout(scheduleExpiry,5000)
  }finally{
    checkingExpiry.value=false
  }
}
function resume(){if(document.visibilityState==='visible')scheduleExpiry()}
watch(()=>[auth.user?.id,auth.user?.membershipExpiresAt],scheduleExpiry,{immediate:true})
onMounted(()=>{document.addEventListener('visibilitychange',resume);window.addEventListener('pageshow',resume)})
onUnmounted(()=>{active=false;clearTimeout(expiryTimer);document.removeEventListener('visibilitychange',resume);window.removeEventListener('pageshow',resume)})
const coverModule=computed(()=>protectedPage.value&&(checkingExpiry.value||!auth.canEnter(route.path)))
const search = ref('')
const results = computed(() => searchableLinks.filter(link => link.title.toLowerCase().includes(search.value.trim().toLowerCase())))
watch(() => route.fullPath, () => { search.value = '' })
const insufficient=ref(false)
let dismiss:ReturnType<typeof setTimeout>
function warnMember(){
 clearTimeout(dismiss)
 insufficient.value=true
 dismiss=setTimeout(()=>{insufficient.value=false},2400)
}
onMounted(()=>window.addEventListener('lg-member-denied',warnMember))
onUnmounted(()=>{window.removeEventListener('lg-member-denied',warnMember);clearTimeout(dismiss)})
</script>

<template>
  <a class="skip-link" href="#main-content">跳到主要内容</a>
  <div class="app studio-app" data-app-shell>
    <div v-if="insufficient" class="member-warning" role="status">当前账号没有访问权限</div>
    <aside class="sidebar">
      <RouterLink class="brand" to="/app/home" aria-label="灵感AI 工作台首页"><span class="brand-mark" aria-hidden="true" /><span class="brand-name">灵感AI 社区版</span></RouterLink>
      <nav class="nav" aria-label="主导航">
        <RouterLink class="nav-item" active-class="active" to="/app/home" aria-label="工作台首页" title="工作台首页"><StudioIcon name="home" /><span class="nav-label">工作台首页</span></RouterLink>
        <button class="nav-item folder-link" :aria-expanded="notesOpen" aria-label="笔记创作" @click="notesOpen=!notesOpen"><StudioIcon name="note"/><span class="nav-label">笔记创作</span></button>
        <div v-show="notesOpen" class="creation-navigation" role="group" aria-label="笔记创作分类"><RouterLink v-for="link in creationLinks" :key="link.path" :to="link.path" class="creation-link" active-class="selected" :aria-label="link.title" :title="link.title"><StudioIcon :name="link.icon" /><span>{{ link.title }}</span></RouterLink></div>
        <template v-for="link in primaryLinks" :key="link.path">
          <template v-if="link.path==='/app/commerce'">
            <button class="nav-item folder-link" :aria-expanded="canvasOpen" aria-label="灵感AI画布" @click="canvasOpen=!canvasOpen"><StudioIcon name="layers"/><span class="nav-label">灵感AI画布</span></button>
            <div v-show="canvasOpen" class="creation-navigation" role="group" aria-label="画布分类"><RouterLink v-for="entry in canvasLinks" :key="entry.path" :to="entry.path" class="creation-link" exact-active-class="selected" :aria-label="entry.title" :title="entry.title"><StudioIcon :name="entry.icon"/><span>{{entry.title}}</span></RouterLink></div>
          </template>
          <RouterLink v-else class="nav-item" @pointerenter="warmModule(link.path)" @focus="warmModule(link.path)" active-class="active" :to="link.path" :aria-label="link.title" :title="link.title"><StudioIcon :name="link.icon" /><span class="nav-label">{{ link.title }}</span></RouterLink>
        </template>
      </nav>
      <div class="sidebar-footer" v-if="auth.user">
        <RouterLink to="/app/settings/models" class="nav-item" active-class="active" title="API 与模型" aria-label="API 与模型"><StudioIcon name="layers"/><span class="nav-label">API 与模型</span></RouterLink>
        <RouterLink v-if="auth.user.role==='admin'" to="/admin/dashboard" class="nav-item" title="本机管理" aria-label="本机管理"><StudioIcon name="folder"/><span class="nav-label">本机管理</span></RouterLink>
        <RouterLink to="/app/settings/profile" class="nav-item" active-class="active" title="个人设置" aria-label="个人设置"><StudioIcon name="home"/><span class="nav-label">个人设置</span></RouterLink>
      </div>
    </aside>
    <main id="main-content" class="main studio-content" :class="{'personal-access':route.path==='/app/help'}"  tabindex="-1">
      <header class="shell-toolbar">
        <div id="workspace-home-actions" class="workspace-home-actions">
          <a class="toolbar-action site-home" href="/">回到首页</a>
          <RouterLink v-if="networkMode==='offline'" class="toolbar-action" to="/app/settings/models" title="当前不会请求外部模型，查看本机 API 设置">离线模式</RouterLink>
        </div>
        <div v-if="route.path!=='/app/home'" class="breadcrumb"><RouterLink to="/app/home">工作台</RouterLink><span>/</span><strong>{{ route.meta.title }}</strong></div>
        <div class="shell-tools"><div class="feature-search"><label class="search-box"><StudioIcon name="search" /><input v-model="search" type="search" placeholder="搜索功能" aria-label="搜索功能" autocomplete="off" @keydown.esc="search = ''"></label><div v-if="search.trim()" class="search-results"><RouterLink v-for="link in results" :key="link.path" :to="link.path">{{ link.title }}</RouterLink><p v-if="!results.length">没有找到对应功能</p></div></div><RouterLink v-if="route.path==='/app/home'" class="help-entry" to="/app/help" aria-label="使用教程" title="使用教程"><StudioIcon name="book"/><span>使用教程</span></RouterLink><JobCenter v-if="auth.user"/><AccountAlerts v-if="auth.user" /><NotificationCenter v-if="auth.user"/><RouterLink v-if="auth.user" class="login-link" to="/app/settings/profile" aria-label="个人设置" :title="auth.user.email">{{auth.user.email}}</RouterLink></div></header>
      <div v-show="!coverModule" class="workbench-content"><RouterView v-if="auth.user||route.path==='/app/home'" /></div>
      <div v-if="coverModule" class="workbench-content" role="status"><p>{{checkingExpiry?'正在检查访问权限…':'当前模块暂不可用。'}}</p><button v-if="!checkingExpiry" class="secondary-button" @click="checkExpiry">重新核对权限</button></div>
      <section class="phone-boundary glass-panel"><StudioIcon name="note" /><h1>请使用电脑或平板打开工作台</h1><p>更大的画布，让图片与文字创作更从容。</p><p>手机可通过二维码打开下载页，保存作品或实况照片。</p><RouterLink v-if="auth.user" class="primary" to="/app/help">使用教程</RouterLink><RouterLink v-else class="primary" to="/login">前往登录</RouterLink>
        <template v-if="auth.user"><button type="button" class="primary" :disabled="readingNotices" @click="phoneNotices">公告中心与客服</button><p v-if="phoneHint">{{phoneHint}}</p><PublicationDialog ref="phoneDialog" :items="phoneItems" :key="auth.identityEpoch" @close="phoneItems=[]"/></template>
      </section>
    </main>
  </div>
</template>

<style scoped>
.workspace-home-actions{display:flex;align-items:center;gap:8px;flex:none}
.workspace-home-actions :deep(.toolbar-action){display:inline-flex;align-items:center;justify-content:center;box-sizing:border-box;white-space:nowrap;min-width:76px;height:34px;padding:0 10px;margin:0;color:var(--lg-text);background:var(--lg-field);border:1px solid var(--lg-line);border-radius:9px;font:inherit;font-size:13px;line-height:20px;font-weight:550;text-decoration:none;cursor:pointer}
.workspace-home-actions :deep(.toolbar-action:is(:hover,:focus-visible)){border-color:var(--lg-accent);color:var(--lg-accent)}
.shell-toolbar .shell-tools{margin-left:auto}
@media(max-width:1420px){
 .shell-toolbar .login-link{max-width:110px;overflow:hidden;white-space:nowrap;text-overflow:ellipsis}
 .shell-toolbar .search-box{width:148px}
 .shell-toolbar .shell-tools{gap:7px}
}
@media(max-width:1260px){
 .shell-toolbar .breadcrumb{display:none}
}
@media(min-width:768px) and (max-width:940px){
 .shell-toolbar .login-link{max-width:54px}
 .shell-toolbar .search-box{width:95px}
}
@media(max-width:767px){
 .studio-app .studio-content>.shell-toolbar{display:flex;height:auto;align-self:start;margin:0 0 12px}
 .studio-app .shell-toolbar .shell-tools{display:none}
 .studio-app .studio-content:not(.personal-access){grid-template-rows:auto 1fr}
}

.studio-app header a.guest-entry{display:inline-flex;align-items:center;justify-content:center;box-sizing:border-box;flex:0 0 auto;width:64px;height:34px;padding:6px 9px;border-radius:20px;font-size:13px;font-weight:550;line-height:20px;color:var(--lg-good);background:color-mix(in srgb,var(--lg-field) 70%,transparent);border:1px solid var(--lg-line);text-decoration:none;transition:.18s}
.studio-app header a.guest-entry:is(:hover,:focus-visible){background:var(--lg-good-bg);border-color:var(--lg-good);box-shadow:0 4px 14px #42336514}
.member-warning{position:fixed;top:76px;left:50%;transform:translateX(-50%);padding:12px 22px;background:var(--lg-raised);color:var(--lg-text);border:1px solid var(--lg-line);border-radius:14px;box-shadow:0 8px 32px #0004;z-index:99999;pointer-events:none}

.shell-tools .help-entry{display:flex;align-items:center;gap:6px;white-space:nowrap;border:1px solid var(--lg-line);background:var(--lg-field);color:var(--lg-text);padding:7px 10px;border-radius:9px;font-size:13px;line-height:20px;text-decoration:none}
.shell-tools .help-entry:hover{color:var(--lg-accent);border-color:currentColor}
.help-entry .icon{width:16px;height:16px}
@media(max-width:1420px){
 .shell-toolbar .shell-tools:has(.help-entry){gap:7px}
 .shell-tools:has(.help-entry) .login-link{max-width:90px;overflow:hidden;white-space:nowrap;text-overflow:ellipsis}
 .shell-tools:has(.help-entry) .search-box{width:140px}
}
@media(max-width:1240px){
 .shell-toolbar:has(.help-entry){column-gap:10px}
 .shell-tools:has(.help-entry) .login-link{max-width:60px}
 .shell-tools:has(.help-entry) .search-box{width:108px}
 .help-entry .icon{display:none}
}
@media(max-width:930px){
 .shell-tools:has(.help-entry) .search-box{width:95px}
 .shell-tools:has(.help-entry) .login-link{max-width:40px}
}
</style>

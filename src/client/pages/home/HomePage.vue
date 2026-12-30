<script setup lang="ts">
import QuickImages from './QuickImages.vue'
const mode=ref<'note'|'image'|'reverse'>('note')
const opened=ref(false)
function choose(next:typeof mode.value){
 if(next!=='note'){
  if(!auth.user){void router.push('/app/images');return}
  if(!auth.allow('/app/images'))return
  opened.value=true
 }
 mode.value=next
}
import HomeVersion from '../../components/HomeVersion.vue'
import {useAuthStore} from '../../stores/auth'
const auth=useAuthStore()
import {onMounted,ref,watch,nextTick,computed} from 'vue'
import {providerStatus} from '../../services/providers'
const providerConfigured=ref<boolean|null>(null)
onMounted(async()=>{if(!auth.user)return;try{{const status=await providerStatus();providerConfigured.value=status.mappings.some(m=>m.usable)}}catch{}})
import HomeAnnouncements from '../../components/HomeAnnouncements.vue'
import CreationStatistics from '../../components/CreationStatistics.vue'
import HomeInspirationTemplates from '../../components/HomeInspirationTemplates.vue'
import StudioIcon from '../../components/StudioIcon.vue'
import {useRouter} from 'vue-router'
import {sendHomeSource} from '../../services/note-creation-state'
import {creationLinks} from '../../router/navigation'
import NoteQuality from '../../components/NoteQuality.vue'

const router=useRouter(),text=ref(''),hd=ref(true),price=ref<number>(),busy=ref(false)
const entries=computed(()=>creationLinks.slice(0,3))
const target=ref('/app/full-note')
const copyOnly=computed(()=>target.value==='/app/copywriting')
const tools=[...creationLinks,{title:'Live 图创作',path:'/app/live',icon:'video'},{title:'批量洗图',path:'/app/tools/photo-wash',icon:'image'},{title:'一周内容',path:'/app/products?view=plans',icon:'calendar'}]
const updates=ref<InstanceType<typeof HomeAnnouncements>>(),revision=ref(0)
// Watch stable values, not the fresh user object returned by a session check.
const identity=[()=>auth.user?.id,()=>auth.identityEpoch] as const
watch([...identity,()=>auth.canOpen('/app/images')],()=>{
 mode.value='note';opened.value=false
 text.value='';price.value=undefined;hd.value=true
 if(!entries.value.some(item=>item.path===target.value))target.value=entries.value[0]?.path??''
},{immediate:true})
watch([()=>auth.user?.id,()=>router.currentRoute.value.query.quick],([user,q])=>{
 if(q!=='image'&&q!=='reverse')return
 if(user)choose(q)
 else void router.replace({path:'/app/home',query:{account:'login',redirect:'/app/home?quick='+q}})
},{immediate:true})
async function launch(direct=false){
 const path=direct?'/app/images':target.value
 if(!auth.user){await router.push(path);return}
 if(busy.value||!auth.user||!auth.allow(path)||!entries.value.some(item=>item.path===path))return
 if(!direct&&!copyOnly.value&&!auth.user.modules?.includes(hd.value?'hd':'parse')){auth.denied();return}
 if(!direct&&(!text.value.trim()||!copyOnly.value&&hd.value&&price.value===undefined))return
 busy.value=true
 const clear=sendHomeSource({userId:auth.user.id,epoch:auth.identityEpoch,path,text:direct?'':text.value,hd:!copyOnly.value&&hd.value,price:copyOnly.value?undefined:price.value,direct})
 try{await router.push(path);await nextTick()}finally{clear();busy.value=false}
}
</script>
<template>
 <div class="lg-home">
  <HomeVersion v-if="auth.user" @logs="updates?.open()" @refresh="revision++"/>
  <section class="lg-summit" aria-labelledby="hero-title">
   <div class="lg-switch">
    <RouterLink to="/app/commerce">灵感AI画布</RouterLink>
    <button v-for="item in (['note','image','reverse'] as const)" :key="item" :aria-pressed="mode===item" @click="choose(item)">{{item==='note'?'笔记创作':item==='image'?'AI 图片':'反推提示词'}}</button>
   </div>
   <h1 id="hero-title">今天，想创作什么？</h1>
   <QuickImages v-if="opened&&auth.user" v-show="mode!=='note'" :key="auth.identityEpoch" :mode="mode" @image="choose('image')"/>
   <form v-if="entries.length" v-show="mode==='note'" class="lg-composer" @submit.prevent="launch()">
    <div class="lg-paste"><StudioIcon name="link"/><textarea v-model="text" rows="2" aria-label="粘贴小红书笔记链接或分享文字" placeholder="粘贴小红书笔记链接或分享文字" :disabled="busy" /><button v-if="text" type="button" aria-label="清空笔记链接" @click="text=''">×</button></div>
    <div class="lg-source">
     <button v-if="!auth.user||!copyOnly" type="button" :disabled="busy" @click="launch(true)">＋ 添加参考图</button>
     <select v-model="target" :disabled="busy" aria-label="选择创作类型"><option v-for="item in entries" :key="item.path" :value="item.path">{{item.title}}</option></select>
     <button class="lg-go" :disabled="busy||!!auth.user&&(!text.trim()||!copyOnly&&hd&&price===undefined)">一键解析 <StudioIcon name="arrow"/></button>
    </div>
    <NoteQuality v-if="auth.user&&text.trim()&&!copyOnly" :key="auth.identityEpoch" v-model="hd" :disabled="busy" @price="price=$event"/>
   </form>
   <nav class="lg-quick" aria-label="创作工具"><RouterLink v-for="tool in tools" :key="tool.path" :to="tool.path"><StudioIcon :name="tool.icon"/>{{tool.title}}</RouterLink></nav>
  </section>
  <p v-if="providerConfigured===false" class="model-reminder glass-panel">尚未绑定个人模型。<RouterLink to="/app/settings/models">添加 API 密钥并选择模型 →</RouterLink></p>
  <RouterLink v-if="auth.user&&!auth.canOpen('/app/assets')" to="/app/assets" class="glass-panel guest-locked">精选灵感模板 →</RouterLink>
  <HomeInspirationTemplates v-if="auth.user&&auth.canOpen('/app/assets')"/>
  <section v-if="auth.user" class="lg-overview" aria-label="创作概览"><HomeAnnouncements :revision="revision"/><HomeAnnouncements ref="updates" updates :revision="revision"/><CreationStatistics/></section>
 </div>
</template>

<script setup lang="ts">
import {onMounted,onBeforeUnmount,ref,watch} from 'vue'
import {useRouter} from 'vue-router'
import {useAuthStore} from '../stores/auth'
import {listTemplates,getTemplate,useTemplate,templateUseStorageKey,getTemplateUseKey,clearTemplateUseKey,type TemplateCard} from '../services/inspiration-templates'
import InspirationTemplateCard from './InspirationTemplateCard.vue'
import StudioIcon from './StudioIcon.vue'
const auth=useAuthStore(),router=useRouter(),owner=auth.user?.id
const items=ref<TemplateCard[]>([]),loading=ref(false),error=ref(''),usingId=ref('')
let alive=true,serial=0,controller=new AbortController()
const valid=(epoch:number,turn:number)=>alive&&auth.user?.id===owner&&auth.identityEpoch===epoch&&serial===turn&&!controller.signal.aborted
async function load(){
 if(!alive||auth.user?.id!==owner||loading.value)return
 const epoch=auth.identityEpoch,turn=++serial;loading.value=true;error.value=''
 try{const result=await listTemplates({tab:'featured',publicOnly:true,limit:4},controller.signal);if(valid(epoch,turn))items.value=result.items}
 catch(e){if(valid(epoch,turn))error.value=e instanceof Error?e.message:'暂时无法读取精选模板'}finally{if(valid(epoch,turn))loading.value=false}
}
async function create(card:TemplateCard,kind:'images'|'full-note'='images'){
 if(!auth.allow('/app/'+kind))return
 if(!alive||auth.user?.id!==owner||usingId.value||!card.available)return
 const epoch=auth.identityEpoch,turn=serial;usingId.value=card.id;error.value=''
 try{
  // Published cover URLs already identify the displayed image. The use endpoint
  // validates the expected version, permissions and full media set on every new task.
  const cover=card.origin==='public'&&card.imageUrl?.match(/\/images\/(\d+)\?version=(\d+)$/)
  let index=cover&&Number(cover[2])===card.version?Number(cover[1]):undefined
  if(index===undefined){
   const detail=await getTemplate(card.id,card.origin,controller.signal);if(!valid(epoch,turn))return
   if(detail.version!==card.version)throw new Error('模板已更新，请重新读取精选模板后再使用')
   index=detail.images.find(image=>image.available)?.index
   if(index===undefined)throw new Error('模板图片暂不可用，请选择其他模板')
  }
  const scope=templateUseStorageKey(owner??'',card,kind,index),id=getTemplateUseKey(scope)
  const result=await useTemplate(card,kind,auth.csrfToken,id,index,controller.signal);if(!valid(epoch,turn))return
  const navigation=await router.push({path:kind==='full-note'?'/app/full-note':'/app/images',query:{task:result.task.id}})
  // A successful route change unmounts this component before push resolves.
  // The confirmed owner's key still needs clearing so a later click is new.
  if(!navigation)clearTemplateUseKey(scope)
 }
 catch(e){if(valid(epoch,turn))error.value=e instanceof Error?e.message:'创建未确认，再次点击会查询同一次请求'}finally{if(valid(epoch,turn))usingId.value=''}
}
// A focus check replaces auth.user even when the same session is still active.
watch([()=>auth.user?.id,()=>auth.identityEpoch],()=>{
 serial++
 controller.abort()
 controller=new AbortController()
 loading.value=false
 usingId.value=''
 items.value=[]
 error.value=''
 if(auth.user?.id===owner)void load()
},{flush:'sync'})
onMounted(()=>void load())
onBeforeUnmount(()=>{alive=false;serial++;controller.abort()})
</script>
<template>
 <article class="panel home-inspiration" aria-label="首页灵感模板">
  <div class="panel-heading"><h2><StudioIcon name="flame"/>灵感模板</h2><RouterLink class="subtle-link" to="/app/assets">查看更多 <StudioIcon name="arrow"/></RouterLink></div>
  <p class="home-template-intro">精选小红书、Instagram、Pinterest 摄影与构图参考</p>
  <p v-if="error" role="alert" class="data-error">{{error}} <button type="button" class="text-button" :disabled="loading||!!usingId" @click="load">重新读取</button></p>
  <div v-if="items.length" class="home-template-grid" :aria-busy="!!usingId"><InspirationTemplateCard v-for="card in items" :key="card.id" :card="card" compact :disabled="!!usingId" @use="create(card,$event)" @open="router.push({path:'/app/assets',query:{template:card.id}})"/></div>
  <div v-else class="home-template-empty"><StudioIcon name="image"/><p>{{loading?'正在读取精选模板…':error?'暂时无法展示精选模板':'精选模板将在管理员发布后展示'}}</p><RouterLink to="/app/assets">{{loading?'浏览模板库':'采集自己的灵感 →'}}</RouterLink></div>
 </article>
</template>
<style scoped>
.home-inspiration{min-width:0;height:auto!important;min-height:304px;padding:24px;overflow:hidden}.home-inspiration .panel-heading{margin-bottom:8px}.home-template-intro{font-size:12px;color:var(--lg-muted);margin:0 0 16px;line-height:1.6}.home-template-grid{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:9px}.home-template-empty{display:grid;place-items:center;text-align:center;padding:30px 10px;color:var(--lg-muted);font-size:13px}.home-template-empty>.icon{width:30px;height:30px;margin-bottom:8px}.home-template-empty a{color:var(--lg-accent);font-size:12px}.home-inspiration .data-error{font-size:12px;line-height:1.7}.home-template-grid[aria-busy=true]{pointer-events:none;opacity:.7}@media(max-width:1150px){.home-template-grid{grid-template-columns:repeat(2,minmax(0,1fr))}}@media(max-width:700px){.home-inspiration{padding:18px}}
</style>

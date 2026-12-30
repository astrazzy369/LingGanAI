<script setup lang="ts">
import DisplayPreview from './DisplayPreview.vue'
import InspirationPager from './InspirationPager.vue'
import {previewUrl} from '../services/preview'
import {onBeforeUnmount,ref,watch} from 'vue'
import {useRouter} from 'vue-router'
import {useAuthStore} from '../stores/auth'
import {listTemplateCategories,type TemplateCategory,listTemplates,useTemplate,getTemplateUseKey,templateUseStorageKey,clearTemplateUseKey,templateKey,templatePlatformName,type TemplateCard} from '../services/inspiration-templates'
import type {BusinessRecord} from '../services/business'
import type {TemplateTarget} from '../../shared/template-target'
const props=defineProps<{disabled:boolean;prepare:()=>Promise<false|true|TemplateTarget>;apply:(record:BusinessRecord)=>Promise<void>}>()
const auth=useAuthStore(),router=useRouter(),dialog=ref<HTMLDialogElement>()
const tab=ref<'featured'|'favorites'>('featured'),search=ref(''),query=ref(''),cards=ref<TemplateCard[]>([])
const loading=ref(false),using=ref(''),problem=ref(''),page=ref(1)
const total=ref(0),readingCategories=ref(false)
const categories=ref<TemplateCategory[]>([]),categoryId=ref(''),categoryError=ref('')
let controller:AbortController|undefined,categoryController:AbortController|undefined
async function loadCategories(){
 categoryController?.abort()
 categoryController=new AbortController()
 const signal=categoryController.signal
 readingCategories.value=true;categoryError.value=''
 try{
  const data=await listTemplateCategories(signal)
  if(!signal.aborted)categories.value=data.items.filter(c=>c.enabled)
 }catch(e){if(!signal.aborted)categoryError.value=(e as Error).message}
 finally{if(!signal.aborted)readingCategories.value=false}
}
function close(){
 categoryController?.abort();categories.value=[];controller?.abort();dialog.value?.close();cards.value=[];loading.value=false;using.value='';problem.value=''
}
watch(()=>auth.identityEpoch,close,{flush:'sync'})
onBeforeUnmount(close)
async function load(n=1):Promise<void>{
 if(using.value)return
 controller?.abort()
 controller=new AbortController()
 const signal=controller.signal
 loading.value=true;problem.value=''
 if(n===1){cards.value=[];query.value=search.value.trim();page.value=1;total.value=0}
 try{
  const data=await listTemplates({tab:tab.value,categoryId:categoryId.value,q:query.value,offset:(n-1)*20,limit:20},signal)
  if(signal.aborted)return
  if(n>Math.max(1,Math.ceil(data.total/20)))return await load(Math.max(1,Math.ceil(data.total/20)))
  cards.value=data.items;page.value=n
  total.value=data.total
 }catch(e){if(!signal.aborted)problem.value=(e as Error).message}finally{if(!signal.aborted)loading.value=false}
}
function resetFilters(){
 categoryId.value='';search.value='';void load()
}
function open(){
 if(!auth.allow('/app/assets'))return
 tab.value='featured';search.value='';categoryId.value='';void loadCategories()
 dialog.value?.showModal();void load()
}
async function choose(card:TemplateCard){
 if(!auth.user||!controller||props.disabled||using.value||loading.value||!card.available)return
 const signal=controller.signal
 using.value=templateKey(card);problem.value=''
 try{
  const prepared=await props.prepare()
  if(!prepared||signal.aborted){if(!signal.aborted)problem.value='当前任务暂时无法切换，请先保存或处理冲突';return}
  const target=prepared===true?undefined:prepared
  const slot=templateUseStorageKey(auth.user.id,card,'images',0,true)+(target?'@'+target.id+':'+target.version:'')
  const result=await useTemplate(card,'images',auth.csrfToken,getTemplateUseKey(slot),0,signal,true,target)
  if(signal.aborted)return
  if(target)await props.apply(result.task)
  else{
   const failed=await router.push({path:'/app/images',query:{task:result.task.id}})
   if(failed)throw Error('任务未切换，请检查当前草稿再重试')
  }
  clearTemplateUseKey(slot)
  close()
 }catch(e){if(!signal.aborted)problem.value=(e as Error).message}
 finally{if(!signal.aborted)using.value=''}
}
</script>
<template>
 <button type="button" class="open-templates" aria-haspopup="dialog" :disabled="disabled" @click="open">
  <svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="5" width="18" height="15" rx="3"/><path d="m4 17 5-5 4 4 3-3 5 5"/><circle cx="15" cy="9" r="1"/></svg>
  从灵感模板选图
 </button>
 <Teleport to="body"><dialog class="template-chooser" aria-label="选择灵感模板" ref="dialog" @cancel.prevent="!using&&close()">
  <header><strong>选择灵感模板</strong><button type="button" :disabled="!!using" aria-label="关闭模板选择" @click="close">×</button></header>
  <div class="tools">
   <button type="button" :disabled="!!using" :aria-pressed="tab==='featured'" @click="tab='featured';load()">全部模板</button>
   <button type="button" :disabled="!!using" :aria-pressed="tab==='favorites'" @click="tab='favorites';load()">我的收藏</button>
   <form @submit.prevent="load()"><input v-model="search" type="search" placeholder="搜索模板关键词" aria-label="搜索模板关键词" maxlength="100" :disabled="!!using"><button :disabled="!!using">搜索</button></form>
  </div>
  <div class="category-panel" role="group" aria-label="模板类目">
   <div class="category-summary">
    <strong>类目筛选</strong>
    <select v-model="categoryId" aria-label="选择模板类目" :disabled="!!using||readingCategories" @change="load()">
     <option value="">全部类目</option>
     <option v-for="c in categories" :key="c.id" :value="c.id">{{c.name}}</option>
    </select>
    <span role="status">{{readingCategories?'正在读取类目…':loading?'正在筛选…':problem?'':'共 '+total+' 个模板'}}</span>
    <button v-if="categoryId||query" type="button" :disabled="!!using" @click="resetFilters">清空筛选</button>
   </div>
   <div class="category-strip">
    <button type="button" :disabled="!!using" :aria-pressed="!categoryId" @click="categoryId='';load()">全部类目</button>
    <button v-for="c in categories" :key="c.id" type="button" :disabled="!!using" :aria-pressed="categoryId===c.id" @click="categoryId=c.id;load()">{{c.name}}</button>
   </div>
  </div>
  <p v-if="categoryError" role="alert">类目读取失败，{{categoryError}} <button @click="loadCategories">重试</button></p>
  <p>整组参考图按原顺序带入当前空白任务。已有创作内容时另开任务，保留原草稿。</p>
  <p v-if="problem" role="alert">{{problem}} <button @click="load()">重新读取</button></p>
  <section :key="tab+categoryId+query+page">
   <div class="wall">
    <button type="button" v-for="card in cards" :key="templateKey(card)" :disabled="!card.available||!!using||loading" @click="choose(card)">
     <div><DisplayPreview decoding="async" v-if="card.imageUrl" :src="card.previewData||previewUrl(card.imageUrl)" :alt="card.name" loading="lazy"/><small>{{templatePlatformName(card.platform)}}</small><b>{{card.imageCount}} 张</b></div>
     <strong>{{card.name}}</strong><span>{{!card.available?'图片不可用':using===templateKey(card)?'正在导入…':'使用整组图片 →'}}</span>
    </button>
   </div>
   <p v-if="loading">正在读取模板…</p><p v-else-if="!problem&&!cards.length">{{query||categoryId?'没有找到相关模板':tab==='favorites'?'还没有收藏的模板':'暂无可用模板'}}</p>
  </section>
  <InspirationPager :page="page" :pages="Math.ceil(total/20)" :busy="loading||!!using" @change="load"/>
 </dialog></Teleport>
</template>
<style scoped>
button.open-templates{display:inline-flex;gap:4px;align-items:center;justify-content:center;border-radius:6px;border:1px solid var(--lg-line);background:var(--lg-field);color:var(--lg-text);padding:4px 8px;cursor:pointer;font:inherit;font-size:12px;line-height:1.5;white-space:nowrap}
.open-templates svg{width:14px;height:14px;stroke:currentColor;stroke-width:1.7;fill:none}
.open-templates:enabled:hover{border-color:var(--lg-edge);background:var(--lg-raised)}
.template-chooser{margin:auto;border:0;border-radius:20px;padding:22px;width:min(940px,94vw);max-height:86dvh;box-sizing:border-box;color:var(--lg-text);box-shadow:0 18px 90px #231d3933}
.template-chooser::backdrop{background:#17132955;backdrop-filter:blur(4px)}
.template-chooser button{background:none;color:inherit;cursor:pointer;border:0;font-size:14px}
header,.tools,form{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
header{font-size:20px;justify-content:space-between;margin-bottom:18px}
header button{font-size:22px!important}
.category-panel{margin-top:14px;border:1px solid var(--lg-line);border-radius:12px;padding:12px;background:var(--lg-field)}
.category-summary{display:flex;gap:12px;align-items:center;flex-wrap:wrap;font-size:14px}
.category-summary span{font-size:12px;color:var(--lg-muted)}
.category-summary button{margin-left:auto;color:var(--lg-accent);font-size:13px}
.category-summary select{display:none}
.category-strip{display:flex;flex-wrap:wrap;gap:5px;margin-top:8px}
@media(max-width:960px),(max-height:650px){
 .category-strip{display:none}
 .category-summary select{display:block;flex:1;min-width:90px;max-width:200px;color:var(--lg-text);background:var(--lg-surface);border:1px solid var(--lg-line);border-radius:7px;padding:7px}
 .category-summary{gap:8px}
 .category-panel{padding:8px}
 .category-summary span{display:none}
}
.template-chooser[open]{display:flex;flex-direction:column}
.template-chooser section{min-height:120px}

.category-strip button{padding:6px 10px;border-radius:7px;color:var(--lg-muted);font-size:13px}
.category-strip button:hover,.category-strip button[aria-pressed=true]{background:var(--lg-tint);color:var(--lg-accent)}
.category-strip button[aria-pressed=true]{font-weight:650;box-shadow:inset 0 0 0 1px currentColor}
.tools button{padding:8px 12px;border-radius:8px}
.tools button[aria-pressed=true]{background:var(--lg-action);color:var(--lg-inverse)}
form{margin-left:auto}
input{padding:9px;border:1px solid var(--lg-line);border-radius:8px}
p{font-size:13px;margin:14px 0;color:var(--lg-muted)}
p[role=alert]{color:var(--lg-accent)}
section{overflow:auto;max-height:56dvh;overscroll-behavior:contain}
.wall{display:grid;grid-template-columns:repeat(5,minmax(0,1fr));gap:15px}
.wall button{padding:0 0 10px;min-width:0;text-align:left}
.wall div{position:relative;aspect-ratio:3/4;background:var(--lg-raised);overflow:hidden;border-radius:10px}
img{width:100%;height:100%;object-fit:cover}
small,b{position:absolute;padding:3px 7px;font-size:11px;border-radius:8px}
small{left:8px;top:8px;background:color-mix(in srgb,var(--lg-surface) 88%,transparent)}
b{right:8px;bottom:8px;color:white;background:#19162499}
.wall strong{display:block;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;margin:9px 0}
.wall span{display:block;text-align:center;padding:8px;border-radius:8px;color:var(--lg-accent);background:var(--lg-tint);font-size:13px}
.wall button:hover span{background:var(--lg-ice);color:var(--lg-inverse)}

@media(max-width:800px){.wall{grid-template-columns:repeat(3,minmax(0,1fr))}}
@media(max-width:540px){.wall{grid-template-columns:repeat(2,minmax(0,1fr))}form{margin:0;width:100%;flex-wrap:nowrap}input{min-width:0;flex:1}.template-chooser{padding:14px}}
</style>
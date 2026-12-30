<script setup lang="ts">
import DisplayPreview from '../../components/DisplayPreview.vue'
import NoteTextReview from "../../components/NoteTextReview.vue"
import InspirationPager from '../../components/InspirationPager.vue'
import {previewUrl} from '../../services/preview'
import {computed,onBeforeUnmount,onMounted,ref,watch} from 'vue'
import {onBeforeRouteLeave,useRoute,useRouter} from 'vue-router'
import {useAuthStore} from '../../stores/auth'
import NoteTrash from './NoteTrash.vue'
import CardGrid from '../../components/CardGrid.vue'
import InspirationTemplateCard from '../../components/InspirationTemplateCard.vue'
import {api,ApiError} from '../../services/auth'
import {getRecord} from '../../services/business'
import ImportBatchPublisher from '../../components/ImportBatchPublisher.vue'
import HotTitlePublisher from '../../components/HotTitlePublisher.vue'
import TemplatePublisher from '../../components/TemplatePublisher.vue'
import InspirationCaptureDialog from '../../components/InspirationCaptureDialog.vue'
import {clearTemplateUseKey,createTemplateScope,getTemplate,getTemplateUseKey,listTemplateCategories,listTemplates,recordTemplateView,setImportCategory,setTemplateFavorite,templateKey,templatePlatformName,templateUseStorageKey,useTemplate,type TemplateCard,type TemplateCategory,type TemplateDetail,type TemplateUseKind} from '../../services/inspiration-templates'
const auth=useAuthStore(),router=useRouter(),route=useRoute()
const tab=ref<'featured'|'favorites'|'recent'|'imported'>('featured'),platform=ref(''),categoryId=ref(''),q=ref(''),search=ref(''),sort=ref<'recommended'|'newest'>('recommended')
const shuffling=ref(false)
async function shuffleAll(){
 if(!isAdmin.value||shuffling.value)return
 shuffling.value=true
 try{
  await api('/admin/inspiration-templates/shuffle',{method:'POST',csrf:auth.csrfToken,body:{},signal:accountController.signal})
  if(sort.value==='recommended')await load()
  else sort.value='recommended'
  message.value='已更新所有用户的精选模板推荐顺序'
 }catch(e){if(!isAbort(e))error.value=text(e)}
 finally{shuffling.value=false}
}
const importSort=ref<'newest'|'oldest'>('newest')
const showTrash=ref(false)
const activeSort=computed(()=>tab.value==='imported'?importSort.value:sort.value)
function enterTab(value:typeof tab.value){
 if(value==='imported'&&tab.value!==value)importSort.value='newest'
 tab.value=value
}
function restored(){
 showTrash.value=false
 message.value='已恢复笔记，原图和导入时间已保留。'
 void load()
}
const tabs=[['featured','精选模板'],['favorites','我的收藏'],['recent','最近浏览'],['imported','我导入的笔记']] as const
const platforms=[['','全部'],['xiaohongshu','小红书'],['instagram','Instagram'],['pinterest','Pinterest']]
const items=ref<TemplateCard[]>([]),categories=ref<TemplateCategory[]>([]),loading=ref(false),error=ref(''),categoryError=ref(''),detailError=ref(''),message=ref(''),total=ref(0),importedCount=ref<number|null>(null),captureOpen=ref(false),captureGuarded=ref(false),favoriteBusy=ref<string[]>([]),using=ref(false),detailLoading=ref(false),detail=ref<TemplateDetail>(),detailDialog=ref<HTMLDialogElement>(),selectedImage=ref(0)
const identity=()=>auth.user?.id+':'+auth.identityEpoch
const listScope=createTemplateScope(),detailScope=createTemplateScope(),categoryScope=createTemplateScope()
let alive=true,accountController=new AbortController(),lastPage=1
let favoriteRevision=0
const favoriteUpdates=new Map<string,{favorite:boolean;revision:number}>()
const ownerCurrent=(owner:string)=>alive&&identity()===owner&&!accountController.signal.aborted
const isAbort=(e:unknown)=>e instanceof Error&&e.name==='AbortError'
const text=(e:unknown)=>e instanceof Error?e.message:'操作未完成，请重试'
const hasCaptureUpdates=ref(false)
const pageSize=20,currentPage=ref(1),galleryStart=ref<HTMLElement>()
const pageCount=computed(()=>Math.max(1,Math.ceil(total.value/pageSize)))
async function turnPage(n:number){
 if(loading.value||n===currentPage.value||n<1||n>pageCount.value)return
 await load(n)
 if(currentPage.value===Math.min(n,pageCount.value)&&!error.value)galleryStart.value?.scrollIntoView({block:'start'})
}
async function load(n=1,keep=false):Promise<void>{
 const request=listScope.begin(identity()),startedFavorites=favoriteRevision
 lastPage=n
 loading.value=true
 error.value=''
 if(!keep){
  selectedImports.value=[]
  deleteNotice.value=''
  if(n===1){hasCaptureUpdates.value=false;items.value=[];total.value=0;currentPage.value=1}
 }
 try{
  const page=await listTemplates({tab:tab.value,platform:platform.value,categoryId:categoryId.value,q:search.value,sort:activeSort.value,shuffle:tab.value==='featured'&&!categoryId.value&&sort.value==='recommended'?1:undefined,limit:pageSize,offset:(n-1)*pageSize},request.signal)
  if(!request.current()||request.identity!==identity())return
  if(tab.value==='favorites'&&favoriteRevision!==startedFavorites)return await load(Math.min(n,pageCount.value),true)
  total.value=page.total
  if(n>pageCount.value)return await load(pageCount.value,true)
  currentPage.value=n
  const seen=new Set<string>()
  items.value=page.items.map(item=>{
   const changed=favoriteUpdates.get(templateKey(item))
   return changed&&changed.revision>startedFavorites?{...item,favorite:changed.favorite}:item
  }).filter(item=>{
   const key=templateKey(item)
   if(seen.has(key)||tab.value==='favorites'&&!item.favorite)return false
   seen.add(key)
   return true
  })
  importedCount.value=page.importedCount??null
 }catch(e){if(request.current()&&!isAbort(e))error.value=text(e)}
 finally{if(request.current())loading.value=false}
}
const isAdmin=computed(()=>auth.user?.role==='admin')
const titleGrant=ref(false),canAddTitles=computed(()=>isAdmin.value||titleGrant.value)
const publisher=ref<{current?:TemplateDetail;source?:TemplateDetail;assetIds?:string[]}>()
const savingCategory=ref('')
async function classify(card:TemplateCard,event:Event){
 const select=event.target as HTMLSelectElement
 const nextCategory=select.value||null,owner=identity()
 select.value=card.categoryId??''
 if(actionsBusy.value||!card.importEntry||card.origin!=='personal'||nextCategory===card.categoryId)return
 savingCategory.value=card.id
 error.value=message.value=''
 try{
  const saved=await setImportCategory(card,nextCategory,auth.csrfToken,accountController.signal)
  if(!ownerCurrent(owner))return
  const categoryName=categories.value.find(c=>c.id===saved.categoryId)?.name??null
  for(const item of [...items.value,detail.value]){
   if(item?.origin==='personal'&&item.id===card.id&&item.version<saved.version)Object.assign(item,saved,{categoryName})
  }
  message.value=categoryName?'已保存到「'+categoryName+'」':'已移除笔记类目'
  if(loading.value||categoryId.value)await load()
 }catch(e){if(ownerCurrent(owner)&&!isAbort(e))error.value=text(e)}
 finally{if(ownerCurrent(owner))savingCategory.value=''}
}
const titleSource=ref<TemplateCard>(),openingSource=ref(false)
function addTitle(card:TemplateCard){
 if(!canAddTitles.value||!card.importEntry||card.origin!=='personal')return
 closeDetail()
 titleSource.value=card
}
function titleAdded(count:number){
 titleSource.value=undefined
 message.value='已上架 '+count+' 条热门标题，可在「笔记创作 → 热门标题」查看。'
}
async function publishImport(card:TemplateCard){
 if(!isAdmin.value||card.origin!=='personal'||!card.importEntry||actionsBusy.value)return
 const owner=identity()
 openingSource.value=true
 error.value=detailError.value=message.value=''
 try{
  const [source,record]=await Promise.all([getTemplate(card.id,'personal',accountController.signal),getRecord('inspiration-posts',card.id)])
  if(!ownerCurrent(owner)||!isAdmin.value)return
  if(!source.importEntry||source.version!==record.version||source.version!==card.version)throw Error('导入笔记已更新，请刷新后重新选择')
  closeDetail()
  publisher.value={source,assetIds:record.data.assetIds??[]}
 }catch(e){
  if(ownerCurrent(owner)&&!isAbort(e)){
   if(detail.value)detailError.value=text(e)
   else error.value=text(e)
  }
 }finally{if(ownerCurrent(owner))openingSource.value=false}
}
async function editCard(card:TemplateCard){
 const owner=identity()
 coverLoading.value=true
 try{
  const current=await getTemplate(card.id,'public',accountController.signal)
  if(ownerCurrent(owner))editPublic(current)
 }catch(e){if(ownerCurrent(owner)&&!isAbort(e))error.value=text(e)}
 finally{if(ownerCurrent(owner))coverLoading.value=false}
}
function editPublic(card:TemplateDetail){
 if(!isAdmin.value||card.origin!=='public')return
 closeDetail()
 publisher.value={current:card}
}
function published(card:TemplateDetail){
 const editing=!!publisher.value?.current
 publisher.value=undefined
 message.value='「'+card.name+'」'+(editing?'已更新':'已发布到精选模板')
 if(!editing){
  const reload=tab.value==='featured'&&!platform.value&&!categoryId.value&&sort.value==='newest'
  tab.value='featured'
  q.value=search.value=categoryId.value=platform.value=''
  sort.value='newest'
  if(!reload)return
 }
 void load()
}
async function loadCategories(){
 const request=categoryScope.begin(identity())
 categoryError.value=''
 for(let attempt=0;attempt<2&&request.current()&&request.identity===identity();attempt++){
  try{
   const result=await listTemplateCategories(request.signal)
   if(request.current()&&request.identity===identity()){
    categories.value=result.items.filter(item=>item.enabled)
    titleGrant.value=!!result.canAddTitles
   }
   return
  }catch(e){
   if(!request.current()||isAbort(e)||request.identity!==identity())return
   if(attempt||e instanceof ApiError&&e.status<500){categoryError.value=text(e);return}
   await new Promise(resolve=>setTimeout(resolve,450))
  }
 }
}
function applySearch(){search.value=q.value.trim();void load()}
watch([tab,platform,categoryId,activeSort],()=>{closeDetail();void load()})
function update(card:TemplateCard,values:Partial<TemplateCard>){items.value=items.value.map(item=>templateKey(item)===templateKey(card)?{...item,...values}:item);if(detail.value&&templateKey(detail.value)===templateKey(card))detail.value={...detail.value,...values}}
async function favorite(card:TemplateCard){const key=templateKey(card),owner=identity();if(actionsBusy.value||favoriteBusy.value.includes(key))return;favoriteBusy.value.push(key);error.value='';listScope.invalidate();loading.value=false
 try{const result=await setTemplateFavorite(card,!card.favorite,auth.csrfToken,accountController.signal);if(!ownerCurrent(owner))return;favoriteUpdates.set(key,{favorite:result.favorite,revision:++favoriteRevision});update(card,{favorite:result.favorite});if(tab.value==='favorites'&&!result.favorite){items.value=items.value.filter(item=>templateKey(item)!==key);total.value=Math.max(0,total.value-1);if(!loading.value&&(currentPage.value!==pageCount.value||items.value.length<total.value-(currentPage.value-1)*pageSize))await load(Math.min(currentPage.value,pageCount.value),true)}}catch(e){if(ownerCurrent(owner)&&!isAbort(e))error.value=text(e)}finally{if(ownerCurrent(owner))favoriteBusy.value=favoriteBusy.value.filter(item=>item!==key)}}
async function openDetail(card:Pick<TemplateCard,'id'|'origin'>){const request=detailScope.begin(identity()),csrf=auth.csrfToken;detail.value=undefined;detailError.value='';selectedImage.value=0;detailLoading.value=true;if(!detailDialog.value?.open)detailDialog.value?.showModal()
 try{const result=await getTemplate(card.id,card.origin,request.signal);if(!request.current()||request.identity!==identity())return;detail.value=result;selectedImage.value=result.images.find(image=>image.available)?.index??0;const view=await recordTemplateView(result,csrf,request.signal);if(!request.current()||request.identity!==identity())return;update(result,{viewedAt:view.viewedAt})}catch(e){if(request.current()&&!isAbort(e))detailError.value=text(e)}finally{if(request.current())detailLoading.value=false}}
function closeDetail(){detailScope.invalidate();detailDialog.value?.close();detail.value=undefined;detailLoading.value=false;detailError.value=''}
const activeImage=computed(()=>detail.value?.images.find(image=>image.index===selectedImage.value))
const useRetry=ref<{card:TemplateCard;kind:TemplateUseKind;index:number}|null>(null)
const deleteDialog=ref<HTMLDialogElement>(),deleteTarget=ref<TemplateCard>(),deleting=ref(false),deleteError=ref('')
function canDelete(card:TemplateCard){
 if(card.origin==='personal')return tab.value==='imported'&&!!card.importEntry
 return card.origin==='public'&&isAdmin.value
}
const selectedImports=ref<string[]>([]),pendingImports=ref<TemplateCard[]>([]),deleteNotice=ref(''),removedCount=ref(0)
watch(deleteNotice,(value,_,clean)=>{
 if(!value||value.includes('未删除'))return
 const timer=setTimeout(()=>deleteNotice.value='',4000)
 clean(()=>clearTimeout(timer))
})
const importedCards=computed(()=>items.value.filter(card=>card.origin==='personal'&&canDelete(card)))
const checkedCards=computed(()=>importedCards.value.filter(card=>selectedImports.value.includes(card.id)))
const canRemove=computed(()=>!actionsBusy.value&&!loading.value&&!favoriteBusy.value.length)
const batch=ref<{mode:'templates'|'titles';cards:TemplateCard[]}>()
function startBatch(mode:'templates'|'titles'){
 if(!isAdmin.value||!canRemove.value||!checkedCards.value.length||!categories.value.length)return
 message.value=error.value=''
 batch.value={mode,cards:[...checkedCards.value]}
}
function endBatch(completed:string[],summary:string){
 batch.value=undefined
 selectedImports.value=selectedImports.value.filter(id=>!completed.includes(id))
 message.value=summary
}
function toggleImports(){
 selectedImports.value=checkedCards.value.length===importedCards.value.length?[]:importedCards.value.map(card=>card.id)
}
function askDelete(card:TemplateCard,group?:TemplateCard[]){
 if(!canDelete(card)||actionsBusy.value||favoriteBusy.value.length||loading.value)return
 pendingImports.value=card.origin==='personal'?(group??[card]):[]
 removedCount.value=0
 deleteTarget.value=card
 deleteError.value=''
 deleteDialog.value?.showModal()
}
function dismissDelete(){
 deleteDialog.value?.close()
 pendingImports.value=[]
 deleteTarget.value=undefined
 deleteError.value=''
}
async function removeImports(owner:string){
 const removed=new Set<string>(),failed:string[]=[]
 const group=pendingImports.value
 for(const note of group){
  if(!ownerCurrent(owner))return
  if(note.origin!=='personal'||!canDelete(note)||removed.has(note.id))continue
  try{
   await api('/inspiration-posts/'+encodeURIComponent(note.id),{method:'DELETE',csrf:auth.csrfToken,signal:accountController.signal,confirmed:true,body:{expectedVersion:note.version}})
   removed.add(note.id)
  }catch(e){
   if(!ownerCurrent(owner)||isAbort(e))return
   if(e instanceof ApiError&&e.status===404)removed.add(note.id)
   else{
    failed.push(note.name+' · '+text(e))
    if(e instanceof ApiError&&e.status===409){
     try{
      const fresh=await getTemplate(note.id,'personal',accountController.signal)
      if(ownerCurrent(owner))update(note,fresh)
     }catch{/* Keep the card for manual review. */}
    }else break
   }
  }
  if(ownerCurrent(owner))removedCount.value=removed.size
 }
 if(!ownerCurrent(owner))return
 dismissDelete()
 closeDetail()
 useRetry.value=null
 // Refill in place without moving the scroll position.
 for(const note of group)if(removed.has(note.id))favoriteUpdates.delete(templateKey(note))
 items.value=items.value.filter(item=>!removed.has(item.id))
 selectedImports.value=selectedImports.value.filter(id=>!removed.has(id))
 total.value=Math.max(0,total.value-removed.size)
 if(importedCount.value!==null)importedCount.value=Math.max(0,importedCount.value-removed.size)
 deleteNotice.value=(removed.size?'已移除 '+removed.size+' 篇笔记。':'')+(failed.length?'还有 '+(group.length-removed.size)+' 篇未删除，请核对后重试。'+failed[0]:'可在回收站恢复。')
 if(removed.size)await load(Math.min(currentPage.value,pageCount.value),true)
}
async function deleteTemplate(){
 const card=deleteTarget.value,owner=identity()
 if(!card||!canDelete(card)||deleting.value)return
 deleting.value=true
 deleteError.value=message.value=error.value=''
 try{
  if(card.origin==='personal')return await removeImports(owner)
  const base='/admin/inspiration-templates/'
  await api(base+encodeURIComponent(card.id),{
   method:'DELETE',csrf:auth.csrfToken,signal:accountController.signal,confirmed:true,body:{expectedVersion:card.version}
  })
  if(!ownerCurrent(owner))return
  dismissDelete()
  closeDetail()
  useRetry.value=null
  favoriteUpdates.delete(templateKey(card))
  message.value='已删除公共模板「'+card.name+'」，已有创作和私有副本均保留。'
  await load(currentPage.value,true)
  if(route.query.template===card.id)await router.replace({query:{...route.query,template:undefined}})
 }catch(e){
  if(!ownerCurrent(owner)||isAbort(e))return
  if(e instanceof ApiError&&(e.status===404||e.status===409)){
   dismissDelete()
   closeDetail()
   await load(currentPage.value,true)
   if(ownerCurrent(owner))error.value='模板已更新或移除，请核对最新列表后再操作。'
  }else deleteError.value=text(e)
 }finally{if(ownerCurrent(owner))deleting.value=false}
}
const coverLoading=ref(false),actionsBusy=computed(()=>!!batch.value||deleting.value||!!savingCategory.value||using.value||coverLoading.value||openingSource.value)
async function useCover(card:TemplateCard,kind:TemplateUseKind){if(actionsBusy.value||favoriteBusy.value.length)return;if(kind==='full-note'||card.origin==='public'){await use(card,kind);return}const owner=identity(),signal=accountController.signal;coverLoading.value=true;error.value='';useRetry.value=null
 try{const latest=await getTemplate(card.id,card.origin,signal);if(!ownerCurrent(owner))return;if(latest.version!==card.version)throw Error('此灵感已更新，请刷新列表后重新选择');const image=latest.images.find(item=>item.available);if(!image)throw Error('此灵感图片已过期，请重新采集或选择其他模板');coverLoading.value=false;await use(card,kind,image.index)}catch(e){if(ownerCurrent(owner)&&!isAbort(e))error.value=text(e)}finally{if(ownerCurrent(owner))coverLoading.value=false}}
async function use(card:TemplateCard,kind:TemplateUseKind,index=0){if(!auth.allow('/app/'+kind))return;if(using.value||favoriteBusy.value.length||!auth.user)return;if(kind==='images'&&!card.available)return;const owner=identity(),csrf=auth.csrfToken,signal=accountController.signal,slot=templateUseStorageKey(auth.user.id,card,kind,index),key=getTemplateUseKey(slot);using.value=true;error.value='';detailError.value='';useRetry.value={card,kind,index}
 try{const result=await useTemplate(card,kind,csrf,key,index,signal);if(!ownerCurrent(owner))return;if(!result.task?.id)throw Error('未取得创作任务，请重试确认同一次创建结果');await router.push({path:kind==='images'?'/app/images':'/app/full-note',query:{task:result.task.id}});clearTemplateUseKey(slot);useRetry.value=null}catch(e){if(ownerCurrent(owner)&&!isAbort(e)){error.value=text(e)+'；可安全重试同一次创作。';detailError.value=error.value}}finally{if(ownerCurrent(owner))using.value=false}}
function resetAccount(){batch.value=undefined;selectedImports.value=[];deleteNotice.value='';showTrash.value=false;importSort.value='newest';dismissDelete();deleting.value=false;savingCategory.value='';openingSource.value=false;titleSource.value=undefined;titleGrant.value=false;publisher.value=undefined;listScope.invalidate();detailScope.invalidate();categoryScope.invalidate();accountController.abort();accountController=new AbortController();favoriteUpdates.clear();favoriteRevision=0;importedCount.value=null;q.value='';search.value='';items.value=[];categories.value=[];currentPage.value=lastPage=1;total.value=0;error.value='';detailError.value='';categoryError.value='';message.value='';favoriteBusy.value=[];using.value=false;coverLoading.value=false;loading.value=false;useRetry.value=null;captureOpen.value=false;captureGuarded.value=false;closeDetail();if(alive&&auth.user){void load();void loadCategories()}}
watch([()=>auth.user?.id,()=>auth.identityEpoch],resetAccount,{flush:'sync'})
function captured(record:{data:{sourceUrl?:string}}){
 const linked=!!record.data.sourceUrl
 message.value=linked?'已存入「我导入的笔记」，仅自己可见。':'已保存到个人采集和收藏，仅自己可见。'
 q.value=search.value=categoryId.value=platform.value=''
 if(linked)importSort.value='newest'
 const target=linked?'imported':'favorites'
 if(tab.value===target)void load()
 else tab.value=target
}
const beforeUnload=(event:BeforeUnloadEvent)=>{if(batch.value||deleting.value||using.value||captureGuarded.value||publisher.value||titleSource.value){event.preventDefault();event.returnValue=''}}
onBeforeRouteLeave(()=>{if(batch.value||deleting.value||publisher.value||titleSource.value)return false;if(captureGuarded.value){error.value='采集尚未完成，请先保存或放弃采集后离开';return false}return true})
function capturedInBackground(){
 if(tab.value==='imported'){
  if(!items.value.length&&!loading.value&&!deleting.value)void load()
  else hasCaptureUpdates.value=true
 }
 else void listTemplates({tab:'imported',limit:1},accountController.signal).then(page=>importedCount.value=page.importedCount??null).catch(()=>{})
}
watch(()=>route.query.tab,value=>{if(value==='imported')enterTab('imported')})
onMounted(()=>{window.addEventListener('studio-captured',capturedInBackground)
 if(route.query.tab==='imported')enterTab('imported');else void load()
 void loadCategories()
 const templateId=route.query.template
 if(typeof templateId==='string'&&templateId)void openDetail({id:templateId,origin:'public'})
 window.addEventListener('beforeunload',beforeUnload)})
onBeforeUnmount(()=>{window.removeEventListener('studio-captured',capturedInBackground);alive=false;listScope.invalidate();detailScope.invalidate();categoryScope.invalidate();accountController.abort();window.removeEventListener('beforeunload',beforeUnload)})
</script>
<template>
 <section class="inspiration-page"><header class="inspiration-heading"><div><h1>灵感模板</h1><p>浏览精选模板与自己导入的笔记，选择参考图开始创作</p></div><div class="gallery-tools"><button type="button" class="capture-button" :class="{personal:isAdmin}" :disabled="using" @click="captureOpen=true">＋ 采集新灵感</button><button v-if="isAdmin" type="button" class="capture-button" :disabled="using" @click="publisher={}">＋ 上传公共模板</button></div></header>
 <nav class="gallery-tabs" aria-label="灵感模板视图"><button v-for="[value,label] in tabs" :key="value" type="button" :class="{active:tab===value}" :aria-pressed="tab===value" @click="enterTab(value)">{{label}}<template v-if="value==='imported'"> ({{importedCount??'…'}}) <span class="private-label"><svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true"><rect x="3" y="7" width="10" height="7" rx="2"/><path d="M5 7V5a3 3 0 0 1 6 0v2M8 10v2"/></svg>仅自己可见</span></template></button></nav>
 <div class="filter-layout">
 <section class="gallery-filters" aria-label="模板筛选"><div class="filter-row"><span class="filter-label">平台</span><div class="filter-options" role="group" aria-label="平台筛选"><button v-for="[value,label] in platforms" :key="value" type="button" :class="{active:platform===value}" :aria-pressed="platform===value" @click="platform=value">{{label}}</button></div></div><div class="filter-row"><span class="filter-label">分类</span><div class="filter-options" role="group" aria-label="分类筛选"><button type="button" :class="{active:!categoryId}" :aria-pressed="!categoryId" @click="categoryId=''">全部</button><button v-for="category in categories" :key="category.id" type="button" :class="{active:categoryId===category.id}" :aria-pressed="categoryId===category.id" @click="categoryId=category.id">{{category.name}}</button></div></div><p v-if="categoryError" role="alert" class="data-error">分类读取失败：{{categoryError}} <button type="button" @click="loadCategories">重试分类</button></p></section>
 <div ref="galleryStart" style="scroll-margin-top:90px" class="gallery-toolbar"><p aria-live="polite">{{tab==='featured'?'为你精选':tab==='favorites'?'我的收藏':tab==='imported'?'我导入的笔记':'最近浏览'}} <span v-if="!loading">{{total}} 个灵感</span></p><div><form @submit.prevent="applySearch"><input v-model="q" type="search" maxlength="200" aria-label="搜索灵感模板" :placeholder="tab==='imported'?'搜索导入笔记关键词…':'搜索灵感、标签…'"><button type="submit" aria-label="搜索">⌕</button></form><button v-if="isAdmin&&tab==='featured'&&!categoryId" class="trash-link" type="button" :disabled="shuffling||loading||actionsBusy" @click="shuffleAll">打乱</button><template v-if="tab==='imported'"><select v-model="importSort" aria-label="模板排序"><option value="newest">按导入时间排序</option><option value="oldest">最早导入优先</option></select><button type="button" class="trash-link" :disabled="actionsBusy" @click="showTrash=true">回收站</button></template><select v-else v-model="sort" aria-label="模板排序"><option value="recommended">推荐排序</option><option value="newest">最新收录</option></select></div></div>
 </div>
 <button v-if="hasCaptureUpdates&&tab==='imported'" type="button" class="capture-button" :disabled="!!selectedImports.length||loading||deleting" @click="load()">有新解析的笔记，点击刷新</button>
 <p v-if="message" role="status" class="data-success">{{message}}</p><div v-if="error" class="gallery-error" role="alert"><p>{{error}}</p><button v-if="useRetry" type="button" :disabled="using" @click="use(useRetry.card,useRetry.kind,useRetry.index)">{{using?'正在确认…':'重试同一次创作'}}</button><button v-else type="button" :disabled="loading" @click="load(lastPage,true)">重试读取</button></div>
 <p v-if="tab==='featured'" class="personal-empty"><template v-if="isAdmin">仅管理员可新增、编辑和删除精选模板。</template>我的采集仅自己可见。解析过的链接已归入「我导入的笔记」。</p>
 <div v-if="tab==='imported'&&(isAdmin||importedCards.length)" class="import-selection" role="group" aria-label="笔记批量操作">
  <div class="selection-count">
   <label><input type="checkbox" :checked="!!importedCards.length&&checkedCards.length===importedCards.length" :indeterminate="!!checkedCards.length&&checkedCards.length<importedCards.length" :disabled="!canRemove||!importedCards.length" @change="toggleImports">全选本页</label>
   <span aria-live="polite">已选 {{checkedCards.length}} 篇</span>
   <button v-if="checkedCards.length" type="button" class="text-button" :disabled="!canRemove" @click="selectedImports=[]">取消选择</button>
  </div>
  <div v-if="isAdmin" class="batch-publish">
   <button type="button" class="batch-action" :disabled="!canRemove||!checkedCards.length||!categories.length" @click="startBatch('templates')">批量上架精选模板</button>
   <button type="button" class="batch-action" :disabled="!canRemove||!checkedCards.length||!categories.length" @click="startBatch('titles')">批量加入热门标题</button>
  </div>
  <button type="button" class="batch-remove" :disabled="!canRemove||!checkedCards.length" @click="askDelete(checkedCards[0],checkedCards)">批量删除</button>
  <span v-if="isAdmin&&checkedCards.length&&!categories.length&&!categoryError" role="status">暂无可用类目，请确认后台已启用类目</span>
 </div>
 <div v-if="deleteNotice" class="delete-notice" role="status">{{deleteNotice}}<button type="button" class="text-button" aria-label="关闭删除提示" @click="deleteNotice=''">×</button></div>
 <InspirationPager :page="currentPage" :pages="pageCount" :busy="loading||actionsBusy||!!favoriteBusy.length" @change="turnPage"/>
 <CardGrid v-if="items.length" class="template-wall"><InspirationTemplateCard v-for="card in items" :key="templateKey(card)" :card="card" :disabled="loading||actionsBusy||favoriteBusy.includes(templateKey(card))" @favorite="favorite(card)" @use="useCover(card,$event)" @open="openDetail(card)">
  <template #selection>
   <label v-if="tab==='imported'&&card.origin==='personal'&&card.importEntry" class="check-import">
    <input v-model="selectedImports" type="checkbox" :value="card.id" :aria-label="'选择笔记 '+card.name" :disabled="!canRemove">
   </label>
  </template>
  <template #management>
   <button v-if="isAdmin&&tab==='featured'&&card.origin==='public'" class="edit-template" type="button" :disabled="actionsBusy||loading" @click="editCard(card)">编辑模板</button>
   <button v-if="tab==='featured'&&card.origin==='public'&&canDelete(card)" class="remove-public" type="button" :disabled="actionsBusy||loading||!!favoriteBusy.length" @click="askDelete(card)">
    <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 6h18M9 6V3h6v3M5 6l1 15h12l1-15M10 10v7m4-7v7"/></svg>删除模板
   </button>
   <template v-else-if="card.origin==='personal'&&card.importEntry">
   <NoteTextReview v-if="card.platform==='xiaohongshu'" :id="card.id" @saved="load()"/>
   <label class="import-category">
    <span>{{savingCategory===card.id?'保存中':'类目'}}</span>
    <select aria-label="笔记类目" :value="categories.some(c=>c.id===card.categoryId)?card.categoryId:''" :disabled="actionsBusy||!categories.length" @change="classify(card,$event)">
     <option value="">未分类</option>
     <option v-for="c in categories" :key="c.id" :value="c.id">{{c.name}}</option>
    </select>
   </label>
   <div v-if="canAddTitles" class="import-management">
    <button v-if="isAdmin" type="button" :disabled="actionsBusy" @click="publishImport(card)">上架精选模板</button>
    <button type="button" :disabled="actionsBusy" @click="addTitle(card)">加入热门标题</button>
   </div>
   <button v-if="tab==='imported'" class="remove-public" type="button" :disabled="actionsBusy||loading||!!favoriteBusy.length" @click="askDelete(card)">
    <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 6h18M9 6V3h6v3M5 6l1 15h12l1-15M10 10v7m4-7v7"/></svg>删除笔记
   </button>
   </template>
  </template>
 </InspirationTemplateCard></CardGrid><div v-else-if="!loading&&!error" class="gallery-empty"><span>♡</span><h2>{{tab==='featured'?'暂无匹配的灵感':tab==='favorites'?'还没有匹配的收藏':tab==='imported'?'暂无匹配的导入笔记':'还没有匹配的浏览记录'}}</h2><p>试试切换平台或分类，或从精选模板发现灵感。</p><button v-if="tab==='featured'||tab==='imported'" type="button" @click="captureOpen=true">采集新灵感</button><button v-else type="button" @click="tab='featured'">浏览精选模板</button></div>
 <p v-if="loading" class="gallery-loading" role="status">正在寻找灵感…</p>
 <InspirationPager :page="currentPage" :pages="pageCount" :busy="loading||actionsBusy||!!favoriteBusy.length" @change="turnPage"/>
 <ImportBatchPublisher v-if="batch&&isAdmin" :mode="batch.mode" :cards="batch.cards" :categories="categories" @close="endBatch"/>
 <HotTitlePublisher v-if="titleSource&&canAddTitles" :categories="categories" :source="titleSource" @close="titleSource=undefined" @saved="titleAdded"/>
 <TemplatePublisher v-if="publisher&&isAdmin" :key="identity()" :categories="categories" :current="publisher.current" :source="publisher.source" :asset-ids="publisher.assetIds" @close="publisher=undefined;loadCategories()" @saved="published"/>
 <InspirationCaptureDialog v-if="captureOpen" :key="identity()" :categories="categories" @close="captureOpen=false" @guarded="captureGuarded=$event" @saved="captured"/>
 <NoteTrash v-if="showTrash" @close="showTrash=false" @restored="restored"/>
 <dialog ref="deleteDialog" class="remove-confirm" :aria-label="deleteTarget?.origin==='personal'?'删除导入笔记':'删除精选模板'"  @cancel.prevent="!deleting&&dismissDelete()">
  <template v-if="deleteTarget">
   <h2 v-if="pendingImports.length>1">删除选中的 {{pendingImports.length}} 篇笔记？</h2>
   <h2 v-else>{{deleteTarget.origin==='personal'?'删除这篇导入笔记？':'删除这套精选模板？'}}</h2>
   <div v-if="pendingImports.length>1" class="delete-list"><p v-for="note in pendingImports" :key="note.id">{{note.name}}</p></div>
   <div v-else class="remove-summary">
    <DisplayPreview decoding="async" loading="lazy" v-if="deleteTarget.imageUrl" :src="previewUrl(deleteTarget.imageUrl)" alt=""/>
    <div><strong>{{deleteTarget.name}}</strong><small>{{templatePlatformName(deleteTarget.platform)}} · {{deleteTarget.imageCount}} 张图片</small></div>
   </div>
   <p v-if="deleteTarget.origin==='personal'">笔记将从你的导入列表、收藏和最近浏览中移除，可在笔记回收站恢复。原图、已有创作及已发布的公共模板都会保留。</p>
   <template v-else>
   <p>删除后，所有用户都无法再从首页、模板库或收藏中使用这套模板。已经导入的私有副本和创作任务会保留。</p>
   <p class="warning">删除后无法恢复。<span v-if="auth.user?.role==='admin'">只想暂停展示，可在后台选择「下架」。</span><span v-else>如需暂时下架，请联系系统管理员。</span></p>
   </template>
   <p v-if="deleteError" role="alert" class="warning">{{deleteError}}</p>
   <footer><button type="button" autofocus :disabled="deleting" @click="dismissDelete">取消</button><button type="button" class="confirm" :disabled="deleting" @click="deleteTemplate">{{deleting?(pendingImports.length>1?'删除中 '+removedCount+' / '+pendingImports.length:'删除中…'):'确认删除'}}</button></footer>
  </template>
 </dialog>
 <dialog ref="detailDialog" class="template-detail" aria-label="灵感模板详情" @cancel.prevent="closeDetail"><header><h2>{{detail?.name||'灵感详情'}}</h2><button type="button" aria-label="关闭详情" :disabled="using" @click="closeDetail">×</button></header><p v-if="detailLoading" role="status">正在读取完整图文…</p><p v-if="detailError" role="alert" class="data-error">{{detailError}}</p><button v-if="useRetry&&detailError" type="button" :disabled="using" @click="use(useRetry.card,useRetry.kind,useRetry.index)">重试同一次创作</button><div v-if="detail" class="detail-columns"><div class="detail-images"><img v-if="activeImage?.available" :src="activeImage.url" :alt="detail.name" @error="activeImage.available=false"><p v-else class="detail-image-empty">参考图尚未导入或已过期。可查看已保存文字，或通过采集链接 / 上传图片补充灵感。</p><div class="detail-thumbnails"><button v-for="image in detail.images" :key="image.index" type="button" :disabled="!image.available||using" :class="{selected:selectedImage===image.index}" :aria-label="'选择第 '+(image.index+1)+' 张参考图'" @click="selectedImage=image.index"><DisplayPreview decoding="async" loading="lazy" v-if="image.available" :src="previewUrl(image.url)" alt="" @error="image.available=false"/><span v-else>已过期</span></button></div></div><div class="detail-text"><p class="detail-meta">{{templatePlatformName(detail.platform)}} · {{detail.categoryName||'未分类'}} · {{detail.origin==='public'?'精选模板':'我的采集 · 仅自己可见'}}</p><h3>{{detail.title||detail.name}}</h3><p class="detail-body">{{detail.body||'此灵感暂无正文，可选取参考图片开启创作。'}}</p><p class="detail-topics">{{(detail.topics??[]).map(topic=>'#'+topic).join(' ')}}</p><a v-if="detail.sourceUrl" :href="detail.sourceUrl" target="_blank" rel="noopener noreferrer">查看原始来源 ↗</a><div class="detail-actions"><template v-if="canAddTitles&&detail.origin==='personal'&&detail.importEntry"><button v-if="isAdmin" type="button" :disabled="actionsBusy" @click="publishImport(detail)">上架精选模板</button><button type="button" :disabled="actionsBusy" @click="addTitle(detail)">加入热门标题</button></template><button v-if="isAdmin&&detail.origin==='public'" type="button" :disabled="using" @click="editPublic(detail)">编辑公共模板</button><button v-if="canDelete(detail)" type="button" class="remove-public" :disabled="actionsBusy||loading||!!favoriteBusy.length" @click="askDelete(detail)">{{detail.origin==='personal'?'删除笔记':'删除模板'}}</button><button type="button" :disabled="loading||actionsBusy||favoriteBusy.includes(templateKey(detail))" @click="favorite(detail)">{{detail.favorite?'♥ 已收藏':'♡ 收藏灵感'}}</button><button type="button" class="detail-primary" :disabled="using||!activeImage?.available" @click="use(detail,'images',selectedImage)">{{using?'正在创建任务…':detail.origin==='public'&&detail.imageCount>1?'使用全部 '+detail.imageCount+' 张创作 →':'用此图创作 →'}}</button><button v-if="detail.canFullNote" type="button" :disabled="using" @click="use(detail,'full-note',selectedImage)">使用完整图文 · 整篇创作</button></div><p class="detail-hint">创建独立任务后可继续编辑，生成需在创作页明确发起。</p></div></div></dialog>
 </section>
</template>
<style scoped>
.import-selection{display:flex;align-items:center;gap:14px;flex-wrap:wrap;position:sticky;top:0;z-index:3;padding:9px 12px;margin:0 0 12px;border-radius:10px;background:var(--lg-surface);border:1px solid var(--lg-line);font-size:13px;color:var(--lg-muted)}
.selection-count,.batch-publish{display:flex;gap:10px;align-items:center;flex-wrap:wrap}
.selection-count span{color:var(--lg-accent);font-variant-numeric:tabular-nums}
.import-selection .batch-action:disabled{opacity:1;color:var(--lg-muted);background:var(--lg-field)}
.batch-action:enabled:first-child{color:var(--lg-inverse);background:var(--lg-action)}
@media(max-width:960px){
 .import-selection{gap:9px}
 .batch-publish{order:3;display:grid;grid-template-columns:repeat(2,minmax(0,1fr));width:100%;gap:6px}
 .batch-publish .batch-action{padding:9px 2px;font-size:12px}
}
.import-selection label,.check-import{display:flex;align-items:center;gap:6px;cursor:pointer;color:var(--lg-text)}
.import-selection input,.check-import input{width:17px;height:17px;accent-color:var(--lg-accent);cursor:pointer;margin:0}
.template-wall :deep(.inspiration-card){position:relative}
.check-import{position:absolute;top:10px;right:10px;background:#0b0c10bd;padding:6px;border-radius:8px}
.batch-remove{padding:7px 12px;border:1px solid #ff71754d;background:#fd72721a;color:#fc747b;border-radius:8px;margin-left:auto;cursor:pointer}
.batch-action{padding:7px 12px;background:var(--lg-tint);color:var(--lg-accent);border-radius:8px;border:1px solid var(--lg-line);cursor:pointer;font-size:13px}
.batch-action:hover:enabled{border-color:currentColor}
.batch-action:disabled,.batch-remove:disabled{opacity:.5;cursor:default}
.delete-list{max-height:24vh;overflow:auto;overflow-wrap:anywhere}
.delete-notice{display:flex;gap:14px;align-items:center;position:fixed;bottom:26px;left:50%;transform:translateX(-50%);z-index:5;background:var(--lg-raised);color:var(--lg-text);box-shadow:0 6px 22px #0003;border:1px solid var(--lg-line);padding:10px 15px;border-radius:12px;font-size:13px}

.gallery-toolbar .trash-link{position:static;width:auto;flex:none;padding:0 12px;min-height:34px;border:1px solid var(--lg-line);border-radius:8px;background:var(--lg-field);color:var(--lg-secondary);cursor:pointer;font-size:13px}
.gallery-toolbar .trash-link:hover{color:var(--lg-text);background:var(--lg-raised)}
button.remove-public,.detail-actions button.remove-public{display:inline-flex;align-items:center;justify-content:center;gap:5px;border:1px solid var(--lg-line);color:var(--lg-accent);background:var(--lg-field);padding:7px 11px;border-radius:8px;font-size:13px;cursor:pointer}
.template-wall .remove-public{width:100%;margin-top:9px}
.edit-template{width:100%;color:var(--lg-accent);background:transparent;padding:6px;border:1px solid var(--lg-line);border-radius:8px}
.remove-public svg{width:15px;height:15px;fill:none;stroke:currentColor;stroke-width:1.7;stroke-linejoin:round;stroke-linecap:round}
button.remove-public:hover{background:var(--lg-tint)}
.remove-confirm{box-sizing:border-box;width:min(430px,92vw);margin:auto;padding:24px;border:0;border-radius:20px;color:var(--lg-text);box-shadow:0 18px 90px #21163133}
.remove-confirm::backdrop{background:#19163255;backdrop-filter:blur(3px)}
.remove-confirm h2{font-size:19px;margin:0 0 18px}
.remove-summary{display:flex;align-items:center;gap:14px;background:var(--lg-raised);border-radius:12px;padding:12px;font-size:15px;overflow-wrap:anywhere}
.remove-summary img{width:54px;height:68px;object-fit:cover;border-radius:7px}
.remove-summary small{display:block;margin-top:6px;color:var(--lg-muted)}
.remove-confirm p{font-size:14px;color:var(--lg-secondary);line-height:1.7;margin:14px 0}
.remove-confirm .warning{font-size:13px;color:var(--lg-danger)}
.remove-confirm footer{display:flex;gap:10px;justify-content:flex-end;margin-top:20px}
.remove-confirm button{border:1px solid var(--lg-line);border-radius:9px;background:var(--lg-field);padding:10px 20px;font-size:14px;color:inherit;cursor:pointer}
.remove-confirm .confirm{color:white;background:var(--lg-accent-fill);border-color:var(--lg-accent)}
.inspiration-page{padding:26px 26px 44px;width:100%;box-sizing:border-box;margin:0;min-height:calc(100vh - 100px);background:var(--lg-surface);color:var(--lg-text)}.inspiration-heading{display:flex;align-items:center;justify-content:space-between;gap:18px;margin-bottom:28px}.inspiration-heading h1{font-size:24px;font-weight:650;margin:0 0 8px;letter-spacing:.2px}.inspiration-heading p{font-size:12px;color:var(--lg-muted);margin:0}.capture-button{background:var(--lg-action);color:var(--lg-inverse);border:0;border-radius:8px;font-size:12px;padding:11px 17px;cursor:pointer}.gallery-tabs{display:flex;gap:30px;border-bottom:1px solid var(--lg-line);margin-bottom:20px}.gallery-tabs button{position:relative;padding:0 2px 15px;background:none;border:0;color:var(--lg-muted);font:inherit;font-size:14px;cursor:pointer}.gallery-tabs button.active{color:var(--lg-accent);font-weight:600}.gallery-tabs button.active:after{content:'';position:absolute;bottom:-1px;height:3px;border-radius:4px;left:4px;right:4px;background:var(--lg-action)}.gallery-filters{padding:4px 0 17px;border-bottom:1px solid var(--lg-line)}.filter-row{display:flex;align-items:flex-start;gap:22px;padding:7px 0}.filter-label{flex-shrink:0;font-size:12px;line-height:29px;color:var(--lg-muted)}.filter-options{display:flex;flex-wrap:wrap;gap:8px}.filter-options button{border:0;background:transparent;font-size:11px;padding:7px 13px;border-radius:6px;color:var(--lg-muted);cursor:pointer}.filter-options button.active{background:var(--lg-tint);color:var(--lg-accent)}.gallery-toolbar{display:flex;align-items:center;justify-content:space-between;gap:16px;margin:23px 0 18px}.gallery-toolbar>p{font-size:13px;font-weight:600;margin:0}.gallery-toolbar span{font-size:11px;color:var(--lg-muted);margin-left:8px;font-weight:400}.gallery-toolbar>div{display:flex;gap:12px}.gallery-toolbar form{position:relative}.gallery-toolbar input{box-sizing:border-box;width:220px;border:1px solid var(--lg-line);border-radius:7px;padding:9px 30px 9px 12px;font-size:11px;color:var(--lg-secondary);background:var(--lg-field)}.gallery-toolbar form button{position:absolute;right:7px;top:4px;border:0;background:transparent;font-size:21px;color:var(--lg-muted);cursor:pointer}.gallery-toolbar select{border:1px solid var(--lg-line);border-radius:7px;padding:7px;color:var(--lg-muted);background:var(--lg-field);font-size:11px}.personal-empty{font-size:12px;color:var(--lg-muted)}.gallery-empty{padding:45px 20px;text-align:center;background:var(--lg-surface);border:1px dashed var(--lg-line);border-radius:12px}.gallery-empty>span{font-size:32px;color:var(--lg-accent)}.gallery-empty h2{font-size:16px;margin:12px 0;color:var(--lg-secondary)}.gallery-empty p{font-size:12px;color:var(--lg-muted)}.gallery-empty button,.gallery-error button{border:1px solid var(--lg-line);background:var(--lg-danger-bg);border-radius:7px;font-size:12px;padding:9px 16px;color:var(--lg-danger);cursor:pointer}.gallery-loading{text-align:center;font-size:13px;padding:30px;color:var(--lg-muted)}.gallery-error{border-radius:8px;background:var(--lg-danger-bg);color:var(--lg-danger);padding:12px;font-size:12px;margin:12px 0}.inspiration-page button:disabled{opacity:.45;cursor:not-allowed}.template-detail{width:min(1000px,calc(100vw - 32px));max-height:85vh;box-sizing:border-box;border:0;border-radius:18px;padding:24px;color:var(--lg-text);background:var(--lg-surface)}.template-detail::backdrop{background:#21151b80}.template-detail>header{display:flex;justify-content:space-between;gap:20px;align-items:center;margin-bottom:20px}.template-detail h2{font-size:18px;margin:0}.template-detail>header button{border:0;background:none;font-size:25px;color:var(--lg-muted);cursor:pointer}.detail-columns{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:28px}.detail-images>img{width:100%;max-height:62vh;object-fit:contain;border-radius:9px;background:var(--lg-raised)}.detail-image-empty{min-height:250px;display:flex;align-items:center;text-align:center;background:var(--lg-raised);border-radius:9px;padding:20px;font-size:13px;color:var(--lg-muted)}.detail-thumbnails{display:flex;gap:8px;flex-wrap:wrap;margin-top:12px}.detail-thumbnails button{width:52px;height:62px;padding:2px;border:1px solid var(--lg-line);border-radius:6px;background:var(--lg-field);overflow:hidden;font-size:10px}.detail-thumbnails button.selected{border-color:var(--lg-accent)}.detail-thumbnails img{width:100%;height:100%;object-fit:cover}.detail-meta{font-size:11px;color:var(--lg-muted)}.detail-text h3{font-size:18px;line-height:1.6}.detail-body{font-size:13px;line-height:1.9;white-space:pre-wrap;overflow-wrap:anywhere;color:var(--lg-secondary)}.detail-topics{font-size:12px;color:var(--lg-accent)}.detail-text>a{font-size:11px;color:var(--lg-muted)}.detail-actions{display:flex;flex-wrap:wrap;gap:10px;margin-top:24px}.detail-actions button,.template-detail>button{font-size:12px;border:1px solid var(--lg-line);border-radius:8px;background:var(--lg-field);padding:10px 13px;color:var(--lg-accent);cursor:pointer}.detail-actions .detail-primary{background:var(--lg-action);color:var(--lg-inverse);border-color:var(--lg-action)}.detail-hint{font-size:11px;color:var(--lg-muted);line-height:1.8}@media(min-width:1500px){}@media(max-width:1100px){.inspiration-page{padding:24px}.gallery-toolbar input{width:190px}}@media(max-width:800px){.inspiration-page{padding:22px 18px}.gallery-toolbar{align-items:flex-start}.gallery-toolbar>div{flex-wrap:wrap;justify-content:flex-end}.gallery-toolbar input{width:170px}.detail-columns{grid-template-columns:1fr}.detail-images>img{max-height:50vh}}@media(max-width:480px){.inspiration-page{padding:20px 12px}.inspiration-heading h1{font-size:23px}.capture-button{padding:10px}.gallery-tabs{gap:25px}.gallery-toolbar{flex-direction:column;gap:12px}.gallery-toolbar>div{width:100%;justify-content:space-between}.gallery-toolbar form{flex:1}.gallery-toolbar input{width:100%}.filter-row{gap:12px}.filter-options{gap:2px}.filter-options button{padding:7px 9px}}
.inspiration-heading{margin-bottom:19px}.filter-layout{display:flex;flex-wrap:wrap;justify-content:space-between;align-items:start;gap:0 14px;margin:5px 0 10px}.gallery-toolbar{margin:7px 0;gap:0;flex-wrap:wrap}.gallery-toolbar>p{position:absolute;clip-path:inset(50%);width:1px;height:1px;overflow:hidden;white-space:nowrap}.gallery-filters{padding:0;border:0}.gallery-tabs{flex-wrap:wrap;row-gap:12px;margin-bottom:10px}.filter-row{gap:12px;padding:5px 0}.filter-options button{border:1px solid var(--lg-line);padding:6px 9px;color:var(--lg-text)}.filter-options button.active{color:var(--lg-inverse);background:var(--lg-action);border-color:var(--lg-action)}.personal-empty{margin:0 0 12px}@media(max-width:650px){.filter-layout,.gallery-toolbar,.gallery-toolbar>div{width:100%}.gallery-toolbar form{flex:1}.gallery-toolbar input{width:100%}.gallery-tabs{gap:10px 16px}}.private-label{display:inline-flex;align-items:center;gap:3px;vertical-align:middle;margin-left:5px;padding:4px 7px;border-radius:6px;background:var(--lg-tint);color:var(--lg-warn);font-size:11px;font-weight:500}.gallery-tabs button.active{color:var(--lg-accent)}.gallery-tabs button.active:after,.capture-button{background:var(--lg-action)}.personal-empty{color:var(--lg-secondary);line-height:1.6}
.gallery-tools{display:flex;flex-wrap:wrap;gap:8px}.gallery-tools .capture-button.personal{background:var(--lg-field);color:var(--lg-text);border:1px solid var(--lg-line)}
.import-category{display:flex;align-items:center;gap:8px;font-size:12px;color:var(--lg-secondary);margin-top:10px}
.import-category select{min-width:0;flex:1;background:var(--lg-field);border:1px solid var(--lg-line);border-radius:7px;padding:6px;color:var(--lg-text);font:inherit;cursor:pointer}
.import-management{display:flex;flex-wrap:wrap;gap:5px;border-top:1px solid var(--lg-line);padding-top:9px;margin-top:10px}
.import-management button{flex:1 0 auto;font-size:12px;padding:7px 3px;border-radius:6px;border:1px solid var(--lg-line);background:var(--lg-field);color:var(--lg-text);cursor:pointer}
.import-management button:first-child,.import-management button:hover{color:var(--lg-accent);background:var(--lg-field);border-color:var(--lg-edge)}
/* Keep the denser layout local to the template gallery. */
@media(min-width:768px){
 .inspiration-page{padding-top:18px}
 .inspiration-heading{margin-bottom:13px}
 .inspiration-heading h1{margin-bottom:4px}
 .gallery-tabs{margin-bottom:6px}
 .gallery-tabs button{padding-bottom:10px}
 .filter-layout{margin:4px 0 6px}
 .filter-row{padding:3px 0}
 .filter-options button{padding:5px 9px}
 .gallery-toolbar{margin:3px 0}
 .personal-empty{margin-bottom:6px}
 .inspiration-page .inspiration-pager{margin:9px 0 12px}
 .inspiration-page .inspiration-pager :deep(:is(button,input)){height:32px;min-width:32px}
 .template-wall :deep(.card-title){height:3.1em;flex:none}
 .template-wall :deep(.card-actions){margin-top:0}
}
@media(min-width:901px) and (max-width:1399px){
 .inspiration-page .template-wall{grid-template-columns:repeat(4,minmax(0,1fr))}
}
@media(min-width:1400px){
 .inspiration-page .template-wall{grid-template-columns:repeat(5,minmax(0,1fr))}
}
@media(min-width:1680px){
 .inspiration-page .template-wall{grid-template-columns:repeat(6,minmax(0,1fr))}
}
</style>

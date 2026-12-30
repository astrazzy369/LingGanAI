<script setup lang="ts">
import {discardChanges,confirmAction} from '../../services/decision'
import {defineAsyncComponent,nextTick,onMounted,onBeforeUnmount,ref,watch} from 'vue'
import {onBeforeRouteLeave,useRouter} from 'vue-router'
import OptionGallery from '../../components/OptionGallery.vue'
import CardGrid from '../../components/CardGrid.vue'
import WorkGalleryCard from '../../components/WorkGalleryCard.vue'
import WorkPreview from '../../components/WorkPreview.vue'
import RecordLibrary from '../../components/RecordLibrary.vue'
import {workComposition} from '../../../shared/note-delivery'
import DownloadLinks from '../../components/DownloadLinks.vue'
import {api} from '../../services/auth'
import {displayDeadline} from '../../../../shared/asset-retention'
import {getRecord,recordAction,exportText,imageUrl,type Asset,type BusinessRecord} from '../../services/business'
import {prepareNoteHtml,downloadNoteFile} from '../../services/note-export'
import {useAuthStore} from '../../stores/auth'
import type {GalleryWork,WorkGalleryPage} from '../../../../shared/work-gallery'
const auth=useAuthStore(),router=useRouter()
const WorkDesk=defineAsyncComponent(()=>import('./WorkDesk.vue'))
const WorkInsights=defineAsyncComponent(()=>import('./WorkInsights.vue'))
const desk=ref<{busy:boolean;dirty:boolean}>(),insights=ref<''|'calendar'|'quality'>(''),deskRevision=ref(0)
function canUse(key:'workEdit'|'workCalendar'|'workQuality'){
 return auth.user?.role==='admin'||auth.user?.modules?.includes(key)&&(auth.user.membershipExpiresAt==null||auth.user.membershipExpiresAt>Date.now())
}
function view(tab:'calendar'|'quality'){
 if(insights.value===tab){insights.value='';return}
 if(!canUse(tab==='calendar'?'workCalendar':'workQuality')){auth.denied();return}
 insights.value=tab
}
function saved(finalized:boolean){
 deskRevision.value++
 const item=items.value.find(w=>w.id===chosen.value?.id)
 if(item)item.finalized=finalized
}
const items=ref<GalleryWork[]>([]),counts=ref<Record<string,number>>({all:0,note:0,image:0,copywriting:0,live:0})
const kind=ref(''),fileStatus=ref(''),sort=ref('updated'),q=ref(''),search=ref(''),trash=ref(false)
const loading=ref(false),busy=ref(false),error=ref(''),message=ref(''),next=ref<number|null>(null),now=ref(Date.now())
const types=[['','全部作品'],['note','整篇笔记'],['image','图片'],['copywriting','文案'],['live','Live图']]
const states=[['','全部状态'],['available','文件可用'],['expired','已过期']]
const modal=ref<HTMLDialogElement>(),mode=ref(''),chosen=ref<GalleryWork>(),library=ref<InstanceType<typeof RecordLibrary>>(),page=ref<HTMLElement>()
let turn=0,alive=true,request:AbortController|undefined,account=new AbortController(),timer:ReturnType<typeof setInterval>
const identity=()=>auth.user?.id+':'+auth.identityEpoch
const current=(owner:string)=>alive&&identity()===owner
function report(e:unknown){if(!(e instanceof Error&&e.name==='AbortError'))error.value=e instanceof Error?e.message:'操作失败，请重试'}
function closeMenus(){page.value?.querySelectorAll('.work-more[open]').forEach(el=>el.removeAttribute('open'))}
async function load(append=false){
 if(append&&(loading.value||next.value===null))return
 const n=++turn,owner=identity();request?.abort();request=new AbortController()
 loading.value=true;error.value=''
 if(!append){items.value=[];next.value=null}
 try{
  const query=new URLSearchParams({view:'gallery',kind:kind.value,fileStatus:fileStatus.value,sort:sort.value,q:search.value,trash:trash.value?'1':'0',limit:'30',offset:String(append?next.value??0:0)})
  const data=await api<WorkGalleryPage>('/works?'+query,{signal:request.signal})
  if(n!==turn||!current(owner))return
  items.value=append?[...items.value,...data.items]:data.items;next.value=data.nextOffset;counts.value=data.counts
 }catch(e){if(n===turn&&current(owner))report(e)}finally{if(n===turn)loading.value=false}
}
watch([kind,fileStatus,sort],()=>void load())
async function fresh(work:GalleryWork){
 const record=await getRecord('works',work.id)
 const variants=(record.data.liveVariants??[]) as import('../../../shared/note-delivery').LiveVariant[]
 const media=await Promise.all((record.data.assetIds??[]).map(async(id:string)=>{
  const videoId=variants.find(v=>v.active&&v.imageId===id)?.videoId
  const video=videoId?await api<Asset>('/assets/'+encodeURIComponent(videoId),{signal:account.signal}).catch(e=>{if(e?.name==='AbortError')throw e;return null}):null
  const live=videoId?{liveAvailable:!!video?.available,liveExpiresAt:video?.expiresAt??null}:{}
  try{const a=await api<Asset>('/assets/'+encodeURIComponent(id),{signal:account.signal});return {id,...live,contentType:a.contentType,available:a.available,expiresAt:displayDeadline(a.expiresAt)}}
  catch(e){if(e instanceof Error&&e.name==='AbortError')throw e;return {id,...live,contentType:work.media.find(a=>a.id===id)?.contentType??null,available:false,expiresAt:null}}
 }))
 return {...record,media,posterId:work.posterId} as GalleryWork
}
function chosenVersion(id:string){
 return (chosen.value?.data.liveVariants as import('../../../shared/note-delivery').LiveVariant[]??[]).find(v=>v.imageId===id&&v.active)?.videoId
}
async function mayClose(){
 if(desk.value?.busy)return false
 if(desk.value?.dirty)return discardChanges('选片、文字或发布记录还没有保存。')
 if(library.value?.busy||library.value?.uploading||busy.value)return false
 return !library.value?.formDirty||await discardChanges('当前作品的资料修改还没有保存。')
}
async function close(){if(!await mayClose())return;modal.value?.close();mode.value='';chosen.value=undefined}
async function show(work:GalleryWork|undefined,target:string,calendarId?:string,fromPlan=false){
 if(target==='finish'&&!canUse('workEdit')&&!canUse('workCalendar')){auth.denied();return}
 if(busy.value)return
 closeMenus();error.value='';message.value=''
 const owner=identity();busy.value=true
 try{
  const workId=calendarId??work?.id
  const latest=target==='finish'&&workId?{...await getRecord('works',workId),media:[],posterId:null} as GalleryWork:work?await fresh(work):undefined
  if(!current(owner))return
  chosen.value=latest
  mode.value=calendarId&&!fromPlan?"finish-calendar":target;await nextTick()
  if(!modal.value?.open)modal.value?.showModal()
  if(target==='editor')library.value?.edit(chosen.value as BusinessRecord|undefined)
 }catch(e){if(current(owner))report(e)}finally{if(current(owner))busy.value=false}
}
async function open(work:GalleryWork){
 if(busy.value)return
 closeMenus()
 if(!work.generation){await show(work,'editor');return}
 const path=work.kind==='live'?'/app/live':work.kind==='image'?'/app/images':work.kind==='copywriting'?'/app/copywriting':'/app/full-note'
 const query=work.kind==='live'?{video:work.generation.runId,task:work.generation.taskId??undefined}:{work:work.id}
 await router.push({path,query})
}
async function act(work:GalleryWork,action:'trash'|'restore'|'copy'){
 if(busy.value)return
 if(action==='trash'&&!await confirmAction('移入回收站？','「'+work.name+'」可以在回收站中恢复。','移入回收站','danger'))return
 closeMenus();const owner=identity();busy.value=true;error.value='';message.value=''
 try{
  await recordAction('works',work,action,auth.csrfToken)
  if(!current(owner))return
  await load();message.value=action==='trash'?'已移入回收站':action==='restore'?'已恢复作品':'已创建独立副本'
 }catch(e){if(current(owner))report(e)}finally{if(current(owner))busy.value=false}
}
async function copyText(work:GalleryWork){
 const owner=identity()
 try{const latest=await fresh(work);if(!current(owner))return;await navigator.clipboard.writeText([latest.data.title||latest.name,latest.data.body,...(latest.data.topics as string[]??[]).map(t=>'#'+t)].filter(Boolean).join('\n\n'));if(current(owner))message.value='已复制全套文案'}catch(e){if(current(owner))report(e)}
}
async function html(){
 if(!chosen.value||busy.value)return
 const owner=identity(),work=chosen.value;busy.value=true
 try{
  const content=await prepareNoteHtml({workId:work.id,workVersion:work.version,capturedAt:Date.now(),title:String(work.data.title||work.name),body:String(work.data.body??''),topics:(work.data.topics as string[]??[]),assetIds:work.media.filter(a=>a.contentType?.startsWith('image/')).map(a=>a.id)},fetch,account.signal)
  if(current(owner))downloadNoteFile(content,work.name+'.html','text/html;charset=utf-8')
 }catch(e){if(current(owner))report(e)}finally{if(current(owner))busy.value=false}
}
function changeTrash(){if(busy.value)return;insights.value='';trash.value=!trash.value;void load()}
function applySearch(){search.value=q.value.trim();void load()}
function reset(){
 insights.value=''
 turn++;request?.abort();account.abort();account=new AbortController();modal.value?.close();mode.value='';chosen.value=undefined
 items.value=[];counts.value={all:0,note:0,image:0,copywriting:0,live:0};next.value=null;message.value='';error.value='';busy.value=false
 if(auth.user)void load()
}
watch(()=>[auth.user?.id,auth.identityEpoch],reset,{flush:'sync'})
onBeforeRouteLeave(()=>mayClose())
function beforeUnload(event:BeforeUnloadEvent){if(desk.value?.busy||desk.value?.dirty||busy.value||library.value?.formDirty||library.value?.busy||library.value?.uploading){event.preventDefault();event.returnValue=''}}
onMounted(()=>{window.addEventListener('beforeunload',beforeUnload);void load()
 const id=router.currentRoute?.value?.query?.work
 if(typeof id==='string'&&/^[a-z0-9-]{36}$/i.test(id))void show(undefined,'finish',id,true)
 timer=setInterval(()=>now.value=Date.now(),60000)})
onBeforeUnmount(()=>{window.removeEventListener('beforeunload',beforeUnload);alive=false;turn++;request?.abort();account.abort();clearInterval(timer)})
</script>
<template><section ref="page" class="works-gallery-page">
<header class="works-heading"><div><h1>我的作品</h1><p>保存创作成果与发布内容，随时编辑、预览或导出</p></div><div><OptionGallery v-if="!trash"/><button class="gallery-secondary" :aria-pressed="trash" :disabled="busy" @click="changeTrash">{{trash?'返回作品':'回收站'}}</button><button class="new-work" :disabled="busy" @click="show(undefined,'editor')">＋ 新建资料</button></div></header>
<div v-if="!trash" class="delivery-nav">
 <button class="gallery-secondary" :aria-pressed="insights==='calendar'" @click="view('calendar')">发布日历</button>
 <button class="gallery-secondary" :aria-pressed="insights==='quality'" @click="view('quality')">质量分析</button>
 <span>从作品卡片进入定稿，选片、排字或设置发布日期。</span>
</div>
<WorkInsights v-if="insights" :view="insights" :revision="deskRevision" @open="id=>show(undefined,'finish',id)"/>
<nav class="works-tabs" aria-label="作品类型"><span>作品类型</span><button v-for="[value,label] in types" :key="value" :class="{active:kind===value}" :aria-pressed="kind===value" @click="kind=value">{{label}} <small>{{counts[value||'all']??0}}</small></button></nav>
<div class="works-filters"><div role="group" aria-label="作品文件状态"><span>文件状态</span><button v-for="[value,label] in states" :key="value" :class="{active:fileStatus===value}" :aria-pressed="fileStatus===value" @click="fileStatus=value">{{label}}</button></div><div class="works-search"><form @submit.prevent="applySearch"><input v-model="q" type="search" maxlength="100" aria-label="搜索作品" placeholder="搜索作品名称、内容或标签…"><button aria-label="搜索作品按钮">⌕</button></form><select v-model="sort" aria-label="作品排序"><option value="updated">按更新时间排序</option><option value="created">按创建时间排序</option><option value="name">按名称排序</option></select></div></div>
<p v-if="error" role="alert" class="gallery-error">{{error}} <button :disabled="loading||busy" @click="load()">重新读取</button></p><p v-if="message" role="status">{{message}}</p><p v-if="loading&&!items.length" role="status">正在读取作品…</p>
<CardGrid v-if="items.length" aria-label="作品卡片"><WorkGalleryCard @finish="show(work,'finish')" v-for="work in items" :key="work.id" :work="work" :trash="trash" :disabled="busy" :now="now" @open="open(work)" @preview="show(work,'preview')" @share="show(work,'share')" @edit="show(work,'editor')" @copy="act(work,'copy')" @restore="act(work,'restore')" @remove="act(work,'trash')" @copy-text="copyText(work)" @download="show(work,'download')"/></CardGrid>
<div v-else-if="!loading&&!error" class="works-empty"><h2>{{trash?'回收站为空':'暂无匹配的作品'}}</h2><p>{{trash?'移入回收站的作品可以在这里恢复。':'调整筛选条件，或开始新的创作。'}}</p></div><button v-if="next!==null" class="load-works" :disabled="loading||busy" @click="load(true)">{{loading?'正在加载…':'加载更多作品'}}</button>
<dialog ref="modal" class="work-dialog" :class="{finisher:mode.startsWith('finish')}" @cancel.prevent="close" @close="mode='';chosen=undefined"><header><h2>{{mode.startsWith('finish')?'作品定稿与交付':mode==='editor'?(chosen?'编辑资料':'新建资料'):mode==='share'?'手机扫码下载':mode==='download'?'下载与导出':chosen?.name}}</h2><button aria-label="关闭作品弹窗" :disabled="busy" @click="close">×</button></header>
<RecordLibrary v-if="mode==='editor'" ref="library" resource="works" title="我的作品" description="" editor-only @changed="load()"/>
<WorkDesk v-else-if="mode.startsWith('finish')&&chosen" ref="desk" :work="chosen" :start-calendar="mode==='finish-calendar'" @saved="saved"/>
<WorkPreview v-else-if="mode==='preview'&&chosen" :key="chosen.id" :work="chosen"/>
<template v-else-if="chosen&&(mode==='share'||mode==='download')"><DownloadLinks v-if="chosen.media.length" :composition="workComposition(chosen.data,chosen.media.map(a=>a.id))" :asset-ids="chosen.media.map(a=>a.id)" :disabled="busy||chosen.media.some(a=>!a.available)" :media="chosen.kind==='live'?'video':'images'" :shortcut-video-job-id="chosen.kind==='live'?chosen.generation?.runId:undefined" :auto-create="mode==='share'"/>
<div v-if="mode==='download'" class="export-actions"><button class="gallery-secondary" :disabled="busy" @click="exportText(chosen)">导出文字 TXT</button><button v-if="chosen.kind!=='live'" class="gallery-secondary" :disabled="busy||chosen.media.some(a=>!a.available)" @click="html">导出当前作品 HTML</button><a v-for="(m,i) in chosen.media.filter(a=>a.available)" :key="m.id" :href="imageUrl(chosenVersion(m.id)??m.id)" :download="chosen.name+'-'+(i+1)" class="gallery-secondary">下载{{chosenVersion(m.id)?'实况视频 '+(i+1):m.contentType?.startsWith('video/')?'视频':'图片 '+(i+1)}}</a></div></template>
<p v-if="error" role="alert" class="gallery-error">{{error}}</p></dialog>
</section></template>
<style scoped>
.delivery-nav{display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin-bottom:15px}
.delivery-nav span{font-size:12px;color:var(--lg-muted)}
.delivery-nav button[aria-pressed=true]{background:var(--lg-tint);border-color:var(--lg-accent);color:var(--lg-accent)}
.work-dialog.finisher{width:min(1050px,calc(100vw - 22px));max-height:94dvh;padding:18px}
@media(max-width:650px){.work-dialog.finisher{padding:12px}}
.works-gallery-page{background:var(--lg-surface);min-height:calc(100vh - 70px);padding:26px 26px 44px;box-sizing:border-box;width:100%;color:var(--lg-text)}.works-heading{display:flex;align-items:center;justify-content:space-between;gap:16px;margin-bottom:20px}.works-heading h1{font-size:24px;margin:0 0 7px}.works-heading p{font-size:12px;color:var(--lg-muted);margin:0}.works-heading>div:last-child{display:flex;gap:9px}.gallery-secondary,.new-work{border:1px solid var(--lg-line);border-radius:6px;background:var(--lg-surface);padding:8px 11px;font-size:12px;cursor:pointer;text-decoration:none;color:var(--lg-secondary)}.new-work{background:#25232a;color:#fff;border-color:var(--lg-line)}.works-tabs{display:flex;align-items:center;gap:18px;border-bottom:1px solid var(--lg-line);flex-wrap:wrap}.works-tabs>span,.works-filters span{font-size:11px;color:var(--lg-muted)}.works-tabs button{padding:13px 0;border:0;border-bottom:2px solid transparent;background:none;font-size:12px;font-weight:600;cursor:pointer;color:var(--lg-secondary)}.works-tabs button.active{border-color:var(--lg-accent);color:var(--lg-accent)}.works-tabs small{font-size:10px;border-radius:5px;background:var(--lg-tint);color:var(--lg-accent);padding:1px 4px;margin-left:3px}.works-filters{display:flex;justify-content:space-between;align-items:center;gap:12px;margin:16px 0;flex-wrap:wrap}.works-filters>div:first-child{display:flex;align-items:center;gap:7px}.works-filters>div:first-child>span{margin-right:7px}.works-filters button{border:1px solid var(--lg-line);background:var(--lg-field);border-radius:16px;font-size:11px;padding:6px 9px;color:var(--lg-secondary);cursor:pointer}.works-filters button.active{background:var(--lg-action);border-color:var(--lg-action);color:var(--lg-inverse)}.works-search{display:flex;gap:9px}.works-search form{position:relative}.works-search input{padding:8px 27px 8px 10px;border:1px solid var(--lg-line);border-radius:6px;font-size:11px;width:225px}.works-search form button{position:absolute;right:2px;top:1px;border:0;font-size:20px;background:none;padding:0 6px}.works-search select{font-size:11px;border:1px solid var(--lg-line);background:var(--lg-field);border-radius:6px;padding:7px;color:var(--lg-secondary)}.works-empty{text-align:center;padding:80px 20px;color:var(--lg-muted)}.works-empty h2{font-size:18px}.works-empty p{font-size:13px}.load-works{display:block;margin:24px auto;border:1px solid var(--lg-line);background:var(--lg-surface);padding:9px 20px;border-radius:7px;cursor:pointer}.work-dialog{border:0;border-radius:13px;width:min(850px,calc(100vw - 40px));max-height:90vh;box-sizing:border-box;padding:22px;color:var(--lg-text);overflow:auto}.work-dialog::backdrop{background:#21172888}.work-dialog>header{display:flex;align-items:center;justify-content:space-between;gap:15px;margin-bottom:15px}.work-dialog h2{font-size:18px;margin:0}.work-dialog>header button{border:0;background:none;font-size:26px;color:var(--lg-secondary);cursor:pointer}.export-actions{display:flex;flex-wrap:wrap;gap:10px;margin-top:20px}.gallery-error{color:var(--lg-danger);font-size:13px}button:disabled{opacity:.45;cursor:not-allowed}@media(max-width:900px){.works-gallery-page{padding:22px 18px}.works-search input{width:190px}.works-tabs{gap:12px}}@media(max-width:650px){.works-heading{align-items:flex-start}.works-heading>div:last-child{flex-direction:column}.works-search{width:100%}.works-search form{flex:1}.works-search input{width:100%}}
</style>

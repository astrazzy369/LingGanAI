<script setup>
import DeliveryBadge from '../../src/client/components/DeliveryBadge.vue'
import RollingProgress from '../../src/client/components/RollingProgress.vue'
import PlanPrice from './PlanPrice.vue'
import {displayModel,identity,storage,pricing,modelLabel,markQuote,checkQuote} from './studio.js'
import {ref,computed,onMounted,watch,defineAsyncComponent,nextTick} from 'vue'
import {Sparkles,Layers,Image as Photo,Plus,Check,Bookmark,PanelTop,Camera,FileText,Clapperboard,Images,ArrowRight,Link2,ChevronRight,Download,RefreshCw,History,Smartphone,X,FolderOpen,Boxes,Settings2,Trash2,LayoutGrid,Copy,CheckCircle2,Expand,Archive,Heart,PackageOpen,GripVertical,ShieldCheck} from 'lucide-vue-next'
import {nextProjectName,repeatedNames} from './project-name.js'
import CanvasHub from './CanvasHub.vue'
const personalEntry=ref(location.hash==='#workflows')
const oldSuite=ref(false),insertion=ref(null)
function useCanvasItem(item){insertion.value=item;go(7)}
import Library from './Library.vue'
import Batch from './Batch.vue'
import Timeline from './Timeline.vue'
import DetailEditor from './DetailEditor.vue'
import {defaults,shots,sizes,labels,types,unit,roles,colors,scenes,projectIds,movieEdit,index,kind,active,stale,inputs,yuan,titleOf,asText} from '../core.mjs'
import QRCode from 'qrcode'
import GenerationWash from '../../src/client/components/GenerationWash.vue'
const wash=ref()
const canWash=computed(()=>identity.value?.user?.role==='admin'||identity.value?.user?.modules?.includes('wash'))
const loadEditor=()=>import('./FreeCanvas.vue')
const FreeCanvas=defineAsyncComponent(loadEditor)
let firstBoards
function editorCall(path,data){
 if(path==='boards'&&!data&&firstBoards){
  const pending=firstBoards
  firstBoards=undefined
  if(pending.owner===identity.value.user.id)return pending.result
 }
 return call(path,data)
}
const free=ref()
const Graph=defineAsyncComponent(()=>import('./Graph.vue'))
const menu=['快速创作','项目列表','技能市场','探索画廊','我的作品','交付管理','多款批量制作','无限画布']
const icons=[Sparkles,Boxes,Layers,Images,FolderOpen,Archive,LayoutGrid,Boxes]
const historyBatches=ref([]),videoBound=ref(false),videoRecords=ref([])
const batchDraft=ref({rows:[],scene:0,style:0,engine:'local',pack:'images',autoCheck:false,token:crypto.randomUUID()})
const symbols=[Photo,PanelTop,Layers,FileText,Camera,Clapperboard]
const groupNames=['主图','详情页','海报','笔记','Live','视频']
const descriptions=['逐张绑定素材，保持原图主体','文字分层排版，支持整页与切片','竖版上新与方形活动图','标题、正文、话题独立编辑','选定图片制作静音运镜样片','智能脚本、模型原声与高清导出']
const presets=[
 ['商品上新全套',[5,6,2,1,3,1]],['基础商品套图',[5,0,0,0,0,0]],['详情页与海报',[5,6,2,0,0,0]],['日常种草',[3,0,0,1,0,0]],['动态展示',[4,0,0,0,3,1]]]
const src=f=>f?'/api/v1/commerce/file/'+f:''
const p=ref(),projects=ref([]),snaps=ref([]),runs=ref([]),origin=ref(''),page=ref(0),group=ref('image'),modal=ref(''),msg=ref(''),busy=ref(false),dirty=ref(false),ready=ref(false)
const brands=ref([]),voiceReady=ref(false)
const models=ref(null),cloudRecords=ref([]),hasSample=ref(false)
const cloud=computed(()=>c.value?.engine==='cloud')
const canCombine=computed(()=>c.value.counts[0]===5&&c.value.sources.length<=1)
function showSample(){act(async()=>{await save();opened(await call('sample',{}));await refresh()})}
function selectCloud(){
 c.value.engine='cloud'
 c.value.strategy=canCombine.value?'sheet':'individual'
 if(!models.value)modal.value='个人模型'
}
const catalog=ref([]), conflict=ref(false)
const selected=ref(''),edit=ref(null),q=ref(),share=ref(),qr=ref(''),scopeKey=ref('')
const panel=ref(''),pick=ref(''),graph=ref(false),query=ref(''),favorite=ref(false)
const c=computed(()=>p.value?.config),draft=computed(()=>p.value.state==='draft')
const working=computed(()=>!!p.value?.running)
const failedEdit=computed(()=>p.value.errors?.[selected.value]&&runs.value.find(r=>r.project===p.value.id&&r.plan.target===selected.value&&r.plan.edit?.clips&&r.errors?.[selected.value])?.plan.edit)
const keys=computed(()=>projectIds(p.value))
const slots=computed(()=>keys.value.filter(id=>kind(id)===group.value))
const source=computed(()=>c.value.sources.length?c.value.sources.map(src):(cloud.value?[0]:[0,2,4]).map(i=>'/api/v1/commerce/assets/demo'+i+'.jpg'))
const current=computed(()=>selected.value&&active(p.value,selected.value))
const links=computed(()=>keys.value.filter(k=>inputs(p.value,k).includes(selected.value)))
const readyCount=computed(()=>keys.value.filter(k=>active(p.value,k)).length)
const sorted=computed(()=>types.filter(t=>keys.value.some(k=>kind(k)===t)))
const favorites=ref([]),personal=ref([]),lastError=ref('')
const shareUrl=computed(()=>share.value?location.origin+'/d/commerce/'+share.value.id:'')
const allWorks=computed(()=>snaps.value.filter(s=>page.value===5?!!s.expires:!s.expires))
const selectedMedia=computed(()=>p.value.order.filter(id=>kind(id)!=='note').length)
const filesMissing=computed(()=>c.value.sources.length===0&&c.value.name!=='珍珠项链')
const currentReview=ref(0),profileDraft=ref({})
const fields={category:'商品类目',appearance:'外观与结构',material:'可见质感',highlights:'可见卖点',protect:'保留特征'}
const review= computed(()=>p.value?.slots[selected.value]?.versions[currentReview.value])
const verdict={pass:'检查通过',review:'需人工确认',unknown:'无法判断'}
const status=v=>({accepted:'人工通过',rejected:'已排除'}[v?.decision]||verdict[v?.inspection?.verdict]||'未检查')
const original=computed(()=>{const i=index(selected.value)-1;return source.value[c.value.sources.length?(c.value.mapping[i]??(i%c.value.sources.length)):0]})
function compare(k,version){
 target(k);currentReview.value=version??p.value.slots[k].current;modal.value='商品一致性检查'
}
function decide(decision){
 act(async()=>{
   apply(await call('review',{...base(),target:selected.value,version:currentReview.value,decision}))
   toast('已记录当前版本的人工判断')
 })
}
function profile(restore=false){
 profileDraft.value={name:c.value.name,...Object.fromEntries(Object.keys(fields).map(k=>[k,''])),...p.value.analysis,...c.value.identity}
 if(restore&&p.value.analysis)Object.assign(profileDraft.value,p.value.analysis)
 else if(c.value.identity)profileDraft.value.name=c.value.name
 modal.value='核对商品特征'
}
function adopt(){
 act(async()=>{
   const data=profileDraft.value
   c.value.name=data.name.trim()||c.value.name
   c.value.identity=Object.fromEntries(Object.keys(fields).map(k=>[k,data[k].trim()]))
   if(p.value.name==='我的商品 · 上新')p.value.name=c.value.name+' · '+scenes[c.value.scene]
   c.value.confirmed=false
   await save();modal.value='';toast('已保存特征，请核对商品资料')
 })
}
const scopeLabels={flow:'本地工作流',film:'本地宣传片',edit:'保存新版本',relink:'更新所选成品',analyze:'商品智能分析',inspect:'一致性检查',design:'本地智能排版',sample:'生成样稿',full:'制作整套',rest:'继续制作',resume:'继续未完成项',redo:'重做单项',sync:'更新关联'}
let toastTimer
function toast(s){msg.value=s;clearTimeout(toastTimer);toastTimer=setTimeout(()=>msg.value='',4200)}
// Normal uploads need no server renderer. Older browsers can use the shared processor.
async function prepareUpload(input,logo){
 const match=/^data:image\/(png|jpeg|webp);base64,(.+)$/.exec(input?.data)
 if(!match||!window.createImageBitmap)return input
 const raw=atob(match[2])
 if(raw.length>8*1024*1024)throw Error('单张图片不能超过 8 MB')
 const bytes=new Uint8Array(raw.length)
 for(let i=0;i<raw.length;i++)bytes[i]=raw.charCodeAt(i)
 const bitmap=await createImageBitmap(new Blob([bytes],{type:'image/'+match[1]})).catch(()=>null)
 if(!bitmap)return input
 try{
  if(bitmap.width*bitmap.height>32000000)throw Error('图片尺寸超限')
  const canvas=document.createElement('canvas')
  const scale=Math.min(1,(logo?512:2400)/Math.max(bitmap.width,bitmap.height))
  canvas.width=Math.max(1,Math.round(bitmap.width*scale))
  canvas.height=Math.max(1,Math.round(bitmap.height*scale))
  const g=canvas.getContext('2d')
  if(!g)return input
  if(!logo){g.fillStyle='#fff';g.fillRect(0,0,canvas.width,canvas.height)}
  g.drawImage(bitmap,0,0,canvas.width,canvas.height)
  const data=canvas.toDataURL(logo?'image/png':'image/jpeg',.94)
  return data.startsWith('data:image/')&&data.length<11*1024*1024?{data,prepared:true}:input
 }finally{bitmap.close()}
}
async function call(path,data){
 if(wash.value&&canWash.value&&(['start','run-flow','batch-start'].includes(path)||path==='compose'&&(data?.confirm||data?.resume)||path==='pipeline'&&data?.confirm&&!data.stop))data={...data,wash:wash.value}
 if(path==='upload'||path==='logo')data=await prepareUpload(data,path==='logo')
 const headers={'X-Studio-Account':identity.value.user.id,'X-CSRF-Token':identity.value.csrfToken,'X-Commerce-Quote':pricing.value?.profile||''}
 const r=await fetch('/api/v1/commerce/api/'+path,data?{method:'POST',headers:{...headers,'Content-Type':'application/json'},body:JSON.stringify(data)}:{headers})
 let v=await r.json()
 if(r.status===202&&v.queueId){
  toast('已进入后台任务队列，可离开画布。')
  const id=v.queueId
  for(;;){
   const poll=await fetch('/api/v1/jobs/'+id,{headers,cache:'no-store'})
   if(!poll.ok)throw Error('请在主工作台的任务队列中核对进度')
   const item=(await poll.json()).data
   if(item.canvas){v=item.canvas;break}
   if(!['queued','running'].includes(item.state))throw Error(item.error||item.label)
   await new Promise(resolve=>setTimeout(resolve,1700))
  }
 }
 if(r.status===409&&path==='save'){conflict.value=true;modal.value='保存冲突'}
 if(!r.ok)throw Error(v.message||v.error?.message||v.error||'请重试')
 return ['quote','batch-quote','script','compose','pipeline'].includes(path)?markQuote(v,headers['X-Commerce-Quote']):v
}
async function act(fn){
 if(busy.value)return
 busy.value=true;lastError.value=''
 try{await fn()}catch(e){lastError.value=e.message;toast(e.message)}finally{busy.value=false}
}
const base=()=>({id:p.value.id,revision:p.value.revision})
function apply(v){
 p.value=v
 const i=projects.value.findIndex(t=>t.id===v.id)
 if(i<0)projects.value.unshift(v);else projects.value[i]=v
 dirty.value=false
}
async function refresh(){
 const d=await call('init')
 pricing.value=d.pricing
 voiceReady.value=d.voiceReady;brands.value=d.brands
 historyBatches.value=d.batches;videoBound.value=d.videoBound;videoRecords.value=d.videoRecords
 models.value=d.models;cloudRecords.value=d.cloudRecords;hasSample.value=d.hasSample
 catalog.value=d.catalog;origin.value=d.origin;projects.value=d.projects;snaps.value=d.snapshots;runs.value=d.runs
}
function remember(){
 storage.setItem('lg-lab-'+p.value.id,JSON.stringify({favorites:favorites.value,personal:personal.value}))
}
function opened(v){
 conflict.value=false;apply(v);modal.value='';page.value=0;group.value=sorted.value[0]||'image';selected.value='';graph.value=false;panel.value=''
 storage.setItem('activeProject',v.id)
 const cache=JSON.parse(storage.getItem('lg-lab-'+v.id)||'{}')
 favorites.value=cache.favorites||[];personal.value=cache.personal||[]
 if(v.running)poll(v.id)
}
async function save(){
 if(!draft.value||!dirty.value)return
 const sent=JSON.stringify([p.value.name,c.value])
 const v=await call('save',{...base(),name:p.value.name,config:c.value})
 if(sent!==JSON.stringify([p.value.name,c.value])){
   p.value.revision=v.revision; dirty.value=true
   return save()
 }
 apply(v)
}
const duplicateNames=computed(()=>repeatedNames(projects.value))
async function newOne(config=defaults(),name){
 const v=await call('new',{config,name:nextProjectName(name||config.name+' · '+scenes[config.scene],projects.value)})
 opened(v)
}
onMounted(()=>act(async()=>{
 if(!location.hash||['#canvas','#board'].includes(location.hash)){
   void loadEditor().catch(()=>{})
   // Read-only list, scoped to this workspace. Consume once, never cache writes.
   const result=call('boards')
   void result.catch(()=>{})
   firstBoards={owner:identity.value.user.id,result}
 }
 await refresh()
 const v=projects.value.find(t=>t.id===storage.getItem('activeProject'))||projects.value[0]
 if(hasSample.value&&['#sample','#design','#product','#movie'].includes(location.hash)){
   const hash=location.hash,design=hash==='#design'
   opened(await call('sample',{}))
   history.replaceState(null,'',location.pathname)
   if(hash==='#product')graph.value=true
   if(hash==='#movie'&&!working.value&&active(p.value,'movie-1'))editSlot('movie-1')
   if(design){
     group.value='detail'
     if(!working.value&&!active(p.value,'detail-1')?.layout?.template){
       const qt=await call('quote',{...base(),scope:'design'})
       if(!qt.cloud?.count)await start(qt,crypto.randomUUID())
     }
   }
 }
 else if(v)opened(v);else await newOne()
 if(!location.hash||['#canvas','#board'].includes(location.hash))page.value=7
 else if(['#market','#gallery','#workflows'].includes(location.hash)){page.value=location.hash==='#market'?2:3;history.replaceState(null,'',location.pathname)}
 if(location.hash==='#batch'){page.value=6;history.replaceState(null,'',location.pathname)}
 ready.value=true
}))
watch(()=>p.value?.config,(_,prev)=>{if(prev&&p.value?.state==='draft')dirty.value=true},{deep:true,flush:'sync'})
let saveTimer
watch([()=>p.value?.config,()=>p.value?.name],()=>{
 clearTimeout(saveTimer)
 const saveLater=()=>{if(busy.value)saveTimer=setTimeout(saveLater,600);else if(dirty.value&&!conflict.value)act(save)}
 saveTimer=setTimeout(saveLater,1100)
},{deep:true})
window.addEventListener('beforeunload',e=>{if(dirty.value){e.preventDefault();e.returnValue=true}})
function go(i){act(async()=>{if(page.value===7)await free.value?.flush();await save();await refresh();query.value='';favorite.value=false;oldSuite.value=false;personalEntry.value=false;page.value=i;history.replaceState(null,'',location.pathname+(i===7?'#board':''));modal.value='';graph.value=false})}
function change(id,board=false){act(async()=>{await save();opened(await call('projects/'+id));graph.value=board})}
function returnToSlot(k){
 target(k);graph.value=false
 nextTick(()=>document.querySelector('article.focus')?.scrollIntoView({block:'nearest'}))
}
const closed=ref(JSON.parse(storage.getItem('closedLabTabs')||'[]'))
const tabs=computed(()=>projects.value.filter(t=>t.id===p.value?.id||!closed.value.includes(t.id)))
function closeTab(t){act(async()=>{
 await save()
 closed.value=[...new Set([...closed.value,t.id])]
 storage.setItem('closedLabTabs',JSON.stringify(closed.value))
 if(t.id===p.value.id){
   const other=projects.value.find(v=>!closed.value.includes(v.id))
   if(other)opened(await call('projects/'+other.id));else page.value=1
 }
})}
function setScheme(v){c.value.counts=[...v];fixSlots();modal.value=''}
function fixSlots(){
 const n=c.value.counts[0]||c.value.sources.length
 const l=c.value.counts[4]=Math.min(n,c.value.counts[4])
 const valid=c.value.liveSlots.filter(k=>k<=n)
 c.value.liveSlots=Array.from(new Set([...valid,...Array.from({length:n},(_,i)=>i+1)])).slice(0,l)
}
function toggle(i){
 c.value.counts[i]=c.value.counts[i]?0:defaults().counts[i]
 fixSlots()
}
function liveSelect(k){
 const a=c.value.liveSlots
 if(a.includes(k))a.splice(a.indexOf(k),1);else a.push(k)
 c.value.counts[4]=a.length
}
async function addFiles(ev){
 const files=[...ev.target.files];ev.target.value=''
 await act(async()=>{
 if(c.value.sources.length+files.length>9)throw Error('每款最多 9 张实拍图')
 for(const f of files){
   if(f.size>8*1024*1024)throw Error('单张图片不能超过 8 MB')
   const data=await new Promise((yes,no)=>{const r=new FileReader();r.onload=()=>yes(r.result);r.onerror=no;r.readAsDataURL(f)})
   const v=await call('upload',{data})
   if(!c.value.sources.length){c.value.price='';c.value.name='';c.value.facts='';c.value.sku='SKU-01';p.value.name='我的商品 · 上新';c.value.confirmed=false}
   c.value.identity=null;c.value.confirmed=false
   c.value.sources.push(v.file)
 }
 fixSlots()
 })
}
function removeFile(i){
 c.value.identity=null;c.value.sources.splice(i,1);c.value.mapping=[];c.value.confirmed=false;fixSlots()
 if(!c.value.sources.length){p.value.config=defaults();p.value.name='珍珠项链 · 冬季上新'}
}
let polling=''
async function poll(id){
 if(polling===id)return
 polling=id
 try{
 while(p.value.id===id&&working.value){
   await new Promise(resolve=>setTimeout(resolve,500))
   const v=await call('projects/'+id)
   if(p.value.id!==id)return
   if(v.revision>=p.value.revision)apply(v)
 }
 if(p.value.id===id){
   await refresh()
   if(p.value.state==='sample')group.value='image'
   const run=runs.value.find(v=>v.project===id)
   if(run?.state==='done'&&run.plan.scope==='analyze'){profile(true);return}
   if(run?.state==='done'&&run.plan.scope==='inspect'){compare(run.plan.target,run.plan.edit);return}
   const errors=Object.values(run?.errors||p.value.errors)
   if(errors.length)toast(errors[0])
   else if(selected.value&&p.value.slots[selected.value]?.current!==undefined&&p.value.slots[selected.value].current<p.value.slots[selected.value].versions.length-1)modal.value='版本对比'
   else toast('处理结束，已保存到当前项目')
 }
 }catch(e){toast('读取进度失败，可重新打开此项目')}finally{if(polling===id)polling=''}
}
function chooseProduct(item){
 const {name,sku,facts,price,sources,mapping,identity}=item
 Object.assign(c.value,{name,sku,facts,price,identity:identity?{...identity}:null,sources:[...sources],mapping:[...mapping],confirmed:false})
 p.value.name=name+' · '+scenes[c.value.scene]
 fixSlots();modal.value=''
}
function catalogSave(){act(async()=>{
 await save();const v=await call('catalog',base());catalog.value.unshift(v);toast('已存入画布商品档案')
})}
function quote(scope,target,edit){
 act(async()=>{
   const vision=['analyze','inspect'].includes(scope)
   if(vision&&!models.value){modal.value='个人模型';return}
   if(!vision&&cloud.value&&!models.value&&!['sync','design','relink'].includes(scope)&&(draft.value||!target||!['live','movie'].includes(kind(target)))){modal.value='个人模型';return}
   if(!vision&&!c.value.confirmed){document.querySelector('.consent')?.scrollIntoView({block:'center'});panel.value='';throw Error('请先在左栏勾选「已核对商品资料与图片使用权」')}
   if(!vision&&filesMissing.value&&keys.value.some(k=>kind(k)!=='note'))throw Error('自有商品请先上传实拍图')
   await save()
   q.value=await call('quote',{...base(),scope,target,edit})
   scopeKey.value=crypto.randomUUID()
   modal.value='确认制作计划'
 })
}
async function start(qt,key){
 checkQuote(qt)
 const v=await call('start',{...base(),scope:qt.scope,target:qt.target,edit:qt.edit,key,allowCloud:qt.cloud?.count,allowVideo:qt.video?.count,accepted:JSON.stringify(qt)})
 modal.value='';apply(v);group.value=['inspect','analyze'].includes(qt.scope)?'image':kind(qt.list[0])
 if(working.value)poll(v.id)
}
function editNow(){act(async()=>{
 const qt=await call('quote',{...base(),scope:'edit',target:selected.value,edit:edit.value})
 if(qt.video){
   q.value=qt;scopeKey.value=crypto.randomUUID();modal.value='确认制作计划';return
 }
 await start(qt,crypto.randomUUID())
})}
function target(k){selected.value=k;group.value=kind(k)}
function preview(k){target(k);modal.value='成品预览'}
function editSlot(k){
 if(p.value.wiring?.[k])return toast('请先在画布应用或取消该项的连线修改')
 target(k)
 const v=current.value
 if(v.note)edit.value={...v.note}
 else if(v.layout){
   edit.value=JSON.parse(JSON.stringify(v.layout))
   if(kind(k)==='detail'){
     const e=edit.value
     e.template??='经典';e.photo??=index(inputs(p.value,k)[0]);e.pan??=0;e.price??=''
     e.layers??=Object.fromEntries(['photo','decoration','eyebrow','title','body','price'].map((name,order)=>[name,{x:0,y:0,order,scale:1,opacity:1,locked:false,hidden:false}]))
   }
 }
 else if(kind(k)==='movie')edit.value=movieEdit(p.value,k)
 else if(v.durations)edit.value={durations:[...v.durations]}
 else return preview(k)
 modal.value='编辑成品'
}
function pickVersion(i){act(async()=>{
 apply(await call('select',{...base(),target:selected.value,version:i}))
 modal.value='';toast('已采用 V'+(i+1)+'，其他成品保持原版')
})}
function order(a){act(async()=>apply(await call('order',{...base(),order:a})))}
function checkItem(k){order(p.value.order.includes(k)?p.value.order.filter(id=>id!==k):[...p.value.order,k])}
function move(i,step){let a=[...p.value.order];a.splice(i+step,0,a.splice(i,1)[0]);order(a)}
async function showShare(s){share.value=s;qr.value=await QRCode.toDataURL(shareUrl.value,{width:288,margin:2});modal.value='手机扫码查看'}
function snapshot(mode){act(async()=>{
 const s=await call('snapshot',{...base(),order:p.value.order,share:mode==='share'})
 await refresh()
 if(mode==='share')await showShare(s)
 else if(mode==='zip')location.assign('/api/v1/commerce/api/archive/'+s.id)
 else{toast('已保存到我的作品');modal.value=''}
})}
function long(){act(async()=>{const v=await call('long',base());location.assign(src(v.file)+'?download')})}
function copy(text){navigator.clipboard.writeText(text).then(()=>toast('✓ 已复制')).catch(()=>toast('请手动选择文字复制'))}
async function saveGraph(data){
 if(busy.value)throw Error('请等待保存完成')
 busy.value=true
 try{await save();apply(await call('graph',{...base(),...data}))}finally{busy.value=false}
}
function branch(target,remove){act(async()=>{
 apply(await call('branch',{...base(),target,remove}));selected.value=''
 toast(remove?'已删除副本':'已创建独立副本，可编辑后加入交付')
})}
function runFlow(project,data){act(async()=>{
 await save()
 const next=await call('run-flow',{id:project.id,revision:project.revision,...data})
 if(next.id!==p.value.id||page.value){opened(next);graph.value=true}
 else{apply(next);modal.value='';poll(next.id)}
})}
function saveFlow(data){act(async()=>{
 await call('save-flow',{...base(),...data})
 toast('已保存到技能市场 · 仅自己可见')
})}
function usePlan(v,i){act(async()=>{
 await save();const config=defaults();config.counts=[...v];config.style=i%4;config.liveSlots=config.liveSlots.slice(0,v[4])
 await newOne(config)
})}
const launch=computed(()=>c.value.mode==='sample'&&c.value.counts[0]?'sample':'full')
</script>
<template>
<div v-if="!ready" class="splash">{{lastError||'灵感AI · 正在打开AI 创作画布'}}</div>
<div v-else class="app" :class="{wideCanvas:page===7}">
 <aside class="rail" v-if="page!==7">
   <div class="brand"><i></i><strong>灵感AI</strong></div>
   <a class="btn" href="/app/home">← 返回主工作台</a>
   <a class="btn" href="/app/home?queue=open" target="_blank" rel="noopener">任务队列 ↗</a>
   <button v-for="i in [7,0,1,2,3,4,5,6]" :class="{here:i===page}" @click="go(i)" :title="menu[i]"><component :is="icons[i]"/><span>{{menu[i]}}</span></button>
   <div class="spacer"></div>
   <button class="mobileBinding" @click="modal='个人模型'" title="个人模型"><Settings2/><span>个人模型</span></button>
   <button @click="modal='制作记录'"><History/><span>制作记录</span></button>
   <div class="env"><ShieldCheck/><div><b>当前账号</b><small>画布独立保存</small></div></div>
 </aside>
 <div class="main">
  <header v-if="page!==7"><div class="row"><span class="muted">工作台　 /　 电商创作　 / </span>{{graph?'套装画布':menu[page]}}</div><div class="row"><GenerationWash v-if="canWash" toolbar v-model="wash"/><button class="link" v-if="hasSample&&page!==7" @click="showSample"><Images/>云端实测样例</button><button @click="modal='个人模型'"><Settings2/>个人模型{{models||videoBound?' · 已设置':''}}</button></div></header>
  <div class="bar pageTitle" v-if="page!==7&&page!==2&&page!==3"><div class="row"><input v-if="page===0" class="projectTitle" :disabled="!draft" v-model="p.name" maxlength="60" @input="dirty=true"><h2 v-else>{{menu[page]}}</h2><span v-if="!page" class="badge green">{{dirty?'待保存':working?'制作中':'已保存'}}</span></div>
   <div class="row">
   <button v-if="!page" @click="act(async()=>{await save();await newOne({...c,confirmed:false},p.name+' 副本')})"><Copy/>复制项目</button>
   <button v-if="!page" @click="go(6)"><LayoutGrid/>多款批量制作</button><button v-if="page!==6" class="primary" @click="act(async()=>{await save();await newOne()})"><Plus/>新建项目</button></div>
  </div>
  <FreeCanvas v-if="page===7" ref="free" :insertion="insertion" @inserted="insertion=null" @leave="go(0)" :call="editorCall" :models="models" :projects="projects" @settings="modal='个人模型'"><GenerationWash v-if="canWash" toolbar v-model="wash"/></FreeCanvas>
  <Batch v-else-if="page===6" :call="call" :refresh="refresh" :bound="!!models" :history="historyBatches" :projects="projects" :draft="batchDraft" @open="id=>change(id)" @settings="modal='个人模型'"/>
  <CanvasHub v-else-if="(page===2||page===3)&&!oldSuite" :key="page" :initial="page===2?'skill':personalEntry?'personal':'flow'" :call="call" @insert="useCanvasItem" @suite="oldSuite=true"/>
  <Library v-else-if="page===2||page===3" :key="page" :page="page" :call="call" :presets="presets" :projects="projects" :current="p" :busy="busy" @builtin="usePlan" @board="id=>change(id,true)" @run="(v,id)=>runFlow(v,{recipe:id})"/>
  <main v-else-if="page" class="library">
   <div class="bar"><h3>{{['','继续编辑项目','按制作任务选择套装','预览示例 · 套用制作方案','已保存的套装版本','手机领取链接'][page]}}</h3><div class="row"><button v-if="page===2||page===3" @click="favorite=!favorite" :class="{chosen:favorite}"><Heart/>我的收藏</button><input placeholder="搜索名称" v-model="query"></div></div>
   <button class="primary" v-if="page===1" @click="go(7)"><Boxes/>打开无限画布</button>
   <div class="cards" v-if="page===1"><article v-for="t in projects.filter(v=>v.name.includes(query))">
    <img class="cover" :src="src(active(t,'image-1')?.file||t.config.sources[0])||'/api/v1/commerce/assets/demo0.jpg'">
    <h3>{{t.name}}</h3><small v-if="duplicateNames.has(t.name.trim())">项目编号 {{t.id.slice(0,8)}} · </small><small>{{t.config.sku}} · {{Object.keys(t.slots).length}} 项成品</small>
    <div class="row"><button class="primary" @click="change(t.id)">继续创作 <ArrowRight/></button><button @click="change(t.id,true)"><Boxes/>套装画布</button></div>
   </article></div>
   <template v-else>
    <p v-if="!allWorks.length">还没有{{page===5?'交付链接':'保存的作品'}}。请在快速创作中选择成品。</p>
    <div class="saved bar" v-for="s in allWorks.filter(s=>s.name.includes(query))"><div><h3>{{s.name}}</h3><small>{{new Date(s.at).toLocaleString()}}　·　{{s.items.length}} 项　{{s.revoked?'已撤销':s.expires?'有效至 '+new Date(s.expires).toLocaleString():''}}</small></div>
    <div class="row"><button @click="change(s.project)">当前项目</button>
     <template v-if="page===5"><button v-if="!s.revoked" @click="act(async()=>{await call('revoke',{id:s.id});await refresh()})">撤销</button><button :disabled="s.revoked||s.expires<Date.now()" @click="showShare(s)">查看领取页</button></template>
     <a class="btn" v-else :href="'/api/v1/commerce/api/archive/'+s.id">导出此版本</a>
    </div></div>
   </template>
  </main>
  <template v-else>
   <nav><div v-for="t in tabs" :class="{open:t.id===p.id}" @click="change(t.id)"><Boxes/><span>{{t.name}}</span><button class="icon" @click.stop="closeTab(t)"><X/></button></div><button @click="go(1)" class="link"><History/>全部项目</button></nav>
   <Graph v-if="graph" :project="p" :key="p.id" :disabled="busy" :persist="saveGraph" @back="graph=false" @edit="editSlot" @history="k=>{target(k);modal='版本对比'}" @delivery="modal='交付清单'" @branch="branch" @redo="k=>{target(k);quote('redo',k)}" @node="data=>runFlow(p,data)" @freeze="saveFlow" @market="go(2)" @update="list=>quote('relink',undefined,list)" @open="returnToSlot"/>
   <div v-else class="stage">
    <section class="left">
     <div class="bar"><h2>商品与素材</h2><button v-if="draft" class="link ink" @click="modal='商品档案'">商品档案</button><span v-else class="badge">{{c.sku}}</span></div>
     <button class="bar w" @click="modal='商品资料'"><span>{{c.name||'填写商品名称'}}</span><ChevronRight/></button>
     <img class="hero" :src="source[0]"/>
     <div class="bar"><b>{{c.sources.length?'商品实拍':'示例商品'}} · {{source.length}} / 9</b><button v-if="draft" class="link" @click="pick.click()"><Plus/>上传实拍</button></div>
     <input type="file" hidden accept="image/jpeg,image/webp,image/png" multiple ref="pick" @change="addFiles">
     <div class="thumbs"><div v-for="(s,i) in source"><img :src="s"/><button v-if="c.sources.length&&draft" class="remove icon" @click="removeFile(i)"><X/></button></div></div>
     <div class="facts"><b>{{c.name}}</b><p>{{c.facts||'未填写规格'}}</p><small v-if="!c.sources.length">本地绘制的示例项链，可换成自己的实拍图。</small></div>
     <div v-if="draft" class="intelligence">
       <button class="w" @click="p.analysis?profile(true):quote('analyze')" :disabled="busy"><Sparkles/>{{p.analysis?'查看分析结果':'商品智能分析'}}</button>
       <button class="link" @click="profile(false)">{{c.identity?'修改已确认的商品特征':'手动填写特征'}}</button>
       <small v-if="p.errors.analyze" class="ink">{{p.errors.analyze}}</small>
     </div>
     <div v-if="c.identity" class="grey"><b>{{c.identity.category||'商品特征'}}</b><p>{{c.identity.protect||c.identity.appearance}}</p></div>
     <button v-if="draft" @click="modal='商品资料'" class="w"><Settings2/>编辑资料与图片对应</button>
     <label class="consent"><input type="checkbox" v-model="c.confirmed" :disabled="!draft">已核对商品资料与图片使用权</label>
     <p v-if="!draft">商品资料已锁定。换款请点击「复制项目」。</p>
    </section>
    <section class="middle">
    <div class="scroll" :key="p.id+draft">
     <template v-if="draft">
      <div class="bar"><h2>本次要制作什么</h2><button class="link" @click="setScheme(c.counts.some(Boolean)?[0,0,0,0,0,0]:defaults().counts)">{{c.counts.some(Boolean)?'全部取消':'全选'}}</button></div>
      <div class="plan bar"><div><h3>{{scenes[c.scene]}}套装</h3><small>已选 {{sorted.length}} 类 · 共用同一款商品资料</small></div><button @click="modal='切换方案'">切换方案</button></div>
      <div v-for="(t,i) in types" class="planRow">
       <label><input type="checkbox" :checked="c.counts[i]>0" @change="toggle(i)" :disabled="i===4&&!c.counts[0]&&!c.sources.length"><component :is="symbols[i]"/><div><h3>{{labels[t]}}</h3><small>{{descriptions[i]}}</small></div></label>
       <select v-if="c.counts[i]&&i<3" v-model="c.counts[i]" @change="fixSlots"><option v-for="n in i===2?2:9" :value="n">{{n}} {{unit[i]}}</option></select>
       <span v-else-if="c.counts[i]">{{c.counts[i]}} {{unit[i]}}</span><span v-else class="muted">未选</span>
       <button v-if="i===4&&c.counts[i]" @click="modal='实况图来源'">选图</button>
      </div>
      <p>详情页、海报和视频复用商品图。{{cloud?'AI 重绘可能改变细节，请核对款式与规格。':'本地制作仅使用已提供的角度。'}}</p>
     </template>
     <template v-else>
      <div class="bar"><h2>生成结果 <small style="display:inline">{{readyCount}} / {{keys.length}} 项</small></h2><button @click="act(async()=>{await save();graph=true})"><Boxes/>展开画布</button></div>
      <div class="plan" v-if="working"><div class="bar"><b>{{p.processing?titleOf(p.processing):'准备中'}}</b><button @click="act(async()=>apply(await call('stop',base())))" :disabled="p.stop">{{p.stop?'正在停止':'停止后续步骤'}}</button></div><RollingProgress label="生成结果进度" :value="readyCount" :max="keys.length"/></div>
      <div class="bar plan" v-else-if="p.state==='sample'"><div><h3>样稿已就绪</h3><small>请核对外观和款式，确认后再继续。</small></div><button class="primary" @click="quote('rest')" v-if="readyCount<keys.length">采用并继续</button></div>
      <div class="grey ink" v-if="!working&&Object.keys(p.errors).length">{{Object.values(p.errors)[0]}}</div>
      <div class="row group"><button v-for="t in sorted" :class="{chosen:group===t}" @click="group=t;selected=''">{{groupNames[types.indexOf(t)]}} {{keys.filter(k=>kind(k)===t).length}}</button></div>
      <div class="bar designHead" v-if="group==='detail'&&!working&&slots.some(k=>active(p,k))">
       <div><b>智能详情页</b><small>仅调整已有屏幕的版式，保留旧版本</small></div>
       <button @click="quote('design')"><Sparkles/>一键智能排版</button>
      </div>
      <div :class="group==='note'?'':'results'">
       <article v-for="k in slots" :key="k" :class="{focus:k===selected}" @click="target(k)">
        <template v-if="active(p,k)">
         <div class="asset">
          <div v-if="group==='note'" class="note"><h2>{{active(p,k).note.title}}</h2><p>{{active(p,k).note.body}}</p><p class="ink">{{active(p,k).note.tags}}</p></div>
          <video v-else-if="active(p,k).durations" controls playsinline :poster="src(active(p,k).cover)" :src="src(active(p,k).file)"></video>
          <template v-else><img :src="src(active(p,k).file)" @click.stop="preview(k)"><DeliveryBadge canvas :image="active(p,k).file"/></template>
          <button class="tick" :class="{on:p.order.includes(k)}" @click.stop="checkItem(k)" :disabled="working" :aria-label="'选择'+k">{{p.order.includes(k)?p.order.indexOf(k)+1:''}}</button>
         </div>
         <div class="bar meta"><b>{{groupNames[types.indexOf(group)]}} {{p.branches?.[k]?'副本 '+(index(k)-100):index(k)}}</b><button class="link" @click="modal='版本对比';target(k)">V{{p.slots[k].current+1}} <History/></button></div>
         <template v-if="group==='image'">
          <button class="w reviewBtn" @click.stop="compare(k)" :disabled="working"><ShieldCheck/>{{status(active(p,k))}} · 对照</button>
          <small v-if="active(p,k).width">{{active(p,k).width}} × {{active(p,k).height}}</small>
          <small class="ink">{{active(p,k).sizeWarning}}</small>
         </template>
         <small v-if="group==='movie'">{{active(p,k).width||540}} × {{active(p,k).height||720}} · {{active(p,k).hasAudio?'有声':'静音'}}</small>
         <small v-if="group==='movie'&&active(p,k).silentShots?.length">第 {{active(p,k).silentShots.join('、')}} 镜源片无音轨</small>
         <small v-if="active(p,k).reused">已复用 {{active(p,k).reused.filter(Boolean).length}} / {{active(p,k).reused.length}} 个镜头</small>
         <small class="ink" v-if="stale(p,k)">{{p.wiring?.[k]?'有待确认的连接':'底图有新版'}}</small>
         <div class="row ops">
          <button v-if="group!=='image'" @click.stop="editSlot(k)" :disabled="working">{{group==='movie'?'编辑分镜':'编辑'}}</button>
          <button v-else @click.stop="target(k);quote('redo',k)" :disabled="working"><RefreshCw/>重做</button>
          <a v-if="active(p,k).file" :href="src(active(p,k).file)+'?download'" class="btn icon" title="下载"><Download/></a>
          <button v-else @click="copy(asText(active(p,k).note))"><Copy/>复制</button>
         </div>
        </template>
        <div class="placeholder" :class="{loading:working&&k===p.processing}" v-else>{{titleOf(k)}}<small>{{p.errors[k]||(p.processing===k?'制作中':working?'等待中':'待制作')}}</small><RollingProgress v-if="working&&!p.errors[k]" compact style="width:75%" label="成品制作进度" :waiting="k!==p.processing"/></div>
       </article>
      </div>
      <div class="bar" style="margin-top:18px"><small>当前已选 {{p.order.length}} 项。点角标调整交付顺序。</small><button v-if="group==='detail'&&!working" @click="long">导出所选长图</button></div>
      <p class="warn" v-if="Object.keys(p.errors).length">部分处理未成功 · {{Object.values(p.errors)[0]}}</p>
     </template>
    </div>
    <footer v-if="!draft"><button class="primary" @click="modal='交付清单'" :disabled="working||!p.order.length"><Smartphone/>手机扫码查看</button><button @click="snapshot('save')" :disabled="working||!p.order.length">保存为作品</button><button @click="snapshot('zip')" :disabled="working||!p.order.length"><Download/>导出素材包</button></footer>
    </section>
    <button class="settingsToggle primary" @click="panel='open'">创作设置</button>
    <section class="right" :class="{expanded:panel}">
     <div class="scroll">
     <div class="bar"><h2>{{draft?'创作设置':current?'当前版本':'制作概况'}}</h2><button v-if="panel" @click="panel=''"><X/></button><span class="badge" v-else>{{cloud?'云端图文':'本地'}}</span></div>
     <template v-if="draft">
      <label class="label">制作引擎</label>
      <div class="segments"><button :class="{primary:!cloud}" @click="c.engine='local'">本地制作</button><button :class="{primary:cloud}" @click="selectCloud">云端 AI</button></div>
      <template v-if="cloud">
       <div class="grey" style="margin-top:10px"><button class="link" @click="modal='个人模型'">{{models?'已绑定模型':'设置个人模型'}} <ChevronRight/></button>
       <p v-if="models" style="overflow-wrap:anywhere">{{models.text}}<br>{{models.image_edit}}</p>
       <template v-if="c.counts[0]">
        <div class="segments"><button :disabled="!canCombine" :class="{primary:c.strategy==='sheet'}" @click="c.strategy='sheet'">组合出图</button><button :class="{primary:c.strategy==='individual'}" @click="c.strategy='individual'">高清逐张</button></div>
        <p v-if="c.strategy==='sheet'">{{canCombine?'1 次出图，切分 4 个画面，第 5 张保留参考图。单张分辨率较低。':'组合方案仅支持单图和 5 个主图位，请切换高清逐张。'}}</p>
        <p v-else>每张主图单独请求，按位置使用参考图。</p>
       </template>
       <small>详情、海报和笔记共用一次文案生成。视频在本机合成。</small></div>
      </template>
      <template v-if="cloud&&c.counts[0]">
       <div v-if="c.strategy==='individual'"><label class="label">逐张输出规格</label>
        <div class="segments"><button :class="{primary:c.quality==='standard'}" @click="c.quality='standard'">标准</button><button :class="{primary:c.quality==='hd'}" @click="c.quality='hd'">高清</button></div>
        <p v-if="c.quality==='hd'">请求 {{sizes[c.ratio]}} · 保留实际尺寸</p>
        <button class="w" @click="modal='商品资料'">逐张设置参考图与构图</button>
       </div>
       <label class="consent"><input type="checkbox" v-model="c.autoCheck">逐张检查商品一致性</label>
       <small>{{c.autoCheck?'每个新画面增加 1 次识图，发现差异不会自动重做。':'默认关闭，可在成品下方单独对照。'}}</small>
      </template>
      <template v-if="c.counts[1]"><label class="label">详情页设计</label>
       <div class="segments"><button :class="{primary:c.design==='smart'}" @click="c.design='smart'">智能编排</button><button :class="{primary:c.design==='classic'}" @click="c.design='classic'">经典图文</button></div>
      </template>
      <label class="label">发布场景</label><div class="segments"><button v-for="(s,i) in scenes" :class="{primary:c.scene===i}" @click="c.scene=i">{{s}}</button></div>
      <label class="label">商品保留方式</label><div class="grey">{{cloud?'参考实拍重绘 · 请核对商品细节':'保留原图 · 适配底色'}}</div>
      <label class="label">构图比例</label><div class="segments"><button v-for="r in ['3:4','1:1','9:16','4:3']" :class="{primary:c.ratio===r}" @click="c.ratio=r">{{r}}</button></div>
      <label class="label">背景色调</label><div class="segments"><button class="swatch" v-for="(s,i) in colors" :style="{background:['#466251','#c58d87','#d4b798','#8196b1'][i]}" @click="c.style=i" :title="s"><Check v-if="i===c.style"/></button></div>
      <label class="label">执行方式</label><div class="segments"><button v-for="(m,i) in ['sample','full']" :class="{primary:c.mode===m}" @click="c.mode=m">{{i?'整套制作':'先看样稿'}}</button></div>
      <p>{{launch==='sample'?(cloud&&c.strategy==='sheet'?'先展示首张，继续时复用其余画面。':'先制作一张主图，确认后继续。'):'核对清单后一次制作全部选中内容。'}}</p>
      <template v-if="c.counts[4]"><label class="label">实况样片时长</label><div class="segments"><button v-for="s in 3" :class="{primary:s===c.seconds}" @click="c.seconds=s">{{s}} 秒</button></div></template>
      <div class="grey" v-if="!cloud"><b>本地制作</b><p>初版使用本地排版、规则文案与静音运镜。打开分镜可继续选择 AI 镜头、调节原声并导出高清成片。</p></div>
     </template>
     <template v-else-if="current">
       <img v-if="current.file" class="hero" :src="src(current.cover||current.file)">
       <h3>{{titleOf(selected)}} · V{{p.slots[selected].current+1}}</h3><small v-if="current.source">{{current.source}}</small>
       <p v-if="links.length">关联使用　{{links.map(titleOf).join('、')}}</p>
       <button class="w" @click="modal='版本对比'">对比历史版本</button>
       <button class="w" v-if="kind(selected)!=='image'" @click="editSlot(selected)" :disabled="working">编辑当前成品</button>
       <button class="w" v-if="stale(p,selected)" :disabled="working" @click="quote('sync',selected)">应用新版底图</button>
       <p>旧版将继续保留。更新关联成品需要单独确认。</p>
       <button class="link" @click="selected=''">返回制作概况</button>
     </template>
     <template v-else>
       <div class="bar stat" v-for="t in sorted"><span>{{labels[t]}}</span><b>{{keys.filter(k=>kind(k)===t&&active(p,k)).length}} / {{keys.filter(k=>kind(k)===t).length}}</b></div>
       <p v-if="p.verified">已载入实测成品 · 无新增费用。前四张主图来自组合出图，第五张为原图。视频由本机合成。</p><p v-else>点选卡片，查看该项历史版本和关联成品。</p>
       <button class="w" @click="modal='制作记录'">制作记录</button>
     </template>
     </div>
     <footer class="stack">
      <button v-if="draft" class="primary w" :disabled="busy" @click="quote(launch)">一键生成商品全套素材</button>
      <button v-else-if="working" class="primary w" disabled>制作中…</button>
      <button v-else-if="p.state==='sample'&&readyCount<keys.length" class="primary w" @click="quote('rest')">采用样稿并继续</button>
      <button v-else-if="readyCount<keys.length" class="primary w" @click="quote('resume')">继续未完成项</button>
      <button v-else-if="current" :disabled="!!p.branches?.[selected]||!!p.wiring?.[selected]" @click="quote('redo',selected)" class="w">仅重做此项</button>
      <button v-else @click="modal='交付清单'" class="w" :disabled="!p.order.length">检查交付清单</button>
      <small>{{draft?'下一步核对清单 · 暂不提交':cloud?'实际费用以供应商账单为准':'本地制作'}}</small>
     </footer>
    </section>
   </div>
  </template>
 </div>

 <div v-if="modal" class="mask" @click.self="!conflict&&(modal='')">
 <div class="dialog" :class="{wide:['编辑成品','版本对比','商品一致性检查'].includes(modal),designer:modal==='编辑成品'&&['detail','movie'].includes(group)}">
 <div class="bar"><h2>{{modal==='编辑成品'&&group==='movie'?'宣传视频 · 编辑分镜':modal}}</h2><button v-if="!conflict" class="icon" @click="modal=''"><X/></button></div>
 <template v-if="modal==='核对商品特征'">
  <div class="bar grey"><img :src="source[0]" width="74" alt="商品参考"><div><b>{{p.analysis?'AI 分析建议':'商品特征'}}</b><p>确认后用于出图与文案。请核对名称和特征，规格与活动价始终取自手工资料。</p></div></div>
  <label class="label">商品名称</label><input class="w" maxlength="50" v-model="profileDraft.name">
  <div v-for="(label,key) in fields"><label class="label">{{label}}</label><input class="w" maxlength="160" v-model="profileDraft[key]"></div>
  <p v-if="p.analysis?.uncertain" class="ink">请核实 · {{p.analysis.uncertain}}</p>
  <button class="primary w" @click="adopt" :disabled="busy">确认并保存商品特征</button>
 </template>
 <template v-if="modal==='商品一致性检查'&&review">
  <div class="compare">
   <div><b>对应参考图</b><img :src="original" alt="对应参考图"></div>
   <div><div class="bar"><b>主图 {{index(selected)}}</b><select v-model="currentReview"><option v-for="(v,i) in p.slots[selected].versions" :value="i">V{{i+1}}{{i===p.slots[selected].current?' · 已采用':''}}</option></select></div><img :src="src(review.file)" alt="生成图"></div>
  </div>
  <div class="bar stat"><h3>{{status(review)}}</h3>
   <button v-if="!review.inspection" @click="quote('inspect',selected,currentReview)" :disabled="busy"><Sparkles/>AI 一致性检查</button>
   <small v-else>{{displayModel(review.inspection.model)}} · {{verdict[review.inspection.verdict]}}</small>
  </div>
  <template v-if="review.inspection"><p>{{review.inspection.reason}}</p>
   <div class="bar stat" v-for="row in review.inspection.checks"><b>{{row.part}}</b><span>{{row.note}}</span><small>{{verdict[row.status]}}</small></div>
  </template>
  <p v-else>请对照款式、颜色、数量、纹理和标识。人工核对免费，也可单独发起一次模型检查。</p>
  <small v-if="review.decision==='rejected'" class="ink">已排除，使用此图的内容需更新底图或取消勾选后才能交付。已发出的链接需单独撤销。</small>
  <div class="bar reviewActions"><button @click="decide('accepted')" :disabled="busy">人工确认一致</button><button @click="decide('rejected')" :disabled="busy">排除此版本</button><button @click="decide('pending')" :disabled="busy">撤销判断</button>
  <button class="primary" @click="pickVersion(currentReview)" v-if="currentReview!==p.slots[selected].current" :disabled="review.decision==='rejected'">采用此版</button></div>
 </template>
 <template v-if="modal==='个人模型'">
  <div class="grey"><b>个人 API · 按供应商账单结算</b>
  <p>使用当前账号已绑定的默认模型。已完成的节点直接复用，新增请求会先显示预计用量。</p></div>
  <div class="bar stat" v-for="(m,k) in pricing?.choices" :key="k">
    <div>{{modelLabel[k]||'图生视频'}}<small>{{m.channel}} · {{m.displayName||m.model}}</small></div>
    <div v-if="m.byResolution"><div v-for="(price,size) in m.byResolution" :key="size">
      {{size}}
    </div></div>
  </div>
  <p v-if="!models&&!videoBound">暂无已绑定且允许使用的模型，可先使用本地制作。</p>
  <div class="bar"><a class="btn" href="/app/settings/models">配置 API 与模型</a></div>
 </template>
 <template v-if="modal==='保存冲突'">
 <p>另一个窗口已更新项目。可保留当前输入并新建副本，或放弃本地修改重新读取。</p>
 <div class="bar"><button @click="act(async()=>opened(await call('projects/'+p.id)))">加载最新版本</button><button class="primary" @click="act(()=>newOne(c,p.name+' 副本'))">另存副本</button></div>
 </template>
 <template v-if="modal==='商品档案'">
 <p>画布档案按当前账号独立保存。导入后使用独立快照。</p>
 <button class="w" :disabled="!c.confirmed" @click="catalogSave">保存当前商品为新档案</button>
 <p v-if="!c.confirmed">存档前请先核对商品资料。</p>
 <div class="bar stat" v-for="item in catalog">
 <img :src="src(item.sources[0])||'/api/v1/commerce/assets/demo0.jpg'" width="52">
 <div><b>{{item.name}}</b><small>{{item.sku}} · {{new Date(item.at).toLocaleString()}}</small></div>
 <button @click="chooseProduct(item)">带入此商品</button></div>
 </template>
 <template v-if="modal==='商品资料'">
  <fieldset :disabled="!draft">
  <label class="label">商品名称</label><input class="w" v-model="c.name" maxlength="50">
  <label class="label">款号</label><input class="w" v-model="c.sku" maxlength="30">
  <label class="label">已确认规格</label><textarea v-model="c.facts" maxlength="110"></textarea>
  <label class="label">活动价（选填，元）</label><input class="w" v-model="c.price" maxlength="15">
  <template v-if="c.sources.length||cloud"><div class="bar stat" v-for="n in c.counts[0]"><b>主图 {{n}}</b>
   <select v-if="cloud&&c.strategy==='individual'" :value="c.shots[n-1]||shots[n-1]" @change="c.shots[n-1]=$event.target.value"><option v-for="s in shots">{{s}}</option></select>
   <span v-else>{{roles[n-1]}}</span>
   <select v-if="c.sources.length" :value="c.mapping[n-1]??((n-1)%source.length)" @change="c.mapping[n-1]=Number($event.target.value)"><option v-for="(url,i) in source" :value="i">实拍图 {{i+1}}</option></select><small v-else>示例图</small></div></template>
  <p>原图按指定位置排版。若需要新的角度，请先提供对应实拍。</p>
  <button class="primary w" @click="act(async()=>{await save();modal=''})">保存资料</button>
  </fieldset>
 </template>
 <template v-if="modal==='切换方案'"><button class="w bar" v-for="[s,v] in presets" @click="setScheme(v)">{{s}}<ChevronRight/></button></template>
 <template v-if="modal==='实况图来源'">
 <p>选择要制作静音运镜样片的图片，序号代表制作顺序。</p>
 <div class="row group"><button v-for="n in c.counts[0]||source.length" :class="{primary:c.liveSlots.includes(n)}" @click="liveSelect(n)">{{c.counts[0]?'主图':'实拍'}} {{n}} {{c.liveSlots.includes(n)?'· '+(c.liveSlots.indexOf(n)+1):''}}</button></div>
 <button class="primary w" @click="modal=''">确定 {{c.counts[4]}} 张</button></template>
 <template v-if="modal==='确认制作计划'">
  <b class="ink"><PlanPrice :plan="q"/></b>
  <p>{{p.name}}　/　{{scopeLabels[q.scope]}}　/　{{q.list.filter(k=>!['inspect','analyze'].includes(kind(k))).length||q.list.length}} 项</p>
  <template v-if="q.video">
   <h2>新增 {{q.video.count}} 个 AI 视频任务 · {{q.video.seconds}} 秒源片</h2>
   <div v-for="s in q.video.steps" class="bar stat"><span>镜头 {{s.i+1}} · {{s.label||displayModel(s.model)}} · {{s.resolution}}<small>源片 {{s.seconds}} 秒</small></span>
   <b>{{s.status==='new'?'新增付费':s.status==='complete'?'复用源片':s.status==='shared'?'同片复用':'查询原任务'}}</b></div>
   <div class="grey">{{q.video.count?'提交后将调用个人视频模型，费用以对应供应商的账单为准。':'本次不新增视频生成请求。'}}</div>
  </template>
  <div class="grey" v-if="!q.video&&q.scope==='design'">在本机重新编排详情屏，生成可回退的新版本。不会调用模型。</div>
  <div v-else-if="!q.video&&['relink','sync'].includes(q.scope)" class="grey">仅在本机更新 {{q.list.map(titleOf).join('、')}}。保留历史版本，已有交付不变，不调用模型。</div>
  <template v-else-if="q.cloud&&(!q.video||q.cloud.steps.length)">
   <p v-if="q.scope==='analyze'">将提交 {{c.sources.length||1}} 张参考图。请确认有权使用这些图片，结果需人工采纳。</p>
   <p v-if="q.scope==='inspect'">仅提交对应原图和当前候选 V{{q.edit+1}}。不会重画。</p>
   <p v-if="c.strategy==='individual'&&q.cloud.steps.some(x=>x.purpose==='image_edit')">{{c.quality==='hd'?'高清 '+sizes[c.ratio]:'标准尺寸'}} · 每个图位独立请求</p>
   <div class="bar plan"><h2>新增 {{q.cloud.count}} 次云端调用</h2><span class="badge">复用 {{q.cloud.steps.length-q.cloud.count}} 次</span></div>
   <div class="bar stat" v-for="step in q.cloud.steps" :key="step.key"><div>{{step.action==='sheet'?'组合主图':step.action==='copy'?'套装文案':titleOf(step.action)}}<small v-if="kind(step.action)==='image'">{{c.shots[index(step.action)-1]||shots[index(step.action)-1]}} · {{c.sources.length?'实拍图 '+(1+(c.mapping[index(step.action)-1]??((index(step.action)-1)%c.sources.length))):'示例图'}}</small><small>{{displayModel(step.model)}}</small></div><strong>{{step.reuse?'已缓存':'调用 1 次'}}</strong></div>
   <p>{{q.list.map(titleOf).join('、')}}</p>
   <div class="grey">{{q.cloud.count?'将向所列模型提交本次所需的商品资料或参考图。按供应商实际账单结算，结果不明时暂停，避免重复扣费。':'仅使用已有素材或已缓存的结果。'}}</div>
  </template>
  <template v-else>
  <p>{{q.list.map(titleOf).join('、')}}</p></template>
  <div class="bar"><button @click="modal=q.video?'编辑成品':''">返回调整</button><button class="primary" :disabled="busy" @click="act(()=>start(q,scopeKey))">{{q.video&&q.cloud?.count?'确认付费提交 '+(q.video.count+q.cloud.count)+' 次':q.video?(q.video.count?'确认付费生成 '+q.video.count+' 个镜头':'确认取回并合成'):q.cloud?.count?'确认付费提交 '+q.cloud.count+' 次':'确认'+scopeLabels[q.scope]}}</button></div>
 </template>
 <template v-if="modal==='成品预览'"><div style="position:relative"><DeliveryBadge canvas :image="current.file"/><img class="large" :src="src(current.file)"></div><div class="bar">{{titleOf(selected)}}<a class="btn" :href="src(current.file)+'?download'">下载原文件</a></div></template>
 <template v-if="modal==='版本对比'">
  <div class="versions"><div v-for="(v,i) in p.slots[selected].versions"><p v-if="v.note">{{asText(v.note)}}</p><video controls v-else-if="v.durations" :src="src(v.file)"></video><img v-else :src="src(v.file)"><button v-if="group==='image'" @click="compare(selected,i)" class="w">{{status(v)}} · 对照</button><button class="w" @click="pickVersion(i)" :disabled="working||v.decision==='rejected'||i===p.slots[selected].current">{{i===p.slots[selected].current?'当前':'采用'}} V{{i+1}}</button></div></div>
 </template>
 <template v-if="modal==='编辑成品'">
 <DetailEditor v-if="group==='detail'" :key="selected" :project="p" :target="selected" :edit="edit" :call="call" :busy="busy" @save="editNow" @open="editSlot"/>
 <Timeline v-else-if="group==='movie'" :call="call" :brands="brands" :voiceReady="voiceReady" :models="models" @refresh="refresh" :bound="videoBound" :failed="failedEdit" @resume="edit={...movieEdit(p,selected),...JSON.parse(JSON.stringify(failedEdit))}" :key="selected" :project="p" :target="selected" :edit="edit" :busy="busy" @save="editNow"/>
 <div v-else class="editGrid">
  <div v-if="current.layout" class="layoutPreview" :class="{square:current.square??(selected==='poster-2'),dark:edit.dark}">
   <div><img :src="src(Object.values(current.refs)[0]||c.sources[Math.min(source.length,index(selected))-1])" :style="{transform:'translateY('+edit.offset/7.5+'cqw) scale('+edit.zoom+')'}"></div>
   <div :style="{textAlign:edit.align}"><small>{{edit.eyebrow}}</small><h3 :style="{fontSize:edit.size/7.5+'cqw'}">{{edit.title}}</h3><p>{{edit.body}}</p></div>
  </div>
  <video v-else-if="current.durations" :src="src(current.file)" controls></video>
  <div v-else class="grey"><h2>{{edit.title}}</h2><p>{{edit.body}}</p><p class="ink">{{edit.tags}}</p></div>
  <div>
   <template v-if="current.layout||current.note"><label class="label">标题</label><input class="w" v-model="edit.title"><label class="label">正文</label><textarea v-model="edit.body"></textarea></template>
   <template v-if="current.layout">
    <label class="label">眉题</label><input class="w" v-model="edit.eyebrow">
    <label class="label">字号 {{edit.size}} px</label><input class="w" type="range" min="24" max="48" v-model.number="edit.size">
    <label class="label">图片缩放</label><input class="w" type="range" min="0.7" max="2" step="0.05" v-model.number="edit.zoom">
    <label class="label">上下移动</label><input class="w" type="range" min="-100" max="100" v-model.number="edit.offset">
    <div class="row"><button @click="edit.align=edit.align==='left'?'center':'left'">切换对齐</button><button @click="edit.dark=!edit.dark">切换底色</button></div>
   </template>
   <template v-if="current.note"><label class="label">推荐话题</label><textarea v-model="edit.tags"></textarea></template>
   <template v-if="current.durations"><label v-for="(d,i) in edit.durations" class="label">镜头 {{i+1}} · {{d}} 秒<input type="range" class="w" min="1" :max="group==='movie'?5:3" v-model.number="edit.durations[i]"></label><p>总时长 {{edit.durations.reduce((a,b)=>a+b,0)}} 秒 · 调整后重新合成</p></template>
   <button class="primary w" @click="editNow" :disabled="busy">保存新版本</button>
  </div></div>
 </template>
 <template v-if="modal==='交付清单'">
  <div v-if="p.order.some(k=>stale(p,k))" class="grey">仍有成品未同步底图。本次按已保存版本交付，待更新的连线不生效。</div>
  <div v-if="p.order.some(k=>kind(k)==='image'&&active(p,k)?.inspection?.verdict!=='pass'&&active(p,k)?.decision!=='accepted')" class="grey">部分主图未检查或需要人工核对，建议先对照原图。</div>
  <p>已选 {{selectedMedia}} 个媒体项 {{p.order.includes('note-1')?'＋ 1 篇笔记':''}}。取消独立图片不会删除其他版面中已使用的图片。</p>
  <div class="orderList"><div class="bar stat" v-for="(k,i) in p.order">
   <span>{{i+1}}　{{titleOf(k)}} · V{{p.slots[k].current+1}}</span>
   <div class="row"><button :disabled="!i" @click="move(i,-1)">↑</button><button :disabled="i===p.order.length-1" @click="move(i,1)">↓</button><button @click="checkItem(k)">移除</button></div>
  </div></div>
  <p>领取链接 24 小时内有效，可在交付管理撤销。持有链接即可查看所选内容。</p>
  <button class="primary w" @click="snapshot('share')" :disabled="busy||!p.order.length">{{origin?'生成手机领取码':'创建本机领取预览'}}</button>
 </template>
 <template v-if="modal==='手机扫码查看'">
  <div class="center" v-if="origin"><img :src="qr"><p>请在同一局域网内扫码领取</p></div>
  <div class="grey" v-else>请先连接画布服务后生成手机领取链接。</div>
  <a class="btn primary w" target="_blank" :href="shareUrl">打开手机领取页</a>
 </template>
 <template v-if="modal==='制作记录'&&page===7"><p>自由画布的生成状态和请求编号请在画布右上角「生成记录」中查看。</p></template>
 <template v-if="modal==='制作记录'&&page!==7">
  <div class="grey" v-for="v in videoRecords.filter(v=>v.project===p.id)"><b>镜头 {{v.shot}} · {{displayModel(v.model)}} · {{v.seconds}} 秒</b>
  <p>{{({queued:'排队或生成中',failed:'失败',unknown:'提交待核对',submitting:'登记中',fetching:'取回中',complete:'已取回'})[v.status]}}</p></div><p v-if="p.verified">本机样例已校对，查看不会调用模型。原始制作使用 1 次组合出图和 1 次文案生成，视频由本机合成。</p>
 <template v-if="cloud||cloudRecords.some(r=>r.project===p.id)"><p>仅显示当前项目请求。请在模型供应商后台核对费用。</p>
 <div class="grey" style="overflow-wrap:anywhere" v-for="v in cloudRecords.filter(t=>t.project===p.id)"><b>{{v.action==='script'?'视频脚本与抽检':v.action==='sheet'?'组合出图':v.action==='copy'?'套装文案':titleOf(v.action)}} · {{displayModel(v.model)}} · {{v.status==='complete'?'收到结果':'待核对'}}</b><small>{{new Date(v.at).toLocaleString()}}</small></div></template><div class="bar stat" v-for="r in runs.filter(r=>r.project===p.id)"><span>{{scopeLabels[r.plan.scope]||'编辑'}} · 已完成 {{r.completed.length}} 项<small>{{new Date(r.at).toLocaleString()}}</small></span><span v-if="r.plan.video">预计新增视频 {{r.plan.video.count}} 次</span><span v-else-if="r.plan.cloud">计划新增 {{r.plan.cloud.count}} 次</span><span v-else>本地制作</span></div></template>
 </div></div>
</div>
<div class="toast" v-if="msg">{{msg}}</div>
</template>
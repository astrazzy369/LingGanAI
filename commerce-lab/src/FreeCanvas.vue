<script setup>
import DeliveryBadge from '../../src/client/components/DeliveryBadge.vue'
import RollingProgress from '../../src/client/components/RollingProgress.vue'
import PlanPrice from './PlanPrice.vue'
import {displayModel,storage,galleryRequest} from './studio.js'
import {ref,computed,watch,onMounted,onBeforeUnmount,nextTick,markRaw} from 'vue'
import CanvasDots from './CanvasDots.vue'
import FlowWire from './FlowWire.vue'
import {VueFlow,Position,Handle,useVueFlow,MarkerType} from '@vue-flow/core'
import '@vue-flow/core/dist/style.css'
import '@vue-flow/core/dist/theme-default.css'
import {Plus,ImagePlus,Shirt,Sparkles,Scan,ArrowRight,ArrowDownUp,Trash2,Copy,Download,History,Maximize2,X,Check,UserRound,Link2,FolderOpen,Minus,Images,Layers} from 'lucide-vue-next'
import CanvasHub from './CanvasHub.vue'
import {Workflow,Type,NotebookPen,BookOpen,Undo2,Redo2,ArrowLeft,Settings2,PanelsTopLeft,Save,GalleryHorizontalEnd,Ellipsis,MousePointer2} from 'lucide-vue-next'
import {branchIssues,maxPictures} from '../compatibility.mjs'
import {nodeRouteIssue,alternatives,routeLabel,matchTemplateRoutes} from '../model-routing.mjs'
import ModelPicker from './ModelPicker.vue'
import {videoFrames} from './video-frames.js'
import FlowNode from './FlowNode.vue'
import NodePanel from './NodePanel.vue'
import {panelProfile,panelSize} from '../node-panel.mjs'
import PaintArea from './PaintArea.vue'
import {Bot,Play,Group,Boxes,Zap} from 'lucide-vue-next'
import {pricing,estimate,checkQuote,markQuote,quoteKey} from './studio.js'
import {videoOptions} from '../video-options.mjs'
import {modelKey,videos} from '../video-profiles.mjs'
import {localPlan,expand,parsePlan,order,variant,videoBranches} from '../workflows.mjs'
import {written,modes,slots,evaluate,editableResults,isJob,asText,isImage,kinds} from '../fusion.mjs'
import {active,sizes} from '../core.mjs'
const props=defineProps(['call','models','projects','insertion'])
const emit=defineEmits(['settings','leave','inserted'])
const {fitView,setCenter,setViewport,zoomIn,zoomOut,viewport,dimensions,screenToFlowCoordinate,updateNodeInternals}=useVueFlow()
const nodes=ref([]),records=ref([]),boards=ref([]),board=ref({name:'我的自由画布',revision:0}),picked=ref([]),selected=ref(''),input=ref(),picker=ref(''),view=ref(''),large=ref(''),plan=ref(),message=ref(''),saving=ref(false),working=ref(false),dirty=ref(false),err=ref(''),loaded=ref(false)
const uid=()=>crypto.randomUUID()
const node=id=>nodes.value.find(n=>n.id===id)
const serial=()=>nodes.value.map(n=>({id:n.id,type:n.type,x:n.position.x,y:n.position.y,...n.data}))
const values=computed(()=>evaluate(serial(),records.value))
function inputLimit(){return maxPictures}
const mediaChecks=ref({}),requested=new Set()
// Check each attached MP4/MP3 only once, independently of zoom, typing and model changes.
watch(()=>pricing.value?.videoPrices?[...new Set(Object.values(values.value).flatMap(v=>v.spec?.refs||[]))]:[],files=>{
 for(const file of files){
  if(file==='pending.mp4'||requested.has(file))continue
  requested.add(file)
  props.call('reference?file='+encodeURIComponent(file)).then(result=>{mediaChecks.value[file]=result})
   .catch(e=>{mediaChecks.value[file]={error:e.message||'参考素材检查失败，请刷新画布'};requested.delete(file)})
 }
},{immediate:true})
const candidates=computed(()=>Object.fromEntries(nodes.value.filter(n=>n.type==='video').map(n=>
 [n.id,videoOptions(n.data,values.value[n.id],pricing.value,mediaChecks.value)])))
function canvasModel(id,route){
 const item=route&&Object.values(pricing.value?.alternatives||{}).flat().find(r=>r.route===route)
 return item?routeLabel(item):videos[modelKey(id)]?.label||displayModel(id)
}
const restrictions=computed(()=>branchIssues(serial(),gallery.value,n=>{
 if(!isJob(n.type))return ''
 const v=values.value[n.id]
 if(v?.hit?.status==='complete')return ''
 return nodeRouteIssue(pricing.value,n,v.spec)||videoError(node(n.id))||
  (n.inputs?.includes('')?'请补齐或移除空白图片端口':v?.issue&&!v.issue.startsWith('等待')?v.issue:'')
}))
const errors=computed(()=>nodes.value.filter(n=>restrictions.value[n.id]))
function nextIssue(){
 const a=errors.value
 if(a.length)locate(a[(a.findIndex(n=>n.id===selected.value)+1)%a.length].id)
}
function groupJobs(group){return jobs.value.filter(n=>group?n.data.group===group:n.data.group).map(n=>n.id)}
const targetIssue=ids=>ids.map(id=>restrictions.value[id]).find(Boolean)
const readyJobs=computed(()=>jobs.value.map(n=>n.id).filter(id=>!restrictions.value[id]))
function videoError(n){
 const v=values.value[n.id]
 if(n.type!=='video'||v?.hit?.status==='complete')return ''
 return candidates.value[n.id]?.find(r=>r.model===(n.data.route||candidates.value[n.id][0]?.model))?.reason||''
}
const flowError=computed(()=>targetIssue(jobs.value.map(n=>n.id)))
const edgeTypes={flow:markRaw(FlowWire)}
const wireArrow={type:MarkerType.ArrowClosed,color:'#69caff'}
const auxArrow={type:MarkerType.ArrowClosed,color:'#c39aff'}
const reducedMotion=window.matchMedia('(prefers-reduced-motion: reduce)')
const reduceWires=ref(reducedMotion.matches)
const syncMotion=()=>{reduceWires.value=reducedMotion.matches}
onMounted(()=>reducedMotion.addEventListener('change',syncMotion))
onBeforeUnmount(()=>reducedMotion.removeEventListener('change',syncMotion))
const flowEnabled=ref(true)
try{flowEnabled.value=storage.getItem('wire-flow')!=='off'}catch{/* Storage is optional. */}
function toggleFlow(){
 flowEnabled.value=!flowEnabled.value
 try{storage.setItem('wire-flow',flowEnabled.value?'on':'off')}catch{/* Keep the in-memory preference. */}
}
const flowing=computed(()=>flowEnabled.value&&!reduceWires.value)
const edges=computed(()=>nodes.value.flatMap(n=>[
 ...[...n.data.links||[],...n.data.refs||[]].map(id=>({
  id:n.id+'-'+id,source:id,target:n.id,targetHandle:'words',type:'flow',markerEnd:wireArrow
 })),
 ...(n.data.inputs||[]).flatMap((from,i)=>from?[{
  id:n.id+'-'+i,source:from,target:n.id,targetHandle:'p'+i,type:'flow',markerEnd:i?auxArrow:wireArrow
 }]:[])
]))
const images=computed(()=>[...new Set(props.projects.flatMap(p=>[...p.config.sources,...Object.keys(p.slots).map(k=>active(p,k)?.file)]).filter(f=>f?.endsWith('.jpg')))])
const pending=id=>records.value.some(r=>r.status==='pending'&&r.target===id)
const role=id=>{
 const labels=new Set(nodes.value.filter(n=>n.data.inputs?.includes(id)).map(n=>slots(n.data)[n.data.inputs.indexOf(id)]))
 return labels.size===1?[...labels][0]:labels.size?'共用素材':node(id)?.data.label
}
const quick=ref(null)
let startPin=''
function startWire(e){quick.value=null;startPin=e.handleType==='source'?e.nodeId:''}
function endWire(e){
 const from=startPin
 startPin=''
 const pt=e?.changedTouches?.[0]||e
 if(!from||!pt)return
 const el=document.elementFromPoint(pt.clientX,pt.clientY)
 if(!el||el.closest('.vue-flow__handle'))return
 const target=el.closest('.vue-flow__node')?.getAttribute('data-id')
 if(target&&target!==from&&(node(from)?.data.media||node(from)?.type==='video'))return linkMedia(from,target)
 if(target&&target!==from&&!asText(node(from)?.type)&&node(target)?.data.inputs)return appendImage(from,target)
 if(target&&target!==from&&asText(node(from)?.type)&&node(target)?.type!=='photo')return linkText(from,target)
 const to=el.closest('[data-photo]')?.dataset.photo
 if(to===from||(!to&&!el.closest('.vue-flow__pane')))return
 quick.value={ids:to?[from,to]:[from],x:Math.min(window.innerWidth-232,pt.clientX),y:Math.min(window.innerHeight-455,pt.clientY)}
}
let timer,fitTimer,poll,msgTimer,version=0,queue=Promise.resolve(),dead=false
function info(s){message.value=s;clearTimeout(msgTimer);msgTimer=setTimeout(()=>message.value='',3600)}
function changed(){
 remember()
 version++;dirty.value=true;clearTimeout(timer)
 timer=setTimeout(()=>flush().catch(()=>{}),420)
}
function flush(){
 clearTimeout(timer)
 queue=queue.catch(()=>{}).then(async()=>{
  if(!dirty.value)return
  const v=version
  saving.value=true
  try{
   const next=await props.call('boards',{...board.value,source:sourceFlow.value,nodes:serial(),viewport:viewport.value})
   storage.setItem('fusion.board',next.id);board.value.id=next.id;board.value.revision=next.revision
   boards.value=[{id:next.id,name:next.name},...boards.value.filter(b=>b.id!==next.id)]
   if(v===version){dirty.value=false;sync(next)}
   err.value=''
  }catch(e){err.value=e.message;throw e}
  finally{saving.value=false}
 })
 return queue
}
defineExpose({flush})
function sync(data){
 if(dead||data.id!==board.value.id)return
 progress.value=data.pipeline;records.value=editableResults(data)
 clearTimeout(poll)
 if(running.value||data.results.some(r=>r.status==='pending'))poll=setTimeout(()=>refresh(data.id),2000)
 else if(data.results.some(r=>r.resumable&&Date.now()-r.created<86400000))poll=setTimeout(()=>refresh(data.id),30000)
}
async function refresh(id){
 try{sync(await props.call('boards/'+id))}catch(e){if(!dead&&id===board.value.id){info(e.message);poll=setTimeout(()=>refresh(id),5000)}}
}
function fit(){quick.value=null;clearTimeout(fitTimer);fitTimer=setTimeout(()=>{if(!dead&&nodes.value.length)fitView({padding:.23,maxZoom:1.1,duration:160})},80)}
const gallery=ref(null)
function enter(b){
 gallery.value=b.gallery
 if(b.gallery&&!b.results?.length&&!b.pipeline&&matchTemplateRoutes(b.nodes,pricing.value))dirty.value=true
 clearTimeout(poll)
 sourceFlow.value=b.source||null;members.value=[];board.value={id:b.id,name:b.name,revision:b.revision}
 picked.value=[];selected.value='';records.value=[]
 nodes.value=b.nodes.map(({id,x,y,type,...data})=>({id,position:{x,y},type,data:type==='video'?{ratio:'3:4',seconds:5,refs:[],...data}:data,hidden:!!data.folded}))
 sync(b);resetHistory()
 nextTick(()=>{if(b.viewport)setViewport(b.viewport);else if(nodes.value.length)fit();else setViewport({x:0,y:0,zoom:1})})
}
let queuedUpload=null
async function task(fn){
 if(working.value)return info('当前操作尚未完成，请稍候')
 working.value=true
 try{await fn()}catch(e){info(e.message)}finally{working.value=false;const next=queuedUpload;queuedUpload=null;if(next&&!dead)next()}
}
async function open(id){
 quick.value=null
 await flush()
 if(id){enter(await props.call('boards/'+id));storage.setItem('fusion.board',id)}
 else{
  enter({nodes:[],results:[],name:'未命名画布 '+(boards.value.length+1),revision:0})
  changed();await flush()
 }
}
onMounted(()=>task(async()=>{
 boards.value=await props.call('boards')
 const params=new URLSearchParams(location.search)
 const target=params.get('galleryBoard')
 if(target&&boards.value.some(b=>b.id===target))await open(target)
 else if(boards.value.length)await open(boards.value.find(b=>b.id===storage.getItem('fusion.board'))?.id||boards.value[0].id)
 else await open()
 if(props.insertion){await insert(props.insertion);emit('inserted')}
 if(params.get('hub')==='skill'||params.get('hub')==='flow')showHub(params.get('hub'))
 if(target||params.has('hub'))history.replaceState(null,'',location.pathname+'#board')
 loaded.value=true
}))
function unload(e){if(dirty.value){e.preventDefault();e.returnValue=true}}
window.addEventListener('beforeunload',unload)
onBeforeUnmount(()=>{dead=true;clearTimeout(timer);clearTimeout(msgTimer);clearTimeout(poll);window.removeEventListener('beforeunload',unload)})
function add(type,data,x,y){
 if(nodes.value.length>=500){info('单张画布最多 500 个节点，请新建画布');return ''}
 const id=uid()
 nodes.value.push({id,type,data:{...(type==='photo'?{}:{links:[]}),...data},position:{x,y}})
 selected.value=id;changed()
 return id
}
function center(){
 const v=viewport.value,d=dimensions.value
 return {x:(d.width/2-v.x)/v.zoom-110,y:(d.height/2-v.y)/v.zoom-120}
}
// Account for resized nodes when placing new branches. Do not move existing nodes.
const extraWidth=n=>{
 const base=panelSize(null,panelProfile(n.type,n.data.media)).width
 return Math.max(0,(n.dimensions?.width||n.data.panelSize?.width||base)-base)
}
const photoStep=340
const panelHeight=(n,fallback)=>Math.max(fallback,(n.dimensions?.height||0)+32)
function photo(label='参考图',file='',pos=center()){
 const {x}=pos
 let y=pos.y
 while(nodes.value.some(n=>n.position.x<x+250&&n.position.x+(n.dimensions?.width||n.data.panelSize?.width||238)+12>x&&n.position.y<y+photoStep&&n.position.y+panelHeight(n,photoStep)>y))y+=photoStep
 return add('photo',{label,file},x,y)
}
function mix(mode,inputs,x,y){return add('mix',{mode,inputs,prompt:'',quality:'standard',ratio:'3:4'},x,y)}
function starter(mode,ids=picked.value){
 quick.value=null
 const need=mode==='free'?Math.max(1,ids.length):2
 if(nodes.value.length+need-ids.length+1>500)return info('此画布空间不足，请新建画布')
 if(ids.length>need)return info('此操作需要两张图，请减少选择或使用自由组合')
 const sources=ids.map(node)
 const x=sources.length?Math.max(...sources.map(n=>n.position.x+(n.type==='mix'?510:370)+extraWidth(n))):0
 let y=sources.length?sources[0].position.y:Math.max(0,...nodes.value.map(n=>n.position.y+panelHeight(n,n.type==='mix'?680:300)))
 if(sources.length){
  const occupied=nodes.value.filter(n=>n.position.x+extraWidth(n)>=x-350&&n.position.x<x+760)
  while(occupied.some(n=>n.position.y<y+595&&n.position.y+panelHeight(n,n.type==='mix'?660:280)>y))y+=640
 }
 const inputs=ids.slice()
 for(let i=ids.length;i<need;i++)inputs.push(photo(modes[mode].ports[i],'',{x,y:y+i*photoStep}))
 mix(mode,inputs,x+(ids.length<need?370:10),y)
 picked.value=[];fit()
}
function pick(id){
 if(picked.value.includes(id))picked.value=picked.value.filter(k=>k!==id)
 else if(picked.value.length<maxPictures)picked.value.push(id)
 else info('一次最多组合九张图')
}
function remove(id){
 quick.value=null
 nodes.value=nodes.value.filter(n=>n.id!==id)
 for(const n of nodes.value){
  if(n.data.inputs)n.data.inputs=n.data.inputs.map(k=>k===id?'':k)
  if(n.data.refs)n.data.refs=n.data.refs.filter(k=>k!==id)
  if(n.data.links)n.data.links=n.data.links.filter(k=>k!==id)
 }
 picked.value=picked.value.filter(k=>k!==id)
 changed()
}
function copy(id){
 const n=node(id)
 add(n.type,JSON.parse(JSON.stringify(n.data)),n.position.x+40,n.position.y+panelHeight(n,n.type==='mix'?615:282));fit()
}
function appendImage(source,target){
 const d=node(target).data
 if(source===target||d.inputs.includes(source))return
 const i=d.inputs.indexOf('')
 if(i>=0)return wire({source,target,targetHandle:'p'+i})
 if((d.mode!=='free'&&!['agent','vision','video'].includes(node(target).type))||d.inputs.length>=inputLimit(node(target).type))return info('请直接拖到要替换的图片端口')
 d.inputs.push(source)
 try{evaluate(serial());changed();nextTick(()=>updateNodeInternals([target]))}catch(e){d.inputs.pop();info(e.message)}
}
function wire({source,target,targetHandle}){
 startPin=''
 if(node(source)?.data.media||node(source)?.type==='video')return linkMedia(source,target)
 if(asText(node(source)?.type))return linkText(source,target)
 if(targetHandle==='words'&&node(target)?.data.inputs)return appendImage(source,target)
 const n=node(target),i=Number(targetHandle?.slice(1))
 if(!n?.data.inputs||!node(source)||!Number.isInteger(i))return
 const a=n.data.inputs,old=a[i]
 if(old===source)return
 if(a.includes(source))return info('这张图已连接，请使用交换按钮')
 a[i]=source
 try{evaluate(serial());changed()}catch(e){a[i]=old;info(e.message)}
}
function ports(id,count){
 const a=node(id).data.inputs
 if(count>a.length)a.push('');else a.splice(count)
 nextTick(()=>updateNodeInternals([id]));changed()
}
function typeChange(id){
 const d=node(id).data
 if(d.mode!=='free'){d.inputs=[d.inputs[0]||'',d.inputs[1]||'']}
 nextTick(()=>updateNodeInternals([id]));changed()
}

function choose(id){if(working.value)return info('请等待当前操作完成');picker.value=id;input.value.click()}
function useFile(id,file){
 const n=node(id)
 if(n){n.data.file=file;changed()}
 else{photo('参考图',file);fit()}
 view.value=''
}
function show(file,example=false){
 large.value=(example?'/api/v1/gallery?file=':'/api/v1/commerce/file/')+file
 view.value='large'
}
function resizePanel(id,size){
 const n=node(id)
 if(!n||working.value||running.value)return
 if(size)n.data.panelSize=size
 else delete n.data.panelSize
 changed()
 nextTick(()=>updateNodeInternals([id]))
}
function upload(files,target='',pos){
 const arr=Array.from(files)
 if(!arr.length)return
 if(working.value){
  if(queuedUpload||!loaded.value)return info('正在加载或上传，请稍候再添加')
  const current=board.value
  queuedUpload=()=>current===board.value?upload(arr,target,pos):info('画布已切换，请重新选择图片')
  return
 }
 task(async()=>{
  if(arr.length>20||nodes.value.length+arr.length-(target?1:0)>500)throw Error('每次最多上传 20 张，画布最多 500 个节点')
  const base=pos||center(),ids=[]
  const empty=nodes.value.filter(n=>n.type==='photo'&&!n.data.file)
  const fill=arr.length===2&&empty.length===2&&nodes.value.length===3&&nodes.value.find(n=>n.type==='mix')?.data.inputs.every(id=>empty.some(n=>n.id===id))
  const ports=fill?nodes.value.find(n=>n.type==='mix').data.inputs.slice():[]
  if(target&&ports[1]===target)ports.reverse()
  for(const [i,file] of arr.entries()){
   if(file.size>8388608)throw Error('每张图请控制在 8 MB 内')
   const data=await new Promise((resolve,reject)=>{
    const reader=new FileReader()
    reader.onload=()=>resolve(reader.result)
    reader.onerror=()=>reject(Error('无法读取图片'))
    reader.readAsDataURL(file)
   })
   const r=await props.call('upload',{data})
   if(ports[i])useFile(ports[i],r.file)
   else if(!i&&target)useFile(target,r.file)
   else ids.push(photo(file.name.slice(0,60),r.file,{x:base.x+Math.floor(i/3)*272,y:base.y+(i%3)*photoStep}))
  }
  if(ids.length){picked.value=ids.slice(0,maxPictures);fit()}
  if(ports.length)info('两张图已按顺序填入，可点交换按钮调整用途')
  await flush()
 })
}
function drop(e){
 const target=e.target.closest('[data-photo]')?.dataset.photo
 upload(e.dataTransfer.files,target,screenToFlowCoordinate({x:e.clientX,y:e.clientY}))
}
function generate(id){task(async()=>{
 if(restrictions.value[id])return info(restrictions.value[id])
 await flush()
 const b={id:board.value.id,revision:board.value.revision,target:id}
 let q
 try{q=await props.call('compose',b)}catch(e){
  if(!props.models&&e.message.includes('绑定'))emit('settings')
  throw e
 }
 if(q.cached){sync(q.board);return info('已找到相同任务，未重复提交')}
 plan.value=markQuote({...b,...q,version},q[quoteKey])
 view.value='confirm'
})}
function confirmRun(){task(async()=>{
 const q=plan.value
 checkQuote(q)
 if(q.version!==version)throw Error('内容已变化，请重新核对')
 view.value=''
 try{
  const data=await props.call('compose',{id:q.id,target:q.target,revision:q.revision,confirm:q.token,allowCloud:1})
  sync(data.board)
 }catch(e){await refresh(q.id);throw e}
})}
function reuse(r){photo('历史成品',r.file);view.value='';fit()}
function previewInput(id,i){
 const n=node(id),src=node(n.data.inputs[i])
 if(!src){n.data.inputs[i]=photo(slots(n.data)[i],'',{x:n.position.x-355,y:n.position.y+i*photoStep});changed();fit()}
 const k=node(n.data.inputs[i])
 if(k.type==='photo')choose(k.id)
 else if(values.value[k.id]?.file)show(values.value[k.id].file)
 else info('请先完成上游节点')
}
const nav=ref(false),find=ref('')
const hub=ref(''),draft=ref(null),spot=ref(null),undo=ref([]),redo=ref([])
let last='',keyTime=0,clip=null
function resetHistory(){undo.value=[];redo.value=[];last=JSON.stringify(serial());keyTime=0}
function remember(){
 const now=JSON.stringify(serial())
 if(last===now)return
 if(last&&(!document.activeElement?.matches('textarea,input')||Date.now()-keyTime>650)){
  undo.value.push(last)
  if(undo.value.length>60)undo.value.shift()
 }
 keyTime=Date.now();last=now;redo.value=[]
}
function travel(reverse){
 const a=reverse?redo.value:undo.value,b=reverse?undo.value:redo.value
 if(!a.length)return
 b.push(last);last=a.pop();nodes.value=JSON.parse(last).map(({type,id,x,y,...data})=>({type,id,data,position:{x,y},hidden:!!data.folded}))
 picked.value=[];quick.value=null;selected.value='';changed()
}
function linkMedia(from,to){
 const n=node(to)
 if(n?.type!=='video')return info('音视频素材只能连接视频节点')
 const list=n.data.refs??=[]
 if(list.length>=2||list.includes(from))return info('请先断开已有素材')
 list.push(from)
 try{evaluate(serial());changed()}catch(e){list.pop();info(e.message)}
}
function analyzeVideo(id){
 task(async()=>{
  const original=node(id),current=board.value
  const file=original.data.media||values.value[id]?.file
  const url=file?'/api/v1/commerce/file/'+file:'/api/v1/gallery?file='+gallery.value.examples[id]
  const count=Math.min(6,inputLimit('vision'))
  if(nodes.value.length+count+1>500)throw Error('请为关键帧和分析节点留出空间')
  info('正在提取关键帧，仅创建节点，运行分析需另行确认')
  const {frames,seconds}=await videoFrames(url,count)
  const files=[]
  for(const {data} of frames)files.push((await props.call('upload',{data})).file)
  if(dead||current!==board.value||!node(id))return
  const x=Math.max(...nodes.value.map(n=>n.position.x+(n.dimensions?.width||n.data.panelSize?.width||450)))+100,y=original.position.y
  const inputs=frames.map(({at},i)=>photo('关键帧 · '+at+' 秒',files[i],{x,y:y+i*photoStep}))
  const prompt='按时间顺序分析 '+seconds.toFixed(2)+' 秒视频的关键帧（'+frames.map(f=>f.at).join('、')+' 秒）。请把关键帧中能观察到的动作过程写成镜头指令，交代起止位置、方向和速度，不推测音频与画外信息。'
  add('vision',{label:'视频动作分析',inputs,prompt},x+370,y)
  fit();info('已创建独立分析节点，尚未提交。确认运行后可将分析结果连接到下游。')
 })
}
function attach(id,file){
 if(!file)return
 task(async()=>{
  if(file.size>8*1024**2)throw Error('本地上传支持 8 MiB 内的 MP4 或 MP3')
  const data=await new Promise((resolve,reject)=>{
   const r=new FileReader()
   r.onload=()=>resolve(r.result)
   r.onerror=()=>reject(Error('读取失败'))
   r.readAsDataURL(file)
  })
  const result=await props.call('upload',{data,reference:true})
  const {x,y}=node(id).position
  const source=add('text',{label:file.name.slice(0,60),text:'',media:result.file,links:[]},x-410,y+400*(node(id).data.refs?.length||0))
  linkMedia(source,id)
 })
}
function linkText(from,to){
 const n=node(to)
 if(!n?.data.links||!asText(node(from)?.type))return info('请从文字、提示词或 Skill 拖到紫色输入口')
 if(n.data.links.includes(from))return
 n.data.links.push(from)
 try{evaluate(serial());changed()}catch(e){n.data.links.pop();info(e.message)}
}
async function useGalleryTemplate(body,append){
 if(working.value||!loaded.value)throw Error('画布正在处理其他操作，请稍后再试')
 if(append&&running.value)throw Error('请等待当前工作流结束，或新建画布使用')
 working.value=true
 try{
  await flush()
  if(dead||dirty.value||!board.value.id)throw Error('请先完成当前画布的保存')
  const before=JSON.stringify(serial()),historyStack=undo.value.slice(-59)
  const result=await galleryRequest('/gallery',append?{...body,target:board.value.id,boardRevision:board.value.revision}:body)
  if(dead)return
  hub.value='';spot.value=null
  try{
   const next=await props.call('boards/'+result.id)
   if(dead)return
   boards.value=[{id:next.id,name:next.name},...boards.value.filter(b=>b.id!==next.id)]
   storage.setItem('fusion.board',next.id)
   enter(next)
   if(append&&result.revision===next.revision){
    undo.value=[...historyStack,before]
    selected.value=result.added[0]
    await nextTick();fit()
   }
   info(append?'模板已添加，原有节点已保留。可撤销本次添加。':'已新建独立画布，原画布已保存')
  }catch{
   // The write is complete. Recover by reading that exact board, never copy twice.
   location.assign('/app/commerce/editor?galleryBoard='+encodeURIComponent(result.id))
  }
 }finally{working.value=false}
}
function showHub(type,form=null){draft.value=form;hub.value=type;quick.value=null}
function saveFlow(){
 task(async()=>{
  await flush()
  showHub('flow',{kind:'flow',source:sourceFlow.value,title:board.value.name.slice(0,48),category:'自定义',board:board.value.id,revision:board.value.revision,files:[...new Set(nodes.value.map(n=>values.value[n.id]?.file).filter(f=>f&&/\.(jpg|png)$/.test(f)))],cover:''})
 })
}
function saveSkill(n){
 showHub('skill',{kind:'skill',title:n.data.label.slice(0,48),category:'自定义',text:values.value[n.id].text})
}
function posNear(id){
 const n=node(id)
 if(n)return {x:n.position.x+(n.type==='mix'?500:415)+extraWidth(n),y:n.position.y}
 const c=spot.value||center()
 spot.value=null
 return c
}
function place(pos){
 let {x,y}=pos
 while(nodes.value.some(n=>n.position.x<x+395&&x<n.position.x+395+extraWidth(n)&&y<n.position.y+panelHeight(n,n.type==='mix'?680:315)&&y+275>n.position.y))y+=320
 return {x,y}
}
function tool(type,from=''){
 const {x,y}=place(posNear(from))
 quick.value=null;spot.value=null
 const word=asText(node(from)?.type)
 let id
 if(type==='photo')id=photo('参考图','',{x,y})
 else if(type==='mix')id=mix('free',from&&!word?[from]:[],x,y)
 else id=add(type,{label:type==='text'?'文字':'提示词',text:'',links:[]},x,y)
 if(id&&word&&type!=='photo')linkText(from,id)
 const v=viewport.value,d=dimensions.value
 if(x*v.zoom+v.x<70||(x+380)*v.zoom+v.x>d.width-20||y*v.zoom+v.y<66||(y+270)*v.zoom+v.y>d.height-40)fit()
}
async function insert(item){
 const {nodes:src,fresh,title,kind}=item
 if(!item.local)matchTemplateRoutes(src,pricing.value)
 if(!fresh&&nodes.value.length+src.length>500){info('请复制到新画布');return}
 if(fresh){await open();board.value.name=title}
 const map=new Map(src.map(n=>[n.id,item.reuse?.get(n.id)||uid()]))
 const start=kind==='skill'?place(spot.value||center()):{x:Math.max(0,...nodes.value.map(n=>n.position.x+550+extraWidth(n))),y:0}
 const sx=Math.min(...src.map(n=>n.x)),sy=Math.min(...src.map(n=>n.y))
 const batch=src.filter(n=>!item.reuse?.has(n.id)).map(({id,x,y,type,...data})=>{
  for(const k of ['inputs','links','refs'])if(data[k])data[k]=data[k].map(k=>map.get(k)||'')
  if(!item.local&&type==='photo')data.file=''
  if(!item.local){data.folded=false;if(data.group)data.group=data.group.slice(0,40)+' · '+map.get(src[0].id).slice(0,4)}
  return {id:map.get(id),position:{x:start.x+x-sx,y:start.y+y-sy},type,data}
 })
 if(item.source)sourceFlow.value=item.source
 nodes.value.push(...batch);selected.value=batch[0].id
 spot.value=null;hub.value='';changed();await flush();fit()
 info(kind==='skill'?'已添加 Skill，拖动右侧圆点连接到提示词或生成器':'工作流已展开，替换素材后可逐项生成')
}
function context(e){
 e.preventDefault()
 const pt=screenToFlowCoordinate({x:e.clientX,y:e.clientY})
 spot.value={x:pt.x,y:pt.y}
 quick.value={ids:[],x:Math.max(4,Math.min(window.innerWidth-240,e.clientX)),y:Math.max(4,Math.min(window.innerHeight-500,e.clientY))}
}
function keys(e){
 if(e.target.closest?.('input,select,textarea,[contenteditable]')||view.value||hub.value||document.querySelector('.overlay'))return
 const mod=e.ctrlKey||e.metaKey,k=e.key.toLowerCase()
 if(k==='escape'){quick.value=null;picked.value=[];selected.value='';return}
 if(mod&&k==='z'){e.preventDefault();travel(e.shiftKey)}
 else if(mod&&k==='s'){e.preventDefault();task(flush)}
 else if(mod&&k==='c'&&node(selected.value)){clip=JSON.parse(JSON.stringify(serial().find(n=>n.id===selected.value)));e.preventDefault()}
 else if(mod&&k==='v'&&clip){
  const {id,type,x,y,...data}=structuredClone(clip)
  for(const key of ['inputs','links','refs'])if(data[key])data[key]=data[key].map(k=>node(k)?k:'').filter(k=>key==='inputs'||k)
  const pos=place(center());add(type,data,pos.x,pos.y);fit();e.preventDefault()
 }else if(!mod&&!e.altKey){
  if(k==='delete'&&node(selected.value))remove(selected.value)
  if(k==='t')tool('text')
  if(k==='p')tool('prompt')
  if(k==='g')tool('mix')
 }
}
const overview=computed(()=>{
 const all=serial(),seen=new Set(),ordered=[]
 const walk=n=>{
  if(!n||seen.has(n.id))return
  seen.add(n.id)
  for(const key of [...(n.inputs||[]),...(n.links||[]),...(n.refs||[])])walk(all.find(x=>x.id===key))
  const title=n.type==='mix'?n.inputs.length?modes[n.mode].label:'文字生成图片':n.type==='photo'?role(n.id):n.label
  const v=values.value[n.id]
  const state=isJob(n.type)?v.file||v.text?'已生成':pending(n.id)?'生成中':v.hit?.status==='unknown'?'待核账':v.issue||'可生成':v.issue||n.text?.slice(0,24)||'已接入'
  ordered.push({id:n.id,title,state,body:title+(n.text||n.prompt||'')})
 }
 all.forEach(walk)
 return ordered.filter(n=>n.body.toLowerCase().includes(find.value.trim().toLowerCase()))
})
function locate(id){
 const n=node(id)
 if(n.data.folded)fold(n.data.group,false)
 selected.value=id;nav.value=false
 const w=n.dimensions?.width||310,h=n.dimensions?.height||(n.type==='mix'?490:280)
 setCenter(n.position.x+w/2,n.position.y+h/2,{zoom:Math.min(1,dimensions.value.width/(w+100),dimensions.value.height/(h+140)),duration:200})
}
function moved(){if(loaded.value&&board.value.id&&!running.value)changed()}
onMounted(()=>window.addEventListener('keydown',keys))
onBeforeUnmount(()=>window.removeEventListener('keydown',keys))


const progress=ref(null),running=computed(()=>['running','stopping'].includes(progress.value?.status))
const paint=ref(''),brief=ref(''),groupName=ref(''),members=ref([]),variantTarget=ref(''),variantSource=ref(''),sourceFlow=ref(null)
const jobs=computed(()=>nodes.value.filter(n=>isJob(n.type)&&n.type!=='agent'))
const refImages=()=>picked.value.map(k=>({file:values.value[k]?.file,label:node(k)?.data.label||'参考图'})).filter(r=>r.file)
const label=id=>node(id)?.data.label||kinds[node(id)?.type]||'图片'
const groups=computed(()=>[...new Set(nodes.value.map(n=>n.data.group).filter(Boolean))])
function fold(group,folded){
 for(const n of nodes.value)if(n.data.group===group){n.data.folded=folded;n.hidden=folded}
 changed();fit()
}
function assignGroup(name){
 if(!members.value.length)return info('请先选择节点')
 for(const n of nodes.value)if(members.value.includes(n.id)){n.data.group=name;n.data.folded=false;n.hidden=false}
 members.value=[];groupName.value='';changed()
}
function activate(type,ids=[],prompt=''){
 const images=ids.filter(k=>isImage(node(k)?.type))
 const refs=ids.filter(k=>node(k)?.data.media||node(k)?.type==='video')
 if(type==='video'&&(images.length>9||refs.length>2))return info('最多选择 9 张图片、1 段视频和 1 段音频')
 const inputs=images.slice(0,type==='video'?9:['vision','agent'].includes(type)?maxPictures:1)
 const links=ids.filter(k=>asText(node(k)?.type)&&!node(k)?.data.media)
 const defaults={ai:'根据已连接的材料拟标题，写正文并附话题。',vision:'记录外形、色彩、表面质感和识别特征。',video:'缓慢靠近，维持商品原色和外形。',paint:'',agent:''}
 const pos=place(posNear(ids[0]))
 if(['vision','video','paint'].includes(type)&&!inputs.length)inputs.push('')
 const data={label:kinds[type],prompt:prompt||defaults[type],inputs:type==='ai'?[]:inputs,links}
 if(type==='video'){
  const route=alternatives(pricing.value,'video')[0],opts=route?.options
  const h3=opts?.promptStyle==='h3'
  Object.assign(data,{model:h3?'wenxi':'offline',referenceMode:h3,route:route?.route,
   resolution:(opts?.qualities?.[0]||480)+'p',seconds:opts?.seconds?.[0]||5,ratio:opts?.ratios?.[0]||'3:4',refs})
  if(opts?.textToVideo&&inputs.length===1&&!inputs[0])inputs.pop()
 }
 if(type==='paint')Object.assign(data,{strokes:[],ratio:'3:4'})
 const id=add(type,data,pos.x,pos.y)
 quick.value=null;view.value='';picked.value=[];fit()
 return id
}
function expandPlan(id){
 let plan
 try{plan=parsePlan(values.value[id].text)}catch{return info('模型返回的分镜格式不完整，请使用本地方案或编辑需求')}
 const n=node(id).data
 const refs=n.inputs.map(key=>({file:values.value[key].file,label:label(key)}))
 task(()=>install(expand(plan,n.prompt,refs),'智能方案',n.inputs))
}
async function install(src,title,refs=[]){
 const reuse=new Map(refs.map((id,i)=>['ref'+i,id]))
 view.value=''
 const group=title+' · '+uid().slice(0,6)
 await insert({kind:'flow',nodes:src.map(n=>({...n,group})),local:true,reuse})
 picked.value=[]
}
function planNow(cloud){
 const text=brief.value.trim()
 if(!text)return
 if(cloud){activate('agent',picked.value,text);info('已放置 Agent，运行后可展开模型方案');return}
 task(()=>install(expand(localPlan(text),text,refImages()),'本地方案',picked.value.filter(id=>values.value[id]?.file)))
}
function variantTargets(){
 const target=variantTarget.value
 return target.startsWith('group:')?jobs.value.filter(n=>n.data.group===target.slice(6)).map(n=>n.id):[target]
}
const sourceChoices=computed(()=>{
 try{return order(serial(),variantTargets()).filter(n=>n.type==='photo')}catch{return []}
})
function replicate(){
 task(async()=>{
  const sets=variant(serial(),variantTargets(),{source:variantSource.value,items:refImages()})
  if(!sets.length||sets.flat().length+nodes.value.length>500)throw Error('请检查所选图片与画布容量')
  for(const [i,chain] of sets.entries())await install(chain.map(n=>({...n,folded:false})),'款式 '+(i+1))
  info('各款分支已展开，点运行工作流核对后再提交')
 })
}

const totals=computed(()=>{
 const c={text:0,image:0,video:0}
 for(const s of plan.value?.summary||[])if(s.kind==='video')c.video+=s.seconds;else c[['mix','paint'].includes(s.kind)?'image':'text']++
 return c
})
const split=computed(()=>plan.value?.summary&&videoBranches(serial(),plan.value.summary))
function quote(targets,full=null){
 const why=targets?targetIssue(targets):flowError.value
 if(why)return info(why)
 task(async()=>{
  await flush()
  const b={id:board.value.id,revision:board.value.revision,targets}
  let q
  try{q=await props.call('pipeline',b)}catch(e){
   if(e.message.includes('绑定')){view.value='';emit('settings')}
   throw e
  }
  if(!q.count)return info('已全部完成，本次无需提交')
  plan.value=markQuote({...b,...q,version,full},q[quoteKey])
  view.value='pipeline'
 })
}
function submitFlow(){
 task(async()=>{
  const q=plan.value
 checkQuote(q)
  if(version!==q.version)throw Error('画布已变化，请重新核对')
  view.value=''
  try{sync((await props.call('pipeline',{id:q.id,revision:q.revision,targets:q.targets,confirm:q.token,allowCloud:q.count})).board)}
  catch(e){await refresh(q.id);throw e}
 })
}
function stopFlow(){task(async()=>sync((await props.call('pipeline',{id:board.value.id,stop:true})).board))}
function resume(target){task(async()=>{
 await flush()
 sync((await props.call('compose',{id:board.value.id,target,revision:board.value.revision,resume:true})).board)
})}
function copyResult(id){navigator.clipboard.writeText(values.value[id].text).then(()=>info('已复制文字'),()=>info('请选中文字复制'))}
const modalTitles={pipeline:'核对工作流',materials:'选用项目图片',history:'本画布生成记录',agent:'画布 Agent',paint:'局部重绘',batch:'多款批量制作',group:'分组管理',more:'添加 AI 节点'}
</script>
<template>
<section class="freestyle">
 <div class="tools">
  <div class="float topl">
   <a class="btn" href="/app/home" title="返回主工作台"><ArrowLeft/> 工作台</a><button @click="emit('leave')" title="商品套装制作">商品套装</button>
   <select aria-label="切换画布" :value="board.id" :disabled="working" @change="task(()=>open($event.target.value))"><option v-for="b in boards" :value="b.id">{{b.name}}</option></select>
   <button title="新建空白画布" @click="task(()=>open())" :disabled="working"><Plus/></button>
   <button title="撤销 Ctrl+Z" :disabled="!undo.length" @click="travel(false)"><Undo2/></button>
   <button title="重做 Ctrl+Shift+Z" :disabled="!redo.length" @click="travel(true)"><Redo2/></button>
  </div>
  <div class="float topr">
   <button class="agentAction" @click="view='agent'"><Bot/>画布 Agent</button>
   <button @click="showHub('skill')"><BookOpen/>技能市场</button>
   <button @click="showHub('flow')"><GalleryHorizontalEnd/>探索画廊</button>
   <button @click="view='history'" title="生成记录"><History/></button>
   <button v-if="errors.length" class="link" style="color:#ffb469" :title="restrictions[errors[0].id]" @click="nextIssue">{{errors.length}} 个节点需处理 · 定位</button>
   <button v-if="gallery?.sources?.length>1" @click="view='sources'">原流程与便签 · {{gallery.sources.length}}</button>
   <a v-else-if="gallery" :title="gallery.issues.join('\n')" class="btn" :href="'/app/commerce/gallery?board='+board.id" target="_blank" rel="noopener">原流程与便签</a>
   <slot/>
   <button @click="emit('settings')" title="个人模型"><Settings2/></button>
   <button class="saveFlow" :disabled="!nodes.length||working" @click="saveFlow"><Save/>保存工作流</button>
   <button class="flowAction" :disabled="!readyJobs.length||working||running" @click="quote(errors.length?readyJobs:undefined)"><Play/>{{errors.length?'运行可用步骤':'运行工作流'}}</button>
  </div>
 </div>
 <div class="stageFree" :class="{overviewZoom:viewport.zoom<.5,staticWires:!flowing}" @dragover.prevent @drop.prevent="drop">
  <CanvasDots :viewport="viewport"/>
  <input ref="input" hidden type="file" :multiple="!picker" accept="image/png,image/jpeg,image/webp" @change="upload($event.target.files,picker);$event.target.value=''">
  <div class="float nameFree">
   <input v-model="board.name" maxlength="60" aria-label="画布名称" @input="changed">
   <small>{{saving?'正在保存':dirty?'待保存':'已保存'}}</small>
  </div>
  <div v-if="err" class="float errorFree">{{err}} <button @click="board.id=undefined;changed()">另存副本</button></div>
  <div v-if="!nodes.length&&loaded" class="blankFree">
   <span class="eyebrow"><Sparkles/>灵感AI · 无限画布</span>
   <h2>从哪里开始创作？</h2>
   <p>双击空白处添加节点，或者直接把图片拖进来</p>
   <div class="starters">
    <button @click="tool('text')"><Type/>写文字<small>T</small></button>
    <button @click="tool('prompt')"><NotebookPen/>提示词<small>P</small></button>
    <button :disabled="working" @click="choose('')"><ImagePlus/>传图片<small>拖放</small></button>
    <button @click="showHub('skill')"><BookOpen/>用 Skill<small>技能市场</small></button>
    <button @click="showHub('flow')"><Workflow/>套用流程<small>探索画廊</small></button>
   </div>
   <div class="examples"><button @click="view='agent'"><Bot/>一句话搭画布</button><button v-for="(m,k) in modes" @click="starter(k)">{{m.label}}</button></div>
  </div>
  <VueFlow v-model:nodes="nodes" :edges="edges" :edge-types="edgeTypes" :delete-key-code="null" :min-zoom=".04" :max-zoom="3" :zoom-on-double-click="false" @pane-context-menu="context" @move-end="moved" @selection-drag-stop="changed" :nodes-connectable="!working"
    @dblclick="e=>{if(e.target.classList.contains('vue-flow__pane'))context(e)}" @connect-start="startWire" @connect-end="endWire" @connect="wire" @node-drag-stop="changed" @node-click="selected=$event.node.id" @pane-click="selected='';quick=null;spot=null">
   <template v-for="type in ['text','prompt','skill']" #[`node-${type}`]="{id,data}">
    <NodePanel :reason="restrictions[id]" :hint="gallery?.hints?.[id]" class="wordCard" :type="type" :media="data.media" :name="data.media?'媒体':type==='skill'?'Skill':type==='prompt'?'提示词':'文字'"
      :size="data.panelSize" :zoom="viewport.zoom" :locked="working||running" @resize="resizePanel(id,$event)" :class="[type,{active:selected===id}]">
     <small class="groupTag" v-if="data.group">{{data.group}}</small>
     <div class="bar"><component :is="type==='skill'?BookOpen:type==='prompt'?NotebookPen:Type"/>
      <input class="nodrag" aria-label="节点名称" v-model="data.label" maxlength="60" @input="changed">
      <button title="复制" class="link nodrag" @click="copy(id)"><Copy/></button>
      <button class="link nodrag" title="移除" @click="remove(id)"><Trash2/></button>
     </div>
     <div class="wordPins" v-if="!data.media">
      <Handle type="target" id="words" :position="Position.Left"/>
      <small v-if="!data.links.length">可接入文字、提示词或 Skill</small>
      <button class="nodrag" v-for="(k,i) in data.links" @click="data.links.splice(i,1);changed()" title="断开">{{node(k)?.data.label}} ×</button>
     </div>
     <video v-if="data.media?.endsWith('.mp4')" class="nodrag" controls preload="none" playsinline :src="'/api/v1/commerce/file/'+data.media"/>
     <audio v-else-if="data.media" class="nodrag" controls preload="none" style="width:100%" :src="'/api/v1/commerce/file/'+data.media"/>
     <video v-else-if="gallery?.examples[id]?.endsWith('.mp4')" class="nodrag" controls preload="none" playsinline :src="'/api/v1/gallery?file='+gallery.examples[id]"/>
     <audio v-else-if="gallery?.examples[id]?.endsWith('.mp3')" class="nodrag" controls preload="none" style="width:100%" :src="'/api/v1/gallery?file='+gallery.examples[id]"/>
     <button v-if="(data.media||gallery?.examples[id])?.endsWith('.mp4')" class="nodrag" :disabled="working||running" @click="analyzeVideo(id)">提取关键帧 · 创建分析节点</button>
     <textarea v-if="!data.media"  class="nodrag nowheel" :class="{panelEditor:!gallery?.examples[id]?.endsWith('.mp4')}" maxlength="8000" v-model="data.text" @input="changed" :placeholder="type==='text'?'写下创意、卖点或一段文案…':type==='skill'?'在此调整方法，仅影响这个副本':'描述画面、构图、光影与细节…'"/>
     <div v-if="!data.media" class="bar nodrag">
      <button class="link" :disabled="!values[id]?.text" @click="saveSkill(node(id))">存为 Skill</button>
      <button class="chain" @click="tool('mix',id)">接图像生成<ArrowRight/></button>
     </div>
     <Handle type="source" :position="Position.Right"/>
    </NodePanel>
   </template>
   <template v-for="type in ['agent','ai','vision','video','paint']" #[`node-${type}`]="{id,data}">
    <FlowNode :candidates="candidates[id]" :reason="restrictions[id]" :hint="gallery?.hints?.[id]" :max-inputs="inputLimit(type)" @frames="analyzeVideo(id)" :zoom="viewport.zoom" :locked="working||running" @resize="resizePanel(id,$event)" @attach="f=>attach(id,f)" :example="gallery?.examples[id]" :id="id" :data="data" :type="type" :values="values" :active="selected===id" :busy="working||running||!!restrictions[id]" :pending="pending(id)" :name="label"
      @edit="changed" @remove="remove(id)" @clone="copy(id)" @ports="delta=>ports(id,data.inputs.length+delta)" @input="i=>previewInput(id,i)"
      @run="quote([id])" @resume="resume(id)" @expand="expandPlan(id)" @copy="copyResult(id)" @show="show(values[id].file)" @paint="paint=id;view='paint'"/>
   </template>
   <template #node-photo="{id,data}">
    <NodePanel :reason="restrictions[id]" :hint="gallery?.hints?.[id]" class="picFree" type="photo" name="图片" :size="data.panelSize" :zoom="viewport.zoom" :locked="working||running" @resize="resizePanel(id,$event)" :data-photo="id" :class="{isPicked:picked.includes(id)}">
     <small class="groupTag" v-if="data.group">{{data.group}}</small>
     <div class="bar"><b><component :is="role(id)==='人物'?UserRound:role(id)==='服装'?Shirt:Images"/>{{role(id)}}</b>
      <button class="link nodrag" title="复制" @click="copy(id)"><Copy/></button><button class="link nodrag" title="移除图片节点" @click="remove(id)"><Trash2/></button>
     </div>
     <button class="dropFree nodrag" v-if="!data.file" @click="choose(id)" :disabled="working">
      <ImagePlus/><strong>上传{{role(id)}}图</strong><small>也可拖入图片</small>
     </button>
     <div v-else class="attachedFree">
      <img loading="lazy" decoding="async" :src="'/api/v1/commerce/file/'+data.file" draggable="false" @dblclick="show(data.file)">
      <button class="circle nodrag" :aria-label="'选择'+role(id)" @click="pick(id)">{{picked.includes(id)?picked.indexOf(id)+1:''}}</button>
      <button class="replaceFree nodrag" @click="choose(id)">替换</button>
     </div>
     <Handle type="source" :position="Position.Right"/>
    </NodePanel>
   </template>
   <template #node-mix="{id,data}">
    <NodePanel :reason="restrictions[id]" :hint="gallery?.hints?.[id]" class="mixFree" type="mix" name="图像生成" :class="{onFree:selected===id}" :size="data.panelSize" :zoom="viewport.zoom" :locked="working||running" @resize="resizePanel(id,$event)">
     <small class="groupTag" v-if="data.group">{{data.group}}</small>
     <div class="bar"><b><Sparkles/>图像生成</b>
      <select class="nodrag" v-model="data.mode" @change="typeChange(id)" aria-label="生成方式">
       <option v-for="(m,k) in modes" :value="k">{{m.label}}</option>
      </select>
      <button class="link nodrag" title="复制分支" @click="copy(id)"><Copy/></button>
      <button class="link nodrag" title="删除节点" @click="remove(id)"><Trash2/></button>
     </div>
     <div class="pinFree" v-for="(name,i) in slots(data)" :key="i">
      <Handle type="target" :id="'p'+i" :position="Position.Left"/>
      <button class="link nodrag" @click="previewInput(id,i)">
       <img loading="lazy" decoding="async" v-if="values[data.inputs[i]]?.file" :src="'/api/v1/commerce/file/'+values[data.inputs[i]].file" draggable="false">
       <Plus v-else/>{{name}}
      </button>
      <small>{{data.inputs[i]?(values[data.inputs[i]]?.file?'已接入':'等待图片'):'拖线至此'}}</small>
      <button v-if="data.inputs[i]" title="断开连线" class="link nodrag" @click="data.inputs[i]='';changed()"><X/></button>
      <button v-if="!i&&data.inputs.length===2" class="swapFree nodrag" title="交换两张参考图的用途" @click="data.inputs.reverse();changed()"><ArrowDownUp/></button>
     </div>
     <div v-if="data.mode==='free'" class="row nodrag"><button class="link" :disabled="data.inputs.length>=inputLimit('mix')" @click="ports(id,data.inputs.length+1)">＋ 输入图</button><button class="link" :disabled="data.inputs.length===0" @click="ports(id,data.inputs.length-1)">－ 输入图</button></div>

     <div class="wordPins" v-if="!data.media">
      <Handle type="target" id="words" :position="Position.Left"/>
      <small v-if="!data.links.length">接入文字、Skill 或拖入图片</small>
      <button class="nodrag" v-for="(k,i) in data.links" title="断开" @click="data.links.splice(i,1);changed()">{{node(k)?.data.label}} ×</button>
     </div>
     <details class="inspectFree nodrag nowheel" v-if="data.links.length"><summary>查看组合要求</summary><p>{{values[id].spec.prompt}}</p></details>
     <div class="resultFree">
      <template v-if="values[id].file">
       <img loading="lazy" decoding="async" :src="'/api/v1/commerce/file/'+values[id].file" @dblclick.stop="show(values[id].file)" draggable="false" alt="生成结果">
       <div class="row nodrag">
        <DeliveryBadge canvas :image="values[id].file"/>
        <button @click="show(values[id].file)" title="放大"><Maximize2/></button>
        <a class="btn" :href="'/api/v1/commerce/file/'+values[id].file+'?download'" title="下载"><Download/></a>
        <button @click="starter('scene',[id])">接换景<ArrowRight/></button>
        <button @click="pick(id)" :class="{chosen:picked.includes(id)}">{{picked.includes(id)?'选中 '+(picked.indexOf(id)+1):'选择'}}</button>
       </div>
      </template>
      <template v-else-if="pending(id)"><Sparkles class="waiting"/><b>生成中 · 可继续编辑其他节点</b><RollingProgress compact label="节点生成进度" style="width:75%"/></template>
      <template v-else-if="values[id].hit?.status==='unknown'"><b>请求待核对</b><small>请查看生成记录，未重复提交</small></template>
      <template v-else-if="gallery?.examples[id]">
       <img loading="lazy" decoding="async" draggable="false" alt="模板示例" :src="'/api/v1/gallery?thumb=1&file='+gallery.examples[id]" @dblclick.stop="show(gallery.examples[id],true)">
       <div class="row nodrag">
        <small>模板示例 · 待生成</small>
        <button @click="show(gallery.examples[id],true)" title="放大模板示例"><Maximize2/>放大</button>
       </div>
      </template>
      <template v-else>
       <component :is="data.mode==='tryon'?Shirt:Sparkles"/>
       <b>{{slots(data).join(' + ')||'文字生成图片'}}</b>
       <small>{{values[id].issue||'已就绪，生成前可核对素材'}}</small>
      </template>
     </div>
     <textarea class="nodrag nowheel" v-model="data.prompt" @input="changed" maxlength="1500" :placeholder="!data.inputs.length?'输入画面描述，或连入左侧紫色输入口':(data.mode==='free'?'':'选填 · ')+modes[data.mode].hint"></textarea>
     <ModelPicker type="mix" :data="data" :locked="working||running" @edit="changed"/>
     <div class="bar nodrag">
      <select aria-label="画幅" v-model="data.ratio" @change="changed"><option v-for="(_,k) in sizes">{{k}}</option></select>
      <select aria-label="画质" v-model="data.quality" @change="changed"><option value="standard">标准</option><option value="hd">高清</option></select>
      <button class="primary" :disabled="!!restrictions[id]||!!values[id].issue||!!values[id].hit||pending(id)||working||running" @click="generate(id)"><Sparkles/>{{values[id].file?'已生成':pending(id)?'制作中':'生成图片'}}</button>
     </div>
     <Handle type="source" :position="Position.Right"/>
    </NodePanel>
   </template>
  </VueFlow>
  <div v-if="quick" class="float quickFree" :style="{left:quick.x+'px',top:quick.y+'px'}">
   <div class="bar"><b>{{quick.ids.length===2?'组合这两张图':'添加节点'}}</b><button @click="quick=null"><X/></button></div>
   <button v-for="k in (quick.ids.length&&isImage(node(quick.ids[0])?.type)?['vision','paint','video','agent']:['ai','agent'])" @click="activate(k,quick.ids)">{{kinds[k]}}<Plus/></button>
   <template v-if="!quick.ids.length||asText(node(quick.ids[0])?.type)">
    <button v-if="!quick.ids.length" @click="tool('text')">文字<small>T</small></button>
    <button @click="tool('prompt',quick.ids[0])">提示词<small>P</small></button>
    <button @click="showHub('skill')">添加 Skill</button>
    <button v-if="!quick.ids.length" @click="tool('photo')">图片素材</button>
    <button @click="tool('mix',quick.ids[0])">图像生成<small>G</small></button>
    <button @click="showHub('flow')">探索画廊</button>
   </template>
   <template v-else><button v-for="(m,k) in modes" @click="starter(k,quick.ids)">{{m.label}}<small>{{k==='free'?'自定义':m.ports.join(' + ')}}</small></button></template>
  </div>
  <div class="float palette">
   <button @click="tool('text')" title="文字 T"><Type/>文字</button>
   <button @click="tool('prompt')" title="提示词 P"><NotebookPen/>提示词</button>
   <button @click="showHub('skill')"><BookOpen/>Skill</button>
   <button title="上传图片" @click="choose('')" :disabled="working"><ImagePlus/>图片</button>
   <button @click="view='materials'"><FolderOpen/>项目图</button>
   <button @click="tool('mix')" title="图像生成 G"><Sparkles/>生成器</button>
   <button @click="starter('tryon',[])"><Shirt/>换装</button>
   <button @click="view='more'"><Zap/>AI 节点</button>
   <button @click="view='batch';variantTarget=jobs[0]?.id||'';variantSource=''"><Boxes/>多款</button>
   <button @click="members=nodes.filter(n=>n.selected).map(n=>n.id);view='group'"><Group/>分组</button>
  </div>
  <div class="float zoomFree">
   <button type="button" class="wireSwitch" role="switch" :aria-checked="flowing" :disabled="reduceWires"
    :title="reduceWires?'系统已开启减少动态效果':flowing?'关闭连线流光':'开启连线流光'" @click="toggleFlow">
    连线流光<span aria-hidden="true"></span>
   </button>
   <button title="工作流导航" @click="nav=!nav"><Layers/>{{nodes.length}} 个节点</button>
   <button @click="zoomOut()" aria-label="缩小"><Minus/></button>{{Math.round(viewport.zoom*100)}}%
   <button @click="zoomIn()" aria-label="放大"><Plus/></button><button @click="fit" title="查看全部"><Scan/></button>
  </div>
  <div class="float flowNav" v-if="nav">
   <div class="bar"><b>按连接顺序查看</b><button @click="nav=false"><X/></button></div>
   <input placeholder="搜索节点或文字" v-model="find">
   <button v-for="(item,i) in overview" @click="locate(item.id)"><b>{{i+1}} · {{item.title}}</b><small>{{item.state}}</small></button>
  </div>
  <div class="float tipFree" v-if="picked.length">已选 {{picked.length}} 张 · 按序组合
   <button v-if="picked.length<=2" @click="starter('tryon')">模特换装</button><button @click="starter('free')">自由组合</button><button @click="picked=[]"><X/></button>
  </div>
  <div class="float hintFree" v-else>双击添加节点　·　拖动空白处平移　·　滚轮缩放　·　从圆点拖线连接</div>
  <div v-if="progress" class="float jobStatus"><b>{{progress.progress}} / {{progress.total}}</b><RollingProgress compact label="画布生成进度" :paused="!running" :value="progress.progress" :max="progress.total"/>{{progress.detail}}<button v-if="running" :disabled="progress.status==='stopping'" @click="stopFlow">停止后续</button><button v-else @click="progress=null"><X/></button></div>
 </div>
 <div class="freeOverlay hubLayer" v-if="hub" @click.self="!working&&(hub='')" role="dialog" aria-label="画布资源"><div class="hubWindow">
   <CanvasHub :use-template="useGalleryTemplate" :current-name="board.name" :inside="true" :call="call" :initial="hub" :draft="draft" @close="hub=''" @insert="item=>task(()=>insert(item))"/>
 </div></div>
 <div class="freeOverlay" v-if="view" @click.self="view=''">
  <img loading="lazy" decoding="async" v-if="view==='large'" :src="large" @click="view=''" alt="图片预览">
  <section v-else>
   <div class="bar"><h2>{{view==='sources'?'原流程与便签':modalTitles[view]||'确认生成'}}</h2><button class="link" @click="view=''"><X/></button></div>
   <div v-if="view==='sources'" class="gallerySources">
    <a v-for="(src,i) in gallery.sources" :key="src.key" :href="'/app/commerce/gallery?board='+encodeURIComponent(src.key)" target="_blank" rel="noopener">{{i+1}} · {{src.title}} ↗</a>
   </div>
   <div v-else-if="view==='more'" class="flowList">
    <small>可先按顺序选图，或从图片和文字右侧的圆点拖到空白处。</small>
    <button v-for="k in ['ai','vision','video','paint','agent']" @click="activate(k,picked)">{{kinds[k]}}<Plus/></button>
   </div>
   <div v-if="view==='agent'" class="flowList">
    <p>写下想要的成品。可先在画布上勾选 1～9 张图片，换装按人物、服装的顺序选。</p>
    <div class="confirmRefs"><img loading="lazy" decoding="async" v-for="r in refImages()" :src="'/api/v1/commerce/file/'+r.file"></div>
    <textarea maxlength="1500" v-model="brief" placeholder="例如，给模特换装，在巴黎街头拍 3 张不同角度的穿搭照，配一段小红书文案和视频。"/>
    <button class="primary" :disabled="!brief.trim()" @click="planNow(true)">添加 Agent · 运行前确认费用</button>
    <button :disabled="!brief.trim()" @click="planNow(false)">本地规则搭建 · 免费预览流程</button>
    <small>方案可自由修改。展开节点不会自动出图或制作视频。每个视频节点独立生成一段 5 秒视频。</small>
   </div>
   <PaintArea v-if="view==='paint'" :file="values[node(paint).data.inputs[0]].file" :strokes="node(paint).data.strokes" @finish="strokes=>{node(paint).data.strokes=strokes;view='';changed()}"/>
   <div v-if="view==='batch'" class="flowList">
    <p>先勾选要代入的不同款商品图，再选择一条分支的最终节点和要替换的原图。保留原流程，按款复制独立分组。</p>
    <div class="confirmRefs"><img loading="lazy" decoding="async" v-for="r in refImages()" :src="'/api/v1/commerce/file/'+r.file"></div>
    整组或单个终点<select v-model="variantTarget" @change="variantSource=''"><option v-for="g in groups" :value="'group:'+g">整组 · {{g}}</option><option v-for="n in jobs" :value="n.id">{{nodes.indexOf(n)+1}} · {{label(n.id)}} {{n.data.prompt.slice(0,18)}}</option></select>
    要替换的图片<select v-model="variantSource"><option value="">请选择流程内的图片</option><option v-for="n in sourceChoices" :value="n.id">{{nodes.findIndex(v=>v.id===n.id)+1}} · {{n.label}}</option></select>
    <small>仅替换此图。其余参考图、提示词与选区会保留，请核对商品专属描述。</small>
    <button class="primary" :disabled="!variantSource||!refImages().length||working" @click="replicate">展开 {{refImages().length}} 个款式</button>
   </div>
   <div v-if="view==='group'" class="flowList">
    <button v-if="groups.length>1" :disabled="running||!!targetIssue(groupJobs())" @click="quote(groupJobs())">运行全部分组（含依赖）</button>
    <div class="bar" v-for="g in groups"><b>{{g}}</b>
     <button @click="fold(g,!nodes.find(n=>n.data.group===g).data.folded)">{{nodes.find(n=>n.data.group===g).data.folded?'展开':'折叠'}}</button>
     <button :disabled="running||!!targetIssue(groupJobs(g))||!groupJobs(g).length" @click="quote(groupJobs(g))">运行此组</button>
    </div>
    <small>折叠只隐藏节点，不会跳过执行。运行此组时也会包含依赖。</small>
    <div class="row"><input v-model.trim="groupName" maxlength="48" placeholder="输入组名"><button :disabled="!groupName||!members.length" @click="assignGroup(groupName)">编组</button><button :disabled="!members.length" @click="assignGroup('')">移出组</button></div>
    <label v-for="(n,i) in nodes" class="row"><input type="checkbox" v-model="members" :value="n.id">{{i+1}} · {{label(n.id)}}<small>{{n.data.group}}</small></label>
   </div>
   <div v-if="view==='pipeline'" class="flowList">
    <h3>本次最多 {{plan.count}} 次付费请求</h3>
    <small>文字及识图 {{totals.text}} 次 · 图片 {{totals.image}} 张 · 视频 {{totals.video}} 秒。相同输入命中历史记录时跳过。</small>
    <div class="branchCost" v-if="split?.extra.length">
     <div><b>视频主流程 · {{split.main.length}} 步</b><small>{{estimate({summary:split.main},false,true)}}</small></div>
     <div><b>独立输出 · {{split.extra.length}} 步</b><small>{{estimate({summary:split.extra},false,true)}}</small></div>
     <button :disabled="working" @click="quote(split.targets,{targets:plan.targets})">仅核算视频主流程</button>
     <small>不含独立输出，重新报价后再确认。</small>
    </div>
    <button v-if="plan.full" :disabled="working" @click="quote(plan.full.targets)">返回完整报价</button>
    <div class="stepList">
     <div v-for="(s,i) in plan.summary" :key="s.id">
      <b>{{i+1}}　{{s.group}} {{s.name}}</b>
      <span v-if="split" class="branchLabel">{{split.extra.includes(s)?'独立输出':'视频主流程'}}</span>
      <small>{{canvasModel(s.model,s.route)}} {{s.resolution}} <template v-if="s.kind==='video'">· {{s.ratio}} · {{s.seconds}} 秒 · {{s.images}} 图 / {{s.videos}} 视频 / {{s.audio}} 音频</template> · {{estimate({summary:[s]},false,true)}}</small>
      <details><summary>查看要求</summary><p>{{node(s.id)?.data.prompt}}</p></details>
     </div>
    </div>
    <b><PlanPrice :plan="plan"/></b>
    <small>仅向所选模型提交相关素材。独立分支可同时排队，已提交的视频在后台持续取回。编辑画布会暂停后续步骤。</small>
    <button class="primary" :disabled="working" @click="submitFlow">确认付费运行 · 最多 {{plan.count}} 次</button>
   </div>
   <template v-if="view==='confirm'">
    <p>{{canvasModel(plan.model,plan.route)}} · <PlanPrice :plan="plan"/></p>
    <div class="confirmRefs"><div v-for="(f,i) in values[plan.target].spec.files"><img loading="lazy" decoding="async" :src="'/api/v1/commerce/file/'+f"><small>{{i+1}} · {{slots(node(plan.target).data)[i]}}</small></div></div>
    <details open><summary>核对创作要求</summary><p style="max-height:24vh;overflow:auto">{{values[plan.target].spec.prompt}}</p></details>
    <p>确认后会将以上图片和描述提交给所列模型。请确认有权使用人物肖像及其他素材。</p>
    <button class="primary w" @click="confirmRun" :disabled="working">确认付费生成 1 张</button>
   </template>
   <template v-if="view==='materials'">
    <p v-if="!images.length">当前工作台暂无项目图片，可以直接将本地图片拖入画布。</p>
    <div class="confirmRefs"><button v-for="f in images" @click="useFile('',f)"><img loading="lazy" decoding="async" :src="'/api/v1/commerce/file/'+f"></button></div>
   </template>
   <template v-if="view==='history'">
    <p v-if="!records.length">暂无生成记录。调整参考图后，之前的结果仍保留在这里。</p>
    <div v-for="r in records" class="recordFree">
     <div><b>{{r.status==='complete'?'已生成':r.status==='pending'?'生成中':r.status==='failed'?'生成失败':r.resumable?'已保留原视频任务，可查询进度':'待核账，未自动重试'}} · {{kinds[r.spec.kind||'mix']}} {{r.spec.ratio}}</b><small>{{new Date(r.created).toLocaleString()}} · {{canvasModel(r.model)}}</small></div>
     <small v-if="r.text">{{r.text.slice(0,80)}}</small><a v-else-if="r.file?.endsWith('.mp4')" :href="'/api/v1/commerce/file/'+r.file+'?download'">下载视频</a><template v-else-if="r.file"><img loading="lazy" decoding="async" :src="'/api/v1/commerce/file/'+r.file" @click="show(r.file)"><button @click="reuse(r)">加回画布</button></template>
    </div>
   </template>
  </section>
 </div>
<div v-if="message" class="float msgFree" style="z-index:90">{{message}}</div>
</section>
</template>
<style scoped src="./free.css"></style>

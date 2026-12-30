<script setup lang="ts">
import {computed,ref,onMounted,onBeforeUnmount,watch} from 'vue'
import {useAuthStore} from '../../stores/auth'
import {modelConflict} from '../../services/image-model-support'
import {providerStatus,mappingLabel,mappingKey,type Mapping} from '../../services/providers'
import {useRouter} from 'vue-router'
import {api} from '../../services/auth'
import {saveRecord,uploadImage} from '../../services/business'
import {activeJob,trackTicket,type Ticket} from '../../services/studio-jobs'
import {beginQuick,clearQuick,loadQuick,lookupQuick,quickKey,sendQuick,type QuickBatch} from '../../services/quick-batches'
import {confirmAction} from '../../services/decision'
import {useGenerationPoints,quotedPoints} from '../../services/generation-points'
import PointPrice from '../../components/PointPrice.vue'
import {imageRatios} from '../../../shared/image-settings'
const props=defineProps<{mode:'note'|'image'|'reverse'}>()
const emit=defineEmits<{image:[]}>()
const auth=useAuthStore(),owner=auth.user?.id,epoch=auth.identityEpoch
let alive=true
const valid=()=>alive&&owner===auth.user?.id&&epoch===auth.identityEpoch
const image= computed(()=>props.mode==='image')
const models=ref<Mapping[]>([]),selected=ref(''),loading=ref(true)
const options=computed(()=>models.value.filter(m=>m.purpose==='image_generation'))
const model=computed(()=>image.value?options.value.find(m=>mappingKey(m)===selected.value):models.value.find(m=>m.purpose==='vision'))
const prompt=ref(''),ratio=ref('3:4'),count=ref(1),error=ref(''),busy=ref(false)
const conflict=computed(()=>image.value?modelConflict(model.value,{ratio:ratio.value}):'')
const file=ref<File>(),preview=ref(''),result=ref(''),copied=ref(false),stage=ref('')
const router=useRouter()
const {pointLabel,verify}=useGenerationPoints(()=>props.mode==='note'?[]:[{module:image.value?'image':'observe',model:model.value,count:image.value?count.value:1}],error)
onMounted(async()=>{
 try{
  const status=await providerStatus(undefined,undefined,'home:quick')
  models.value=status.mappings
  if(options.value.length)selected.value=mappingKey(options.value[0])
 }catch{error.value='暂时无法读取模型，请刷新页面'}finally{loading.value=false}
})
onBeforeUnmount(()=>{alive=false;URL.revokeObjectURL(preview.value)})
function pick(f?:File){
 if(busy.value||!f)return
 if(!['image/png','image/jpeg','image/webp'].includes(f.type)||f.size>8*1024*1024){error.value='请使用 8 MB 以内的 PNG、JPEG 或 WebP 图片';return}
 error.value='';URL.revokeObjectURL(preview.value);file.value=f;preview.value=URL.createObjectURL(f)
 result.value='';copied.value=false
}
async function copy(){
 try{await navigator.clipboard.writeText(result.value);copied.value=true}catch{error.value='请选中文字手动复制'}
}
const kind=computed(()=>image.value?'single':'reverse')
const key=computed(()=>quickKey(owner!,kind.value))
const pending=ref<QuickBatch>(),checked=ref(false),locked=ref(false)
const missing=computed(()=>pending.value?.rows.filter(r=>!r.ticket).length??0)
const readyTask=computed(()=>{
 const row=pending.value?.rows.find(item=>item.ticket)
 return row&&'taskId'in row.input?row.input.taskId:undefined
})
const incomplete='请先查询原单，确认结果前不要重新生成。'
let inspection=0
function changed(e:StorageEvent){if(e.key===key.value)restore()}
onMounted(()=>{window.addEventListener('storage',changed);restore()})
onBeforeUnmount(()=>window.removeEventListener('storage',changed))
watch(()=>props.mode,restore)
function restore(){
 inspection++
 error.value='';checked.value=false;pending.value=undefined;locked.value=false
 if(!valid()||props.mode==='note')return
 try{pending.value=loadQuick(key.value)}catch{locked.value=true;error.value='无法核对本机待确认记录，请先查看任务队列并检查浏览器存储权限。';return}
 if(pending.value&&!busy.value)void inspect()
}
function finish(batch:QuickBatch,storage:string){
 clearQuick(storage,batch)
 if(valid()&&pending.value?.id===batch.id){pending.value=undefined;checked.value=false}
}
async function reverseTicket(batch:QuickBatch,storage:string,turn:number,first?:Ticket){
 const id=batch.rows[0].ticket!
 const current=()=>valid()&&turn===inspection&&pending.value?.id===batch.id
 let row=first??await api<Ticket>('/jobs/'+encodeURIComponent(id))
 for(let attempt=0;current()&&activeJob(row);attempt++){
  if(attempt>=60||document.hidden){error.value='任务在后台继续，可稍后查询原单。';return}
  stage.value='正在分析画面…'
  await new Promise(resolve=>setTimeout(resolve,2300))
  if(!current())return
  row=await api<Ticket>('/jobs/'+encodeURIComponent(id))
 }
 if(!current())return
 const content=row.analysis?.result?.inferredPrompt
 if(!content){error.value=row.error||'原任务未返回提示词。请先查看任务详情。';return}
 result.value=content;copied.value=false
 finish(batch,storage)
}
async function inspect(){
 const batch=pending.value,storage=key.value
 if(!valid()||!batch||busy.value)return
 const turn=++inspection
 busy.value=true;checked.value=false;error.value='';stage.value='查询原单…'
 try{
  await lookupQuick(batch,auth.csrfToken)
  if(!valid()||turn!==inspection)return
  checked.value=true
  if(batch.kind==='reverse'&&batch.rows[0].ticket)await reverseTicket(batch,storage,turn)
 }catch{if(valid()&&turn===inspection)error.value='暂时未能确认结果，仅查询了原单。'}
 finally{busy.value=false;stage.value='';if(valid()&&turn!==inspection)restore()}
}
async function openTask(batch:QuickBatch,storage:string){
 const id=readyTask.value
 if(!id||!valid())return
 const left=missing.value
 const blocked=await router.push({path:'/app/images',query:{task:id},state:{quickMissing:left}})
 if(!blocked&&!left)finish(batch,storage)
 else if(blocked&&valid())error.value='已提交，请在任务队列查看，勿重复提交。'
}
async function dismiss(){
 const batch=pending.value,storage=key.value
 if(!batch||busy.value)return
 if(await confirmAction('结束本次核对？','已提交的任务仍会继续。再次生成会按新任务计费。请确认已在任务队列中核实本批结果。','已核对，关闭','warning')&&valid()&&pending.value?.id===batch.id)finish(batch,storage)
}
async function dispatch(batch:QuickBatch,storage:string,turn:number){
 const current=()=>valid()&&inspection===turn&&pending.value?.id===batch.id
 stage.value='正在提交…'
 checked.value=false
 const {sent,error:failed}=await sendQuick(batch,auth.csrfToken,current)
 if(!current())return
 if(sent.length)trackTicket(sent[0])
 if(failed||missing.value){
  error.value=(failed instanceof Error?failed.message+'。':'')+incomplete
  return
 }
 checked.value=true
 if(batch.kind==='single')await openTask(batch,storage)
 else await reverseTicket(batch,storage,turn,sent[0])
}
async function run(retry:boolean){
 const draw=image.value,storage=key.value,source=file.value,text=prompt.value.trim(),n=count.value,shape=ratio.value
 const turn=++inspection
 const current=()=>valid()&&turn===inspection
 const post=async()=>{
  if(!current())return
  const prior=loadQuick(storage)
  if(prior?.id!==pending.value?.id){restore();return}
  if(retry&&prior){
   // Check again inside the submit lock. Only a new explicit click can post the gaps.
   await lookupQuick(prior,auth.csrfToken)
   if(!current())return
   pending.value=prior
   if(!missing.value)return
   const {mappings}=await providerStatus(undefined,undefined,'home:quick')
   if(!current())return
   const route=prior.route,purpose=draw?'image_generation':'vision'
   const selected=mappings.find(m=>m.purpose===purpose&&m.modelId===route.modelId&&m.credentialVersion===route.credentialVersion&&m.version===route.mappingVersion)
   const amount=quotedPoints([{model:selected,module:draw?'image':'observe',count:1}])
   if(amount==null||amount!==prior.unit)throw new Error('原模型或报价已改变，本次未补交。请先核对本批记录。')
   if(!await confirmAction('只补交未入队项？','将按原设置补交 '+missing.value+' 项，可能产生供应商费用。所有已入队项均跳过。','确认补交','warning')||!current())return
   return dispatch(pending.value,storage,turn)
  }
  if(retry||prior)return
  const m=model.value
  if(!m||!await verify()||!current())return
  const cost=pointLabel.value?.hold
  if(cost==null)throw new Error('模型暂时无法核对，请刷新后重试，本次未提交。')
  const route={modelId:m.modelId,credentialVersion:m.credentialVersion,mappingVersion:m.version}
  const csrf=auth.csrfToken
  stage.value=draw?'准备素材…':'上传中…'
  const inputs=draw?await Promise.all(Array.from({length:n},async(_,i)=>{
   const task=await saveRecord('tasks',{name:'AI 图片 · '+text.slice(0,24)+(n>1?' · '+(i+1):''),kind:'images',data:{imageMode:'free',imageRatio:shape,requirements:text,assetIds:[]}},csrf)
   return {taskId:task.id,expectedVersion:task.version,autoSave:true,directPrompt:true} as const
  })):[{assetId:(await uploadImage(source!,'reference_original',csrf)).id}]
  if(!current())return
  const batch=beginQuick(storage,kind.value,route,cost/(draw?n:1),inputs)
  pending.value=batch
  await dispatch(pending.value,storage,turn)
 }
 try{
  if(navigator.locks)await navigator.locks.request(storage,{ifAvailable:true},lock=>{if(!lock)throw new Error('另一个页面正在处理本批任务，请稍后查询原单。');return post()})
  else await post()
 }catch(e){if(current())error.value=e instanceof Error?e.message:incomplete}
 finally{busy.value=false;stage.value='';if(valid()&&turn!==inspection)restore()}
}
function submit(retry=false){
 if(!valid()||busy.value||locked.value||!auth.allow('/app/images')||props.mode==='note')return
 if(retry?(!pending.value||!checked.value||!missing.value):(pending.value||!!conflict.value||!model.value||(image.value?!prompt.value.trim():!file.value)))return
 busy.value=true;error.value='';stage.value='核对模型…'
 void run(retry)
}
</script>
<template>
 <form class="lg-composer quick-images" @submit.prevent="submit()">
  <div v-if="pending" class="pending" aria-live="polite">
   <b>{{image?'AI 图片':'反推提示词'}} · {{new Date(pending.at).toLocaleString()}}</b>
   <small>{{busy?stage:checked?'已入队 '+(pending.rows.length-missing)+' / '+pending.rows.length+' 项。已入队的项目不会再次提交。':'存在待确认的任务，查询原单不会重新生成。'}}</small>
   <small v-if="conflict" role="alert">{{conflict}}</small>
  <div class="options">
    <button type="button" :disabled="busy" @click="inspect">查询原单</button>
    <button v-if="readyTask" type="button" :disabled="busy" @click="openTask(pending,key)">查看已提交项</button>
    <button v-if="checked&&missing" class="submit" type="button" :disabled="busy" @click="submit(true)">只补未入队 {{missing}} 项</button>
    <button v-if="checked" type="button" :disabled="busy" @click="dismiss">结束核对</button>
   </div>
  </div>
  <template v-else>
  <div v-if="image" class="lg-paste">
   <textarea v-model="prompt" :disabled="busy" rows="3" maxlength="4000" placeholder="描述你想生成的画面，例如：晨光下的白瓷香水瓶，磨砂质感，浅灰背景…" aria-label="生图提示词" @keydown.ctrl.enter.prevent="submit()" @keydown.meta.enter.prevent="submit()"/>
   <button v-if="prompt" :disabled="busy" type="button" aria-label="清空生图提示词" @click="prompt=''">×</button>
  </div>
  <template v-else>
   <label class="drop" @dragover.prevent @drop.prevent="pick($event.dataTransfer?.files[0])">
    <input type="file" accept="image/png,image/jpeg,image/webp" :disabled="busy" aria-label="上传反推图片" @change="pick(($event.target as HTMLInputElement).files?.[0]);($event.target as HTMLInputElement).value=''">
    <img v-if="preview" :src="preview" alt="待分析的参考图"><b v-else>＋</b>
    <span>{{file?'点击更换图片':'点击上传或拖入一张图片'}}<small>PNG、JPEG、WebP · 最大 8 MB</small></span>
   </label>
   <div v-if="result" class="inferred">
    <small>根据画面推测，无法确认原始提示词</small>
    <textarea v-model="result" aria-label="反推结果" rows="5" maxlength="4000" @input="copied=false"/>
    <button type="button" @click="copy">{{copied?'已复制':'复制提示词'}}</button>
    <button type="button" :disabled="busy||!result.trim()" @click="prompt=result;emit('image')">用于生图 →</button>
   </div>
  </template>
  <div class="options">
   <template v-if="image">
    <select v-model="selected" :disabled="busy" aria-label="生图模型"><option v-for="m in options" :key="mappingKey(m)" :value="mappingKey(m)" :disabled="!!modelConflict(m,{ratio})">{{mappingLabel(m,options)}}{{modelConflict(m,{ratio})?' · '+modelConflict(m,{ratio}):''}}</option></select>
    <select v-model="ratio" :disabled="busy" aria-label="画面比例"><option v-for="r in imageRatios" :key="r">{{r}}</option></select>
    <span class="quality" title="清晰度固定为 1K">1K</span>
    <div class="step"><button type="button" aria-label="减少张数" :disabled="busy||count<=1" @click="count--">−</button>{{count}} 张<button type="button" aria-label="增加张数" :disabled="busy||count>=4" @click="count++">＋</button></div>
   </template>
   <small v-else>分析主体、构图、光影与风格</small>
   <button class="submit" :disabled="locked||busy||!!conflict||!model||(image?!prompt.trim():!file)">{{busy?stage:image?'生成图片':'反推提示词'}}<PointPrice v-if="!busy" :price="pointLabel"/></button>
  </div>
  </template>
  <p v-if="error||(!pending&&!model&&!loading)" role="alert">{{error||(image?'暂无可用生图模型':'暂无可用识图模型')}}</p>
 </form>
</template>
<style scoped>
.quick-images{text-align:left;color:#f5f7fa}
.options,.step,.drop{display:flex;align-items:center;gap:8px}
.options{margin-top:16px;flex-wrap:wrap}
.pending small{margin-top:10px}.pending button:not(.submit),.options select,.quality,.step,.inferred button{border:1px solid #ffffff26;border-radius:10px;background:#ffffff09;color:inherit;min-height:38px;padding:0 10px;font-size:14px}
.options select{max-width:min(100%,206px);color-scheme:dark}.options option{background:#20242a}
.quality{display:grid;place-items:center}.step{padding:0;gap:4px}
.step button{background:none;color:inherit;border:0;width:30px;height:36px}
button{cursor:pointer}button:disabled{opacity:.45;cursor:default}
.submit{margin-left:auto;display:grid;place-items:center;min-height:46px;min-width:140px;border:0;border-radius:13px;background:#87e5ec;color:#081819;font-weight:650;padding:7px 16px}
.drop{position:relative;justify-content:center;border:1px dashed #ffffff42;border-radius:14px;padding:16px;gap:16px}
.drop:hover,.drop:focus-within{border-color:#87e5ec}.drop b{font-size:26px;color:#87e5ec}
.drop input{position:absolute;inset:0;width:100%;height:100%;opacity:0;cursor:pointer}.drop img{width:76px;height:76px;object-fit:contain}
small{display:block;color:#b5bfca;font-size:13px}.drop small{margin-top:6px}
.inferred{margin-top:16px}.inferred textarea{display:block;width:100%;background:transparent;border:0;color:inherit;line-height:1.7;resize:vertical;margin:8px 0}.inferred button{margin-right:8px}
[role=alert]{color:#ffc4a9}
@media(max-width:640px){.submit{width:100%}.options select:first-child{max-width:100%;width:100%}}
</style>

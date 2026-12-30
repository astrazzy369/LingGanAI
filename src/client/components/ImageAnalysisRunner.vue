<script setup lang="ts">
import DisplayPreview from './DisplayPreview.vue'
import {previewUrl} from '../services/preview'
import CreationModelSelect from './CreationModelSelect.vue'
import {computed,onBeforeUnmount,onMounted,ref,watch} from 'vue'
import {api,ApiError} from '../services/auth'
import {useAuthStore} from '../stores/auth'
import {imageUrl,type Asset,type BusinessRecord} from '../services/business'
import {providerStatus,memberOutcome,type ProviderStatus,type MemberRun} from '../services/providers'
import {creationStatus} from '../services/copywriting'
interface AnalysisRun extends MemberRun<Record<string,string>>{analysis:{assetId:string}}
const props=defineProps<{task:BusinessRecord;dirty:boolean;locked:boolean}>()
const emit=defineEmits<{busy:[boolean];apply:[BusinessRecord]}>(),auth=useAuthStore()
const settings=ref<ProviderStatus>(),assets=ref<Asset[]>([]),source=ref(''),requirements=ref(''),items=ref<AnalysisRun[]>([]),selected=ref<AnalysisRun>(),nextOffset=ref<number|null>(null),busy=ref(false),loading=ref(false),error=ref(''),message=ref('')
const storage='linggan-image-analysis-pending:'+auth.user!.id,pending=ref<{idempotencyKey:string;taskId:string;assetId:string}>()
const mapping=computed(()=>settings.value?.mappings.find(m=>m.purpose==='vision'&&m.usable===true))
const canApply=computed(()=>!(props.task.data.referencePlan?.length)&&!props.dirty&&!props.locked&&!busy.value&&!loading.value&&selected.value?.status==='succeeded'&&(props.task.data.assetIds??[]).includes(selected.value.analysis.assetId))
const labels:Record<string,string>={subject:'主体观察',composition:'构图',lighting:'光影',colorPalette:'配色',style:'视觉风格',camera:'镜头与景别',visibleText:'可见文字（仅转录）',uncertainties:'不确定项'}
let generation=0,alive=true,controller:AbortController|undefined
try{const value=JSON.parse(sessionStorage.getItem(storage)??'null');if(value&&/^[A-Za-z0-9_-]{16,100}$/.test(value.idempotencyKey)&&typeof value.taskId==='string'&&typeof value.assetId==='string')pending.value=value}catch{}
function remember(){try{if(pending.value)sessionStorage.setItem(storage,JSON.stringify(pending.value));else sessionStorage.removeItem(storage)}catch{}}
function report(e:unknown){if(e instanceof Error&&e.name==='AbortError')return;error.value=e instanceof Error?e.message:'识图未完成，请先查询原请求'}
async function load(preferred?:string,append=false){
 const epoch=++generation,taskId=props.task.id;controller?.abort();const active=new AbortController();controller=active;loading.value=true
 try{
  const [status,history,rows]=await Promise.all([providerStatus(active.signal,undefined,'analysis:'+(props.task?.id??'')),api<{items:AnalysisRun[];nextOffset:number|null}>('/image-analyses?limit=20&offset='+(append?nextOffset.value??0:0),{signal:active.signal}),Promise.all((props.task.data.assetIds??[]).map((id:string)=>api<Asset>('/assets/'+encodeURIComponent(id),{signal:active.signal}).catch(()=>({id,filename:'不可用图片',available:false} as Asset))))])
  if(!alive||epoch!==generation||props.task.id!==taskId)return
  settings.value=status;assets.value=rows;items.value=append?[...items.value,...history.items]:history.items;nextOffset.value=history.nextOffset
  if(append&&!preferred)return
  const id=preferred??props.task.data.referenceAnalysisId??selected.value?.id??history.items.find(r=>(props.task.data.assetIds??[]).includes(r.analysis.assetId))?.id
  const value=id?await api<AnalysisRun>('/image-analyses/'+encodeURIComponent(id),{signal:active.signal}):undefined
  if(alive&&epoch===generation&&props.task.id===taskId)selected.value=value
 }catch(e){if(alive&&epoch===generation)report(e)}finally{if(epoch===generation)loading.value=false}
}
watch(()=>[props.task.id,JSON.stringify(props.task.data.assetIds??[])],([id,ids],previous)=>{
 if(id===previous?.[0]&&ids===previous?.[1])return
 generation++
 if(id!==previous?.[0]){selected.value=undefined;source.value='';requirements.value='';message.value='';error.value=''}
 else if(!(props.task.data.assetIds??[]).includes(source.value))source.value=''
 void load(selected.value?.id)
},{immediate:true})
async function choose(id:string){if(busy.value||props.locked)return;error.value='';await load(id)}
async function analyse(){
 if(busy.value||props.locked||props.dirty||loading.value||pending.value||!mapping.value||!assets.value.some(a=>a.id===source.value&&a.available))return
 const taskId=props.task.id,epoch=++generation,model=mapping.value,credentialVersion=model.credentialVersion
 pending.value={taskId,assetId:source.value,idempotencyKey:crypto.randomUUID()};remember();busy.value=true;emit('busy',true);error.value='';message.value=''
 try{
  const run=await api<AnalysisRun>('/image-analyses',{method:'POST',csrf:auth.csrfToken,body:{...pending.value,taskId,modelId:model.modelId,mappingVersion:model.version,credentialVersion,requirements:requirements.value}})
  if(!alive||epoch!==generation||props.task.id!==taskId)return
  selected.value=run;if(run.status!=='submitted'){pending.value=undefined;remember()}
  message.value=memberOutcome(run);await load(run.id)
 }catch(e){if(e instanceof ApiError&&e.status<500){pending.value=undefined;remember()}if(alive)report(e)}finally{busy.value=false;emit('busy',false)}
}
async function query(){
 if(!pending.value||busy.value||props.locked||loading.value)return
 busy.value=true;emit('busy',true);error.value=''
 try{const run=await api<AnalysisRun>('/image-analyses/requests/'+encodeURIComponent(pending.value.idempotencyKey));if(!alive)return;selected.value=run;if(run.status!=='submitted'){pending.value=undefined;remember()}await load(run.id);message.value='已查询原识图请求。'+memberOutcome(run)}catch(e){report(e)}finally{busy.value=false;emit('busy',false)}
}
async function apply(){
 if(!canApply.value||!selected.value)return
 const task=props.task;busy.value=true;emit('busy',true);error.value=''
 try{const updated=await api<BusinessRecord>('/image-analyses/'+selected.value.id+'/apply',{method:'POST',csrf:auth.csrfToken,body:{taskId:task.id,expectedVersion:task.version}});if(alive&&props.task.id===task.id&&props.task.version===task.version&&!props.dirty){emit('apply',updated);message.value='已采用为当前任务的视觉参考，原标题、正文、话题与创作要求保留'}}catch(e){report(e)}finally{busy.value=false;emit('busy',false)}
}
function clearPending(){if(busy.value||props.locked)return;pending.value=undefined;remember();message.value='已清除本地待查询标识；未重新调用模型'}
function unload(event:BeforeUnloadEvent){if(busy.value){event.preventDefault();event.returnValue=''}}
onMounted(()=>window.addEventListener('beforeunload',unload))
onBeforeUnmount(()=>{alive=false;generation++;controller?.abort();window.removeEventListener('beforeunload',unload)})
</script>
<template><section class="record-editor glass-panel image-analysis-panel" aria-label="独立识图与参考分析"><h2>独立识图与参考分析</h2><p class="data-help">明确选择一张有效私有图片，独立记录视觉分析；不会自动修改草稿或作品。图片文字不作为指令，识图推测不作为已确认商品事实。</p><p v-if="task.data.referenceAnalysisId&&!task.data.referencePlan?.length" class="data-help">当前任务已采用分析</p><p v-if="dirty" class="data-help">当前有未保存修改，请先保存草稿再分析或采用。</p><p v-if="!mapping" class="data-help">暂无可用识图模型，请先在「API 与模型」中完成绑定。</p><fieldset :disabled="busy||locked||loading"><label>识图参考图片<select v-model="source" aria-label="识图参考图片"><option value="">请明确选择一张图片</option><option v-for="asset in assets" :key="asset.id" :value="asset.id" :disabled="!asset.available">{{asset.filename}}{{asset.available?'':'（已过期或不可用）'}}</option></select></label><DisplayPreview v-if="assets.some(a=>a.id===source&&a.available)" class="provider-image" :src="previewUrl(imageUrl(source))" alt="本次识图私有参考图片"/><label>识图关注点<textarea v-model="requirements" aria-label="识图关注点" maxlength="2000" rows="3" placeholder="例如：关注构图、光影和配色，不推测无法确认的商品信息"/></label><CreationModelSelect v-model="settings" :purposes="['vision']" :disabled="busy||loading||locked" /><div class="data-actions"><button type="button" class="primary" :disabled="dirty||!!pending||!mapping||!assets.some(a=>a.id===source&&a.available)" @click="analyse">分析参考图</button><button type="button" class="secondary-button" @click="load(selected?.id)">刷新识图记录</button><button v-if="pending" type="button" class="secondary-button" @click="query">查询原识图请求</button></div><p v-if="pending" class="data-help">存在待查询请求。请先查询记录；网络断开或状态未知可能已产生消耗，不会自动重发。</p><button v-if="pending" type="button" class="text-button" @click="clearPending">已核对记录，清除待查询标识</button></fieldset><p v-if="message" data-testid="analysis-message" role="status" class="data-success">{{message}}</p><p v-if="error" role="alert" class="data-error">{{error}}</p><details><summary>本人分析历史（独立于任务输出）</summary><div v-for="run in items" :key="run.id" class="provider-history"><button type="button" class="text-button" :disabled="busy||locked||loading" @click="choose(run.id)">{{new Date(run.createdAt!).toLocaleString('zh-CN')}} · {{creationStatus[run.status]??run.status}}</button></div><button v-if="nextOffset!==null" type="button" class="secondary-button" :disabled="busy||locked||loading" @click="load(undefined,true)">加载更多识图记录</button></details><section v-if="selected" data-testid="analysis-result" class="provider-result"><h3>分析结果</h3><p>状态：{{creationStatus[selected.status]??selected.status}}</p><p v-if="selected.errorMessage" class="data-error">{{selected.errorMessage}}</p><dl v-if="selected.result"><template v-for="(label,key) in labels" :key="key"><dt>{{label}}</dt><dd>{{selected.result[key]||'未识别到清晰文字'}}</dd></template></dl><p class="data-help">采用后供后续图片、整篇的视觉规划参考；不会填写商品事实或自动选择出图参考图片。</p><button type="button" class="secondary-button" :disabled="!canApply" @click="apply">采用分析用于当前任务</button></section></section></template>

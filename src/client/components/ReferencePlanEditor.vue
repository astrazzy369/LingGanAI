<script setup lang="ts">
import DisplayPreview from './DisplayPreview.vue'
import {previewUrl} from '../services/preview'
import {modelTitle} from "../services/providers"
import {computed,onBeforeUnmount,onMounted,ref,watch} from 'vue'
import {api} from '../services/auth'
import {useAuthStore} from '../stores/auth'
import {imageUrl,type Asset,type BusinessRecord} from '../services/business'
import {parseReferencePlan,referenceRoles,type ReferenceAssignment,type ReferenceRole} from '../../shared/reference-plan'
interface Entry extends ReferenceAssignment{key:string}
interface Analysis{id:string;status:string;modelId:string;analysis:{assetId:string};result:Record<string,string>|null}
const props=defineProps<{task:BusinessRecord;dirty:boolean;locked:boolean}>(),emit=defineEmits<{busy:[boolean];guarded:[boolean];apply:[BusinessRecord]}>(),auth=useAuthStore()
const draft=ref<Entry[]>([]),baseline=ref('[]'),baseVersion=ref(0),assets=ref<Asset[]>([]),choices=ref<Record<string,Analysis[]>>({}),loading=ref(0),busy=ref(false),message=ref(''),error=ref('')
const payload=()=>draft.value.map(({role,assetId,analysisId,instructions})=>({role,assetId,analysisId,instructions}))
const changed=computed(()=>JSON.stringify(payload())!==baseline.value),saved=computed(()=>(props.task.data.referencePlan??[]) as ReferenceAssignment[])
const valid=computed(()=>{try{const plan=parseReferencePlan(payload());return plan.every(r=>(props.task.data.assetIds??[]).includes(r.assetId)&&assets.value.some(a=>a.id===r.assetId&&a.available))}catch{return false}})
const canApply=computed(()=>changed.value&&valid.value&&!props.dirty&&!props.locked&&!busy.value&&!loading.value)
watch([changed,busy],()=>emit('guarded',changed.value||busy.value),{immediate:true})
let generation=0,alive=true
function reset(preserveFeedback=false){draft.value=saved.value.map(r=>({...r,key:crypto.randomUUID()}));baseline.value=JSON.stringify(payload());baseVersion.value=props.task.version;choices.value={};if(!preserveFeedback){error.value='';message.value=''}for(const row of draft.value)void loadAnalyses(row)}
async function loadAssets(){const epoch=++generation,taskId=props.task.id;const result=await Promise.all((props.task.data.assetIds??[]).map((id:string)=>api<Asset>('/assets/'+encodeURIComponent(id)).catch(()=>({id,filename:'不可用图片',available:false} as Asset))));if(alive&&epoch===generation&&taskId===props.task.id)assets.value=result}
async function loadAnalyses(row:Entry){
 if(!row.assetId)return;const assetId=row.assetId,taskId=props.task.id;loading.value++
 try{const result=await api<{items:Analysis[]}>('/image-analyses?limit=50&assetId='+encodeURIComponent(assetId));if(alive&&props.task.id===taskId&&row.assetId===assetId&&draft.value.some(r=>r.key===row.key))choices.value[row.key]=result.items.filter(r=>r.status==='succeeded'&&r.analysis.assetId===assetId)}catch(e){if(alive)error.value=e instanceof Error?e.message:'分析记录读取失败'}finally{loading.value--}
}
watch(()=>[props.task.id,JSON.stringify(props.task.data.referencePlan??[]),JSON.stringify(props.task.data.assetIds??[]),props.task.version],(_next,previous)=>{
 const newTask=props.task.id!==previous?.[0]
 if(newTask||!changed.value)reset(!newTask&&JSON.stringify(saved.value)===baseline.value)
 else if(JSON.stringify(saved.value)===baseline.value)baseVersion.value=props.task.version
 else error.value='服务器参考分工已改变，当前修改已保留；请放弃本地分工修改后核对'
 if(newTask||JSON.stringify(props.task.data.assetIds??[])!==previous?.[2])void loadAssets()
},{immediate:true})
function add(){if(props.locked||busy.value||draft.value.length>=3)return;const role=(Object.keys(referenceRoles) as ReferenceRole[]).find(key=>!draft.value.some(r=>r.role===key));if(role)draft.value.push({key:crypto.randomUUID(),role,assetId:'',analysisId:'',instructions:''})}
function sourceChanged(row:Entry){row.analysisId='';choices.value[row.key]=[];void loadAnalyses(row)}
function discard(){if(props.locked||busy.value)return;reset();message.value='已放弃参考分工修改，已保存任务保持不变'}
async function submit(clear=false){
 if(props.dirty||props.locked||busy.value||loading.value||clear&&changed.value||!clear&&!canApply.value)return
 const taskId=props.task.id,expectedVersion=clear?props.task.version:baseVersion.value,references=clear?[]:parseReferencePlan(payload());busy.value=true;emit('busy',true);error.value='';message.value=''
 try{const updated=await api<BusinessRecord>('/reference-plans/tasks/'+encodeURIComponent(taskId),{method:'POST',csrf:auth.csrfToken,body:{expectedVersion,references}});if(!alive||props.task.id!==taskId)return;draft.value=(updated.data.referencePlan??[]).map((r:ReferenceAssignment)=>({...r,key:crypto.randomUUID()}));baseline.value=JSON.stringify(payload());baseVersion.value=updated.version;emit('apply',updated);message.value=clear?'已清空参考分工，原有图文保留':'已采用参考分工，原有图文与图片保留';for(const row of draft.value)void loadAnalyses(row)}catch(e){if(alive)error.value=e instanceof Error?e.message:'参考分工保存未确认，请核对服务器任务，不会调用模型'}finally{busy.value=false;emit('busy',false)}
}
function unload(event:BeforeUnloadEvent){if(changed.value||busy.value){event.preventDefault();event.returnValue=''}}
onMounted(()=>window.addEventListener('beforeunload',unload));onBeforeUnmount(()=>{alive=false;generation++;window.removeEventListener('beforeunload',unload);emit('guarded',false)})
</script>
<template><section class="record-editor glass-panel reference-plan-editor" aria-label="多参考分工规划"><h2>多参考分工规划</h2><p class="data-help">将不同私有图片分别用于构图灵感、商品外观和模特/穿搭，每类最多一张，共最多3张。先完成独立识图，再明确选择对应成功分析；本步骤不调用模型、不产生供应商费用。</p><p class="data-help">分工用于后续视觉规划，已确认商品事实优先，识图推测不是事实。本阶段传递分析分工，实际出图仍使用原先明确选中的一张图片，不表示多图图像融合。</p><p v-if="saved.length&&task.data.referenceAnalysisId" class="data-help">当前多参考分工优先，原单图分析引用保留但暂停使用；若改用单图分析，请先清空分工再核对。</p><p v-if="dirty" class="data-help">当前任务文字或图片有未保存修改，请先保存草稿再采用分工；本地分工修改会保留。</p><p v-if="changed" class="data-help">参考分工有未保存修改，请采用或放弃后切换任务/离开。</p><fieldset :disabled="locked||busy"><div v-for="(row,index) in draft" :key="row.key" class="reference-plan-row"><h3>参考分工 {{index+1}}</h3><label>用途<select v-model="row.role" :aria-label="'分工 '+(index+1)+' 角色'"><option v-for="(label,role) in referenceRoles" :key="role" :value="role" :disabled="draft.some(r=>r.key!==row.key&&r.role===role)">{{label}}</option></select></label><label>私有图片<select v-model="row.assetId" :aria-label="'分工 '+(index+1)+' 图片'" @change="sourceChanged(row)"><option value="">请明确选择一张图片</option><option v-if="row.assetId&&!assets.some(a=>a.id===row.assetId)" :value="row.assetId" disabled>来源图片已移除</option><option v-for="asset in assets" :key="asset.id" :value="asset.id" :disabled="!asset.available||draft.some(r=>r.key!==row.key&&r.assetId===asset.id)">{{asset.filename}}{{asset.available?'':'（已过期或不可用）'}}</option></select></label><DisplayPreview v-if="assets.some(a=>a.id===row.assetId&&a.available)" :src="previewUrl(imageUrl(row.assetId))" alt="本项私有参考图"/><label>对应成功分析<select v-model="row.analysisId" :aria-label="'分工 '+(index+1)+' 分析'" :disabled="!row.assetId"><option value="">请选择分析；没有时先独立识图</option><option v-if="row.analysisId&&!(choices[row.key]??[]).some(r=>r.id===row.analysisId)" :value="row.analysisId">已保存分析 {{row.analysisId}}</option><option v-for="run in choices[row.key]??[]" :key="run.id" :value="run.id">{{modelTitle(run.modelId)}} · {{run.id}}</option></select></label><button type="button" class="text-button" :aria-label="'刷新分工 '+(index+1)+' 分析'" :disabled="!row.assetId||!!loading" @click="loadAnalyses(row)">刷新成功分析</button><label>补充要求<textarea v-model="row.instructions" :aria-label="'分工 '+(index+1)+' 补充要求'" rows="2" placeholder="只说明这张图承担的视觉参考要求，不填写未确认的商品事实"/><small>{{Array.from(row.instructions).length}} / 500 字符</small></label><p v-if="Array.from(row.instructions).length>500" class="data-error" role="alert">补充要求超过500字符，请精简后采用；当前输入已保留。</p><button type="button" class="text-button" @click="draft=draft.filter(r=>r.key!==row.key)">移除此项分工</button></div><div class="data-actions"><button type="button" class="secondary-button" :disabled="draft.length>=3" @click="add">添加参考分工</button><button type="button" class="primary" :disabled="!canApply" @click="submit()">采用参考分工</button><button v-if="changed" type="button" class="secondary-button" @click="discard">放弃参考分工修改</button><button v-if="saved.length" type="button" class="secondary-button" :disabled="changed||dirty||!!loading" @click="submit(true)">清空已采用分工</button></div></fieldset><p v-if="message" role="status" data-testid="reference-plan-message" class="data-success">{{message}}</p><p v-if="error" role="alert" data-testid="reference-plan-error" class="data-error">{{error}}</p></section></template>

<script setup lang="ts">
import {confirmAction,discardChanges} from '../../services/decision'
import ApiBudget from './ApiBudget.vue'
import EndpointFields from './EndpointFields.vue'
import ModelSetupDialog from './ModelSetupDialog.vue'
import CallHistory from './CallHistory.vue'
import StudioIcon from '../../components/StudioIcon.vue'
import {modelGroups,modelGroup,canBind,groupForPurpose,type ModelGroup} from '../../../../shared/model-groups'
import {allowedModel} from '../../../../shared/model-limits'
import {imageProfileLabel} from '../../../shared/image-settings'
import {computed,onMounted,onBeforeUnmount,ref} from 'vue'
import {onBeforeRouteLeave} from 'vue-router'
import {useNetworkMode} from '../../services/community'
const networkMode=useNetworkMode()
import {api} from '../../services/auth'
import {useAuthStore} from '../../stores/auth'
import {providerStatus,providerModels,providerHistory,type ProviderHistoryItem,endpointDraft,credentialBody,addEndpoint,capabilityLabel,capabilityStatus,type ProviderStatus,type ProviderModel} from '../../services/providers'
import ProviderProbePanel from '../../components/ProviderProbePanel.vue'
const auth=useAuthStore(),status=ref<ProviderStatus>(),models=ref<ProviderModel[]>([]),allModels=ref<ProviderModel[]>([]),endpoint=ref(endpointDraft()),busy=ref(false),probing=ref(false),loading=ref(true),error=ref(''),message=ref(''),draftMapping=ref<Record<string,string[]>>({}),mappingDirty=ref(new Set<string>()),revision:Record<string,number>={},purpose=ref<ModelGroup>("text"),filter=ref(""),controller=new AbortController()
const groupKeys=['text','images','video'] as const
const dialog=ref<{model?:ProviderModel;group:ModelGroup}>(),historyVersion=ref(0)
const endpointChanged=computed(()=>endpoint.value.name||endpoint.value.key||endpoint.value.auth!=='bearer'||endpoint.value.baseUrl!==endpointDraft().baseUrl||endpoint.value.mediaHosts.length)
const selectedId=ref(''),adding=ref(false),createToken=ref(crypto.randomUUID())
const refreshing=ref(false),loadController=ref<AbortController>(),inputDirty=computed(()=>!!(dialog.value||editing.value||adding.value||(!status.value?.credential.configured&&endpointChanged.value))),locked=computed(()=>busy.value||refreshing.value||inputDirty.value)
const creating=computed(()=>adding.value||!status.value?.credential.configured)
const credentials=computed(()=>status.value?.credentials??(status.value?.credential.id?[status.value.credential]:[]))
let loadGeneration=0
const needsSync=ref(new Set<ModelGroup>())
const hints:Record<ModelGroup,string>={
 text:'共用于文案生成和识图分析，可跨密钥多选。',
 images:'共用于图片生成和参考图编辑，可跨密钥多选。',
 video:'用于 Live 图、批量转 Live 和无限画布。视频接口需先配置协议与能力。'
}
const groupByModel=computed(()=>{
 const groups=new Map<string,ModelGroup>()
 for(const m of allModels.value){
  const group=m.options?groupForPurpose(m.options.purposes[0]):modelGroup(m)
  if(group)groups.set(modelValue(m),group)
 }
 for(const g of groupKeys)for(const id of draftMapping.value[g]??[]){
  if(!groups.has(id))groups.set(id,g)
 }
 return groups
})
const unclassified=computed(()=>allModels.value.filter(m=>!groupByModel.value.has(modelValue(m))&&bindable(m,purpose.value)))
function assignUnknown(event:Event){
 const el=event.target as HTMLSelectElement,id=el.value
 if(!id||selected.value.size>=100)return
 draftMapping.value[purpose.value].push(id)
 el.value='';filter.value='';selectedOnly.value=true;visibleCount.value=100;markDirty()
}
const selectedOnly=ref(false),visibleCount=ref(100),editing=ref(false)
const details=ref<ProviderHistoryItem[]>([]),detailLoading=ref(false),detailError=ref(false)
async function recentDetails(){
 if(detailLoading.value)return
 detailLoading.value=true;detailError.value=false
 try{details.value=(await providerHistory(controller.signal)).items}
 catch{detailError.value=true}
 finally{detailLoading.value=false}
}
const connection=computed(()=>{
 const key=status.value?.credential
 if(!key?.configured)return '未配置'
 return key.status==='connected'?'连接正常':key.status==='failed'?'连接失败':'待测试'
})
function restricted(m:ProviderModel){
 if(m.enabled===false)return '已禁用'
 if(m.directoryOnly)return '需配置协议'
 const current=modelGroups[purpose.value].purposes
 const supported=current.filter(p=>canBind(m,p))
 if(!supported.length)return '需配置能力'
 if(supported.length!==current.length)return '仅'+capabilityLabel[supported[0]]
 if(!status.value?.mappings.some(x=>x.modelId===m.id))return ''
 const limits=status.value.modelLimits??{}
 const uses=supported.map(p=>({label:capabilityLabel[p],ok:allowedModel(limits,p,m.id)}))
 if(purpose.value==='text')uses.push({label:'热门标题',ok:allowedModel(limits,'text',m.id,true)})
 const blocked=uses.filter(use=>!use.ok)
 return blocked.length===0?'':blocked.length===uses.length?'后台未开放':blocked.map(use=>use.label).join('、')+'受限'
}

function scopeId(id:string){return id||undefined}
function bindable(model:ProviderModel,group:ModelGroup){return modelGroups[group].purposes.some(p=>canBind(model,p))}
function modelValue(model:ProviderModel){return model.credentialVersion===undefined?model.id:JSON.stringify([model.credentialVersion,model.id])}
function modelLabel(model:ProviderModel){return model.name+(model.keyName||model.keyLast4?' · '+(model.keyName??'API Key')+' · '+(model.keyLast4??'无末四位'):'')}
async function load(){
 const generation=++loadGeneration,identity=selectedId.value,scope=scopeId(identity);loadController.value?.abort();const active=new AbortController();loadController.value=active;refreshing.value=true
 try{
 historyVersion.value++
 const [next,list]=await Promise.all([providerStatus(active.signal,scope),providerModels(active.signal)])
 if(generation!==loadGeneration||identity!==selectedId.value||controller.signal.aborted)return
 const current=next.credential.configured?next.credential:next.credentials?.find(credential=>credential.configured)??next.credential
 status.value={...next,credential:current};if(models.value[0]?.credentialId!==current.id){directoryQuery.value='';directoryLimit.value=60}
 selectedId.value=current.id??'';allModels.value=list.items;models.value=allModels.value.filter(m=>!m.credentialId||m.credentialId===current.id)
 const indexed=new Map(list.items.map(m=>[modelValue(m),m]))
 for(const group of groupKeys)if(!mappingDirty.value.has(group)){
  const purposes=modelGroups[group].purposes
  const existing=purposes.map(p=>{
   const saved=next.mappings.filter(m=>m.purpose===p)
   revision[p]=next.bindingVersions?.[p]??saved[0]?.version??0
   return saved.map(m=>indexed.get(JSON.stringify([m.credentialVersion,m.modelId]))??indexed.get(m.modelId))
    .filter((m):m is ProviderModel=>!!m&&canBind(m,p)&&(!!m.options||!modelGroup(m)||modelGroup(m)===group)).map(modelValue)
  })
  const merged=[...new Set(existing.flat())]
  draftMapping.value[group]=merged
  const split=purposes.some((p,i)=>JSON.stringify(existing[i])!==JSON.stringify(merged.filter(id=>canBind(indexed.get(id)!,p))))
  if(split)needsSync.value.add(group)
  else needsSync.value.delete(group)
 }
 }finally{if(generation===loadGeneration)refreshing.value=false}
}
function report(e:unknown){if(e instanceof Error&&e.name==='AbortError')return;error.value=e instanceof Error?e.message:'设置未完成，请刷新后重试'}
async function act(action:()=>Promise<unknown>,success:string){if(busy.value||probing.value||refreshing.value)return;busy.value=true;error.value='';message.value='';try{await action();await load();message.value=success}catch(e){report(e)}finally{busy.value=false}}
async function switchKey(event:Event){const input=event.target as HTMLSelectElement,id=input.value,previous=selectedId.value;if(locked.value||probing.value){input.value=previous;return}selectedId.value=id;editing.value=false;error.value='';message.value='';try{await load()}catch(e){selectedId.value=previous;report(e)}}
function beginKey(replace=false){
 editing.value=replace;adding.value=!replace
 endpoint.value=endpointDraft(replace?status.value?.credential:undefined)
}
async function saveKey(){
 const credential=status.value?.credential
 if(!credential?.id||!editing.value)return
 await act(async()=>{
  await api('/providers/openai/credential',{method:'PUT',csrf:auth.csrfToken,body:{...credentialBody(endpoint.value),credentialId:credential.id,expectedVersion:credential.version}})
  resetInputs()
 },'已更换接口配置，请重新确认模型与用途。')
}
async function addKey(){
 await act(async()=>{
  const result=await addEndpoint(endpoint.value,createToken.value,auth.csrfToken)
  selectedId.value=result.credential.id??'';status.value=result
  resetInputs()
 },'接口已保存。可直接添加模型，也可以联网获取模型列表。')
}
const editBlocked=computed(()=>locked.value||probing.value||mappingDirty.value.size>0)
function openModel(model?:ProviderModel){
 if(editBlocked.value)return
 dialog.value={model,group:model&&groupByModel.value.get(modelValue(model))||purpose.value}
}
function closeDialog(id?:string){
 dialog.value=undefined
 if(id){selectedId.value=id;void load().catch(report)}
}
function savedModel(group:ModelGroup,id:string){
 dialog.value=undefined
 selectedId.value=id
 switchPurpose(group)
 void act(async()=>{},'模型已保存，个人接口费用以服务商账单为准。')
}
async function changeModel(model:ProviderModel,remove=false){
 if(editBlocked.value||!model.options)return
 if(remove&&!await confirmAction('删除模型？','将移除「'+model.name+'」及其用途绑定，保留接口和历史作品。','确认删除','danger'))return
 const {credentialId,credentialVersion,id:modelId}=model
 await act(()=>api('/providers/openai/models/manual',{method:remove?'DELETE':'PUT',csrf:auth.csrfToken,body:{
  credentialId,credentialVersion,modelId,...(remove?{}:{previousId:modelId,name:model.name,options:model.options,enabled:model.enabled===false,makeDefault:false})
 }}),remove?'模型已删除。':model.enabled===false?'模型已启用并绑定。':'模型已禁用。')
}
async function removeKey(){if(!status.value?.credential.configured||inputDirty.value||!await confirmAction('删除 API Key？','该 Key 下的模型、验证和用途绑定将一并移除。','确认删除','danger'))return;const credentialId=status.value.credential.id,expectedVersion=status.value.credential.version;await act(async()=>{await api('/providers/openai/credential',{method:'DELETE',csrf:auth.csrfToken,body:{...(credentialId?{credentialId}:{}),expectedVersion}});selectedId.value='';status.value=undefined},'API Key已删除，仅该Key的旧模型验证和用途映射已清除')}
const directoryPanel=ref<HTMLDetailsElement>()
const directoryQuery=ref(''),directoryLimit=ref(60)
const directoryItems=computed(()=>{
 const q=directoryQuery.value.trim().toLowerCase()
 return q?models.value.filter(m=>(m.id+' '+m.name).toLowerCase().includes(q)):models.value
})
function showDirectory(query=''){
 directoryQuery.value=query
 directoryLimit.value=60
 if(!directoryPanel.value)return
 directoryPanel.value.open=true
 directoryPanel.value.scrollIntoView({block:'start'})
 directoryPanel.value.querySelector('input')?.focus({preventScroll:true})
}
function entryType(m:ProviderModel){
 const group=modelGroup(m)
 return (group?modelGroups[group].label:'未分类')+(m.directoryOnly?' · 暂未适配':'')
}
const selected=computed(()=>new Set(draftMapping.value[purpose.value]??[]))
const choices=computed(()=>{
 const p=purpose.value,query=filter.value.trim().toLowerCase()
 const bound=new Set(status.value?.mappings.filter(m=>groupForPurpose(m.purpose)===p).map(m=>JSON.stringify([m.credentialVersion,m.modelId])))
 const pinned:ProviderModel[]=[],rest:ProviderModel[]=[]
 for(const model of allModels.value){
  if(groupByModel.value.get(modelValue(model))!==p||(!model.options&&!model.directoryOnly&&!bindable(model,p))||selectedOnly.value&&!selected.value.has(modelValue(model)))continue
  if(query&&!(modelLabel(model)+' '+model.id).toLowerCase().includes(query))continue
  ;(bound.has(modelValue(model))?pinned:rest).push(model)
 }
 return [...pinned,...rest]
})
function switchPurpose(p:ModelGroup){
 purpose.value=p;filter.value='';selectedOnly.value=false;visibleCount.value=100;message.value=''
}
function markDirty(){mappingDirty.value.add(purpose.value);message.value=''}
function discardPurpose(){
 mappingDirty.value.delete(purpose.value)
 void load().catch(report)
}
function makeDefault(id:string){
 draftMapping.value[purpose.value]=[id,...draftMapping.value[purpose.value].filter(v=>v!==id)]
 markDirty()
}
async function mapping(p:ModelGroup){
 if(!status.value||inputDirty.value)return
 const models=draftMapping.value[p].map(id=>allModels.value.find(m=>modelValue(m)===id)).map(m=>({modelId:m?.id,credentialVersion:m?.credentialVersion??status.value!.credential.version}))
 if(models.some(m=>!m.modelId)){error.value='模型列表已变更，请刷新后重新选择';return}
 await act(async()=>{
  await api('/providers/openai/model-bindings',{method:'PUT',csrf:auth.csrfToken,body:{group:p,models,expectedVersions:Object.fromEntries(modelGroups[p].purposes.map(key=>[key,revision[key]]))}})
  mappingDirty.value.delete(p)
 },'模型用途已保存')
}
function resetInputs(){endpoint.value=endpointDraft();adding.value=false;editing.value=false;createToken.value=crypto.randomUUID()}
function discardInputs(){if(!busy.value&&!probing.value&&!refreshing.value)resetInputs()}
function currentAction(path:string,success:string){if(locked.value||probing.value||!status.value?.credential.configured)return;const credentialId=status.value.credential.id;return act(()=>api('/providers/openai/'+path,{method:'POST',csrf:auth.csrfToken,body:credentialId?{credentialId}:{}}),success)}
onMounted(async()=>{try{await load()}catch(e){report(e)}finally{loading.value=false}})
onBeforeUnmount(()=>{controller.abort();loadController.value?.abort();loadGeneration++;endpoint.value.key=''})
onBeforeRouteLeave(async()=>!busy.value&&!probing.value&&!inputDirty.value&&(!mappingDirty.value.size||await discardChanges('当前模型用途绑定还没有保存。')))
</script>

<template>
 <section class="model-hub">
  <header class="hub-heading">
   <div><h1>API 与模型</h1><p>文字、图片、视频可独立使用个人接口。手动添加无需联网，获取列表和测试连接会访问指定接口，实际调用费用由服务商收取。</p></div>
   <button class="quiet" :disabled="locked||probing" @click="act(async()=>{},'设置已刷新')">
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><path d="M20 11a8 8 0 1 0-1.3 5M20 4v7h-7"/></svg>刷新设置
   </button>
  </header>
  <p v-if="networkMode!=='online'" class="notice" role="status">{{networkMode==='offline'?'当前为离线模式，可配置接口、模型和调用上限。测试连接、获取目录和模型生成需要启动服务时启用 COMMUNITY_ONLINE=1。':'尚未确认本机联网状态，联网操作暂不可用。'}}</p>
  <ApiBudget :key="auth.identityEpoch"/>
  <p v-if="loading" class="notice">正在读取设置…</p>
  <p v-if="error" role="alert" class="notice warning">{{error}}</p>
  <p v-if="message" role="status" class="notice">{{message}}</p>
  <template v-if="status">
   <ModelSetupDialog v-if="dialog" :key="auth.identityEpoch" :initial-id="selectedId" :credentials="credentials" :group="dialog.group" :model="dialog.model" :models="allModels" @saved="savedModel" @close="closeDialog"/>
   <div class="hub-grid">
    <aside class="key-stack">
     <section class="hub-card key-card">
      <header class="provider-art">
       <svg class="stack-art" viewBox="0 0 180 138" fill="none" aria-hidden="true">
        <defs><linearGradient id="slab" x1="0" y1="0" x2="1" y2="1"><stop stop-color="#fff"/><stop offset=".5" stop-color="#c7b8ff"/><stop offset="1" stop-color="#8063ed"/></linearGradient></defs>
        <g v-for="i in 3" :key="i" :transform="'translate(0,'+(3-i)*19+')'" :opacity="i*.26+.2">
         <path d="M21 49Q16 46 21 43L83 10Q90 6 97 10L159 43Q164 46 159 49L97 83Q90 87 83 83Z" fill="url(#slab)" stroke="#f0eaff" stroke-width="1.5"/>
         <path d="M21 49L83 83Q90 87 97 83L159 49V55L97 89Q90 93 83 89L21 55Z" fill="#8e7edb" stroke="#ded6ff" stroke-width=".8"/>
        </g>
       </svg>
       <span v-if="adding" class="health">新增密钥</span>
       <span v-else class="health" :class="{ok:connection==='连接正常',failed:connection==='连接失败'}"><i/>{{connection}}</span>
       <h2>个人 API</h2>
       <span v-if="!adding" class="key-totals">{{credentials.length}} 个接口 <b>·</b> {{allModels.length}} 个模型</span>
      </header>
      <div class="key-body">
       <div class="line"><h3>接口管理</h3><button v-if="status.credential.configured" class="link" :disabled="locked||probing||credentials.length>=20||!status.encryptionReady" aria-label="新增 API Key" @click="beginKey()">＋ 新增</button></div>
       <select :value="selectedId" aria-label="选择 API Key" :disabled="locked||probing||!credentials.length" @change="switchKey">
        <option v-if="!credentials.length" value="">尚未配置 API Key</option>
        <option v-for="credential in credentials" :key="credential.id" :value="credential.id">{{credential.name??'个人接口'}} · {{credential.auth==='none'?'无需密钥':'•••• '+(credential.last4??'')}} · #{{credential.version}}</option>
       </select>
       <p v-if="!status.encryptionReady" class="warning">服务端加密尚未配置，请联系管理员。</p>
       <form v-if="creating||editing" @submit.prevent="editing?saveKey():addKey()">
        <fieldset :disabled="busy||probing||refreshing||!status.encryptionReady">
         <legend>{{editing?'更换接口与密钥':'添加独立接口'}}</legend>
         <EndpointFields :key="String(editing)+'-'+createToken" v-model="endpoint" :replace="editing"/>
         <small v-if="editing" class="warning">保存后会替换当前接口及密钥，并清除原模型和用途绑定。保留旧配置请改为新增接口。</small>
         <button class="primary">{{editing?'保存 API Key':'添加 API Key'}}</button>
        </fieldset>
       </form>
       <template v-if="inputDirty&&!dialog">
        <p class="data-help">有尚未保存的输入，请先保存或放弃输入。</p>
        <button class="secondary-button" :disabled="busy||probing||refreshing" @click="discardInputs">放弃未保存输入</button>
       </template>
       <template v-if="status.credential.configured&&!adding&&!editing">
        <div class="key-buttons">
         <button class="quiet" :disabled="networkMode!=='online'||locked||probing" @click="currentAction('test','连接通过，已更新当前Key模型列表')">测试连接</button>
         <button class="accent" :disabled="networkMode!=='online'||locked||probing" @click="currentAction('models/refresh','当前Key模型列表已更新，可以设置用途')">获取模型列表</button>
        </div>
        <div v-if="!editing" class="key-links">
         <button type="button" class="link" @click="showDirectory()">全部模型（{{models.length}}）</button>
         <button class="link" :disabled="locked||probing" @click="beginKey(true)">更换密钥</button>
         <button class="link danger" aria-label="删除 API Key" :disabled="locked||probing" @click="removeKey">删除密钥</button>
        </div>
       </template>
       <div v-if="!creating&&!editing" class="base-url">
        <small>当前接口 · {{status.credential.auth||'bearer'}}</small><span>{{status.credential.baseUrl||status.baseUrl}}</span>
        <small>测试连接只读取模型目录。若接口没有目录，请手动添加模型。</small>
       </div>
      </div>
     </section>
     <p class="key-note">密钥加密存储，仅显示末四位。每个账号最多保存 20 个密钥。已保存的接口可以跨用途复用。</p>
     <RouterLink v-if="auth.user?.role==='admin'" to="/admin/models">管理创作模型限制 →</RouterLink>
    </aside>

    <section class="hub-card binding-box" v-if="draftMapping[purpose]">
     <header><div class="line"><h2>模型与用途</h2><button class="accent" :disabled="editBlocked||!status.encryptionReady" @click="openModel()">＋ 添加模型</button></div>
      <p>{{hints[purpose]}} 首个选中项为默认。手动模型自动绑定，调整勾选或顺序后请保存用途。</p>
     </header>
     <nav aria-label="模型用途"><button v-for="p in groupKeys" :key="p" :aria-pressed="purpose===p" @click="switchPurpose(p)">
      <StudioIcon :name="modelGroups[p].icon"/><span>{{modelGroups[p].label}} <b>{{draftMapping[p]?.length}}</b></span><i v-if="mappingDirty.has(p)" title="未保存"/>
     </button></nav>
     <div v-if="auth.user?.role==='admin'" class="binding-flow">
      <span v-for="p in modelGroups[purpose].purposes" :key="p">{{capabilityLabel[p]}} · {{status?.mappings.find(m=>m.purpose===p)?.modelId||'暂无绑定'}}
      </span>
     </div>
     <div class="filter-row">
      <label><StudioIcon name="search"/><input v-model="filter" type="search" placeholder="搜索模型名称、ID 或 Key 名称" aria-label="筛选绑定模型" @input="visibleCount=100"></label>
      <button :aria-pressed="selectedOnly" @click="selectedOnly=!selectedOnly;visibleCount=100">仅看已选 <b>{{selected.size}}</b></button>
     </div>
     <p v-if="mappingDirty.size" class="warning">请先保存或撤销用途调整，再编辑接口与模型。</p>
     <p v-if="needsSync.has(purpose)" class="warning">原有两项绑定不同，已合并展示。保存后两项将共用所选模型及默认顺序。</p>
     <p v-if="selected.size>100" class="warning">每组最多保存 100 个，请取消部分选择。</p>
     <div class="binding-options" :key="purpose"  :aria-label="modelGroups[purpose].label+'模型列表'">
      <article v-for="m in choices.slice(0,visibleCount)" :key="modelValue(m)" :class="{checked:selected.has(modelValue(m))}">
       <input v-model="draftMapping[purpose]" type="checkbox" :aria-label="'绑定 '+modelLabel(m)" :value="modelValue(m)" :disabled="m.enabled===false||m.directoryOnly||!bindable(m,purpose)||locked||probing||selected.size>=100&&!selected.has(modelValue(m))" @change="markDirty">
       <span class="model-name"><strong>{{m.name||m.id}}</strong><small v-if="m.name&&m.name!==m.id">{{m.id}}</small><small v-if="m.options">{{m.options.purposes.map(p=>capabilityLabel[p]).join(' · ')}}{{m.options.maxImages?' · 最多 '+m.options.maxImages+' 张参考图':''}}<template v-if="purpose==='video'"> · {{m.options.seconds.join('/')}} 秒 · {{m.options.qualities.join('/')||'沿用'}}</template></small></span>
       <small class="model-key">{{m.keyName??'默认 Key'}} · #{{m.credentialVersion}}<span v-if="m.keyLast4"> · {{m.keyLast4}}</span></small>
       <span class="model-action">
        <b v-if="draftMapping[purpose][0]===modelValue(m)">★ 默认</b>
        <button v-else-if="selected.has(modelValue(m))" class="link" :disabled="locked||probing" @click.prevent="makeDefault(modelValue(m))">设为默认</button>
        <small v-if="restricted(m)">{{restricted(m)}}</small>
       </span>
       <div class="model-tools">
        <button class="link" :disabled="editBlocked" @click="openModel(m)">{{m.options?'编辑':'配置能力'}}</button>
        <template v-if="m.options">
         <button class="link" :disabled="editBlocked" @click="changeModel(m)">{{m.enabled===false?'启用':'禁用'}}</button>
         <button class="link danger" :disabled="editBlocked" @click="changeModel(m,true)">删除</button>
        </template>
       </div>
      </article>
      <button v-if="choices.length>visibleCount" class="link more" @click="visibleCount+=50">加载更多模型</button>
      <div v-if="!choices.length" class="empty">
       <StudioIcon name="layers"/>
       <button type="button" class="link" @click="showDirectory(filter)">在当前 Key 的全部模型中查找</button>
       <strong>{{filter?'没有匹配的模型':selectedOnly?'当前用途尚未选择模型':'还没有可绑定的模型'}}</strong>
       <button v-if="filter||selectedOnly" class="link" @click="switchPurpose(purpose)">查看全部模型</button>
       <p v-else>{{status.credential.configured?'点击「添加模型」填写模型名称，或获取接口目录。':'点击「添加模型」填写 API 地址、密钥和模型名称。'}}</p>
      </div>
     </div>
     <label v-if="unclassified.length" class="unknown-pick">未分类模型
      <select aria-label="添加未分类模型到当前组" :disabled="locked||probing||selected.size>=100" @change="assignUnknown">
       <option value="">选择模型加入「{{modelGroups[purpose].label}}」</option>
       <option v-for="m in unclassified" :key="modelValue(m)" :value="modelValue(m)">{{modelLabel(m)}}</option>
      </select>
     </label>
     <footer>
      <span>已选 <strong>{{selected.size}}</strong> / 100 <small v-if="mappingDirty.has(purpose)">{{selected.size?'· 未保存':'· 保存后将解除当前用途全部绑定'}}</small></span>
      <button v-if="mappingDirty.has(purpose)" class="link" :disabled="locked||probing" @click="discardPurpose">撤销更改</button>
      <button class="accent" :disabled="locked||probing||selected.size>100||(!mappingDirty.has(purpose)&&!needsSync.has(purpose))" @click="mapping(purpose)">保存{{modelGroups[purpose].label}}用途</button>
     </footer>
    </section>
   </div>
   <details ref="directoryPanel" class="hub-card drawer model-directory">
    <summary><StudioIcon name="layers"/>当前 Key 的模型清单 <small>{{models.length}} 个模型</small></summary>
    <p v-if="!models.length">可手动添加模型，无需获取模型列表。</p>
    <div v-if="models.length" class="filter-row">
     <label><StudioIcon name="search"/><input v-model="directoryQuery" type="search" aria-label="搜索全部模型" placeholder="搜索名称或 ID，包含未分类和未适配型号" @input="directoryLimit=60"></label>
     <small>{{directoryItems.length}} / {{models.length}}</small>
    </div>
    <p v-if="models.length" class="data-help">这里列出当前 Key 返回的所有型号。暂未适配的型号仅供查看，获取列表不会自动绑定或发布。</p>
    <p v-if="models.length&&!directoryItems.length">当前 Key 没有匹配的模型。</p>
    <div class="provider-model-list"><article v-for="model in directoryItems.slice(0,directoryLimit)" :key="model.id"><h3>{{model.name}}</h3><b>{{entryType(model)}}</b> <button class="link" :disabled="editBlocked" @click="openModel(model)">{{model.options?'编辑模型':'配置能力'}}</button><small>{{model.id}} · {{model.options?'个人配置':model.source==='catalog'?'管理员候选（需当前 Key 验证）':'接口目录'}}</small><div v-if="!model.directoryOnly" class="capability-badges"><span v-for="purpose in ['vision','text','image_generation','image_edit']" :key="purpose">{{capabilityLabel[purpose]}}：{{capabilityStatus[model.capabilities[purpose]?.status??'unverified']}}</span></div><small v-for="purpose in (!model.directoryOnly&&modelGroup(model)==='images'?['image_generation','image_edit']:[])" :key="purpose">{{capabilityLabel[purpose]}}组合验证：{{Object.entries(model.capabilities[purpose]?.profiles??{}).map(([key,value])=>imageProfileLabel(key,purpose)+' '+capabilityStatus[value.status]).join('；')||(model.capabilities[purpose]?.status==='verified'?'旧版1:1单图验证，其余待探测':'尚无通过的图片组合探测')}}</small></article></div>
    <button v-if="directoryItems.length>directoryLimit" type="button" class="link more" @click="directoryLimit+=60">继续显示模型（剩余 {{directoryItems.length-directoryLimit}}）</button>
   </details>
   <details v-if="networkMode==='online'&&status.credential.configured" class="hub-card drawer record-editor">
    <summary><StudioIcon name="chart"/><span>能力诊断（可选）</span><small>仅测试当前 Key</small></summary>
    <p>运行诊断可能消耗 API 额度，仅在需要排查时使用。</p>
    <ProviderProbePanel :key="status.credential.id??'default'" :last4="status.credential.last4" :credential-version="status.credential.version" :models="models" :configured="status.credential.configured" :locked="locked" @busy="probing=$event" @changed="load().catch(report)"/>
   </details>
   <CallHistory :version="historyVersion" :credentials="credentials"/>
   <details class="hub-card drawer" @toggle="($event.target as HTMLDetailsElement).open&&recentDetails()">
    <summary><StudioIcon name="history"/>最近调用诊断 <small>最近 20 条</small></summary>
    <p v-if="detailLoading">读取中…</p>
    <p v-else-if="detailError">暂时无法读取，请稍后重试。</p>
    <p v-else-if="!details.length">暂无调用记录。</p>
    <details v-for="r in details" :key="r.id">
     <summary>{{capabilityLabel[r.capability]||r.feature}} · {{r.modelId||'模型未显示'}} · {{r.createdAt?new Date(r.createdAt).toLocaleString('zh-CN'):''}}</summary>
     <p>{{r.errorMessage||r.status}}</p>
     <p>本地请求 {{r.id}}<template v-if="r.providerRequestId"> · 供应商请求 {{r.providerRequestId}}</template></p>
     <p v-if="r.usage">输入 / 输出 Token　{{r.usage.inputTokens??'未返回'}} / {{r.usage.outputTokens??'未返回'}}<template v-if="r.latencyMs!=null"> · {{r.latencyMs}} ms</template></p>
    </details>
   </details>
  </template>
 </section>
</template>

<style scoped>
.binding-flow{display:flex;flex-wrap:wrap;align-items:center;gap:8px 18px;padding:12px;background:var(--lg-raised);font-size:13px;border-radius:10px;overflow-wrap:anywhere}
.binding-flow b,.binding-flow a{color:var(--lg-accent)}
.model-hub{--ink:var(--lg-text);--muted:var(--lg-muted);--violet:var(--lg-accent);--rule:var(--lg-line);max-width:1300px;margin:0 auto;padding:16px 0 40px;display:grid;grid-template-columns:minmax(0,1fr);gap:14px;color:var(--ink);font-size:14px}
.model-hub :is(h1,h2,h3,p){margin:0}
.model-hub h1{font-size:26px;letter-spacing:-.6px}
.model-hub h2{font-size:18px}.model-hub h3{font-size:15px}
.model-hub p,.key-body small{color:var(--muted);font-size:13px;line-height:1.65}
.model-hub .icon{width:18px;height:18px;flex:none;stroke-width:1.7}
.hub-heading,.line,.key-links,.binding-box footer,.filter-row{display:flex;align-items:center;justify-content:space-between;gap:12px}
.hub-heading{margin-bottom:6px}.hub-heading p,.binding-box header p{margin-top:6px}
.hub-heading p,.key-stack .key-note{color:var(--lg-secondary)}
.hub-card,.notice{background:var(--lg-surface);border:1px solid color-mix(in srgb,var(--lg-line) 68%,transparent);border-radius:18px;box-shadow:0 4px 16px #30245107,0 1px 3px #30245105;min-width:0}
.model-hub .notice{padding:10px 16px;color:var(--lg-accent)}.model-hub .warning{color:var(--lg-danger)}
.hub-grid{display:grid;grid-template-columns:clamp(290px,29%,344px) minmax(0,1fr);gap:18px;align-items:start}
.key-stack,.key-body,.hub-grid form fieldset{display:grid;grid-template-columns:minmax(0,1fr);min-width:0;gap:14px}
.key-card{overflow:hidden}.key-stack{gap:14px}.key-body{padding:20px}
.provider-art{padding:21px 22px;background:radial-gradient(ellipse at top right,color-mix(in srgb,var(--lg-accent-fill) 40%,transparent),transparent 62%),linear-gradient(108deg,#25223c,var(--lg-accent-fill));position:relative;overflow:hidden;isolation:isolate;color:#fff}
.stack-art{width:48%;position:absolute;right:0;top:50%;transform:translateY(-50%) rotate(-7deg);z-index:-1}
.health{display:inline-flex;align-items:center;gap:6px;font-size:11px;background:color-mix(in srgb,var(--lg-surface) 11%,transparent);border:1px solid color-mix(in srgb,var(--lg-line) 12%,transparent);border-radius:15px;padding:4px 9px}
.health i{width:6px;height:6px;border-radius:50%;background:var(--lg-tint)}.health.ok i{background:var(--lg-good-fill)}.health.failed i{background:var(--lg-danger-fill)}
.provider-art h2{color:white;font-size:24px;margin:14px 0 4px}.key-totals{font-size:12px;color:var(--lg-muted)}.key-totals b{margin:0 5px}
.model-hub :is(.quiet,.accent,.link,.hub-grid .primary,.hub-grid .secondary-button,.filter-row button,.binding-box nav button){font:inherit;cursor:pointer;transition:background .15s,border-color .15s;white-space:nowrap}
.model-hub :is(.quiet,.accent,.hub-grid .primary,.hub-grid .secondary-button,.filter-row button){display:inline-flex;align-items:center;justify-content:center;gap:6px;min-width:0;width:auto;height:39px;background:var(--lg-field);color:var(--lg-secondary);padding:0 14px;border-radius:9px;border:1px solid var(--lg-line);box-shadow:none;font-size:13px;font-weight:550}
.model-hub :is(.accent,.hub-grid .primary){background:var(--lg-accent-fill);color:white;border-color:transparent}
.model-hub :is(.accent,.hub-grid .primary):hover:enabled{background:var(--lg-ice)}
.model-hub .quiet:hover:enabled,.filter-row button[aria-pressed=true]{background:var(--lg-field);color:var(--violet);border-color:var(--lg-edge)}
.model-hub .link,.key-stack a{font-size:13px;padding:0;background:none;color:var(--violet);border:0}
.model-hub .link:hover:enabled{text-decoration:underline}.model-hub .danger{color:var(--lg-danger)}
.model-hub button:disabled,.model-hub input:disabled{opacity:.52;cursor:not-allowed}
.hub-grid :is(input:not([type=checkbox]),select){width:100%;min-width:0;height:40px;padding:0 11px;border:1px solid var(--lg-line);border-radius:9px;background:var(--lg-field);font:inherit;font-size:13px;color:var(--ink);text-overflow:ellipsis}
.hub-grid :is(input,button,select):focus-visible{outline:3px solid color-mix(in srgb,var(--lg-accent) 16%,transparent);outline-offset:1px;border-color:var(--lg-accent)}
.hub-grid form fieldset{border:none;padding:0;margin:0;gap:12px}
.hub-grid form label{display:grid;gap:7px;color:var(--lg-secondary);font-size:13px}
.key-buttons{display:grid;grid-template-columns:1fr 1.15fr;gap:9px}.key-links{justify-content:center;gap:22px}
.base-url{display:grid;gap:4px;border-top:1px solid var(--rule);padding-top:12px;font-size:13px;overflow-wrap:anywhere}
.key-stack .key-note{padding:0 5px;font-size:12px}
.binding-box{padding:22px;display:grid;grid-template-columns:minmax(0,1fr);gap:18px}
.unknown-pick{display:flex;align-items:center;gap:14px;color:var(--muted);font-size:13px}.unknown-pick select{flex:1}
.bound-count{font-size:12px;color:var(--violet);background:var(--lg-raised);padding:5px 9px;border-radius:7px}
.binding-box nav{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px}
.binding-box nav button{display:flex;flex-direction:column;align-items:center;justify-content:center;gap:9px;position:relative;background:var(--lg-field);border-radius:11px;min-height:79px;border:1px solid var(--rule);color:var(--lg-secondary);padding:5px}
.binding-box nav span{font-size:13px}.binding-box nav b{font-size:12px;font-weight:500;opacity:.77;margin-left:2px}
.binding-box nav button:hover{border-color:var(--lg-accent)}
.binding-box nav button[aria-pressed=true]{background:var(--lg-field);border-color:var(--lg-accent);color:var(--lg-accent);font-weight:600}
.binding-box nav i{position:absolute;right:9px;top:9px;width:6px;height:6px;border-radius:50%;background:var(--lg-accent-fill)}
.filter-row label{flex:1;position:relative;min-width:0}.filter-row .icon{position:absolute;top:12px;left:13px;color:var(--lg-muted);width:16px;height:16px}
.filter-row label input[type=search]{padding-left:38px;background:var(--lg-field)}
.binding-options{border:1px solid var(--rule);border-radius:11px;min-height:225px;max-height:clamp(235px,calc(100vh - 542px),530px);overflow:auto;scrollbar-width:thin;scrollbar-color:#d0ccdd transparent}
.binding-options article{display:grid;align-items:center;grid-template-columns:17px minmax(0,1fr) minmax(94px,23%) 84px;gap:12px;padding:13px 16px;min-height:56px;border-bottom:1px solid var(--lg-line)}
.binding-options article:last-child{border:0}.binding-options article:hover{background:var(--lg-surface)}
.binding-options article.checked{background:var(--lg-raised)}
.binding-options input[type=checkbox]{width:16px;height:16px;margin:0;cursor:pointer;accent-color:var(--violet)}
.model-name,.model-action{display:grid;gap:3px;overflow-wrap:anywhere}
.model-name strong{font-size:14px;font-weight:550}
.binding-options small{font-size:12px;color:var(--lg-muted);overflow-wrap:anywhere}
.model-action{justify-items:end}.model-action b{background:var(--lg-tint);color:var(--lg-accent);padding:5px 8px;border-radius:7px;font-size:12px;font-weight:550}
.model-hub .more{display:block;margin:14px auto}
.empty{display:grid;justify-items:center;align-content:center;min-height:215px;gap:10px;text-align:center;padding:16px}
.empty .icon{width:38px;height:38px;color:var(--lg-accent)}
.binding-box footer{border-top:1px solid var(--rule);padding-top:16px;flex-wrap:wrap}
.binding-box footer span{font-size:13px;color:var(--muted);margin-right:auto}
.binding-box footer strong{color:var(--violet);font-size:16px}.binding-box footer .accent{min-width:132px}
.model-hub .drawer{padding:0 22px;background:color-mix(in srgb,var(--lg-surface) 93%,transparent);display:block;margin:0}
.model-directory{scroll-margin-top:86px}
.model-directory article b{color:var(--lg-accent);font-size:12px}
.model-directory article{overflow-wrap:anywhere}
.model-directory .filter-row small{white-space:nowrap;align-self:center}
.binding-options article:has(input:disabled:not(:checked)) .model-name{opacity:.7}
.model-tools{grid-column:2/-1;display:flex;gap:10px 16px;flex-wrap:wrap}
.model-hub :is(.accent,.hub-grid .primary){background:var(--lg-accent);color:var(--lg-bg,#101316)}
.model-hub :is(.accent,.hub-grid .primary):hover:enabled{background:var(--lg-accent);filter:brightness(1.08)}
.binding-box nav button{white-space:normal!important;overflow-wrap:anywhere}
.model-hub .key-links{gap:10px 16px;flex-wrap:wrap}
.hub-heading,.line{flex-wrap:wrap}
.key-body small{overflow-wrap:anywhere}
@media(max-width:470px){.model-hub .binding-options article{padding:12px 8px;grid-template-columns:16px minmax(0,1fr) 56px}.model-hub .binding-box nav button{padding:3px}}
.drawer>summary{display:flex;gap:10px;cursor:pointer;align-items:center;min-height:59px;font-size:15px;font-weight:600;list-style:none}
.drawer summary small{margin-left:auto;font-size:12px;font-weight:400;color:var(--muted)}
.drawer summary::after{content:'';width:6px;height:6px;border:solid var(--lg-edge);border-width:0 1.5px 1.5px 0;transform:rotate(45deg);margin:0 4px}
.drawer[open]>summary::after{transform:rotate(225deg)}
.drawer[open]{padding-bottom:18px}.drawer>summary .icon{color:var(--lg-accent)}
@media(min-width:921px) and (max-height:830px){
 .model-hub{padding-top:6px;gap:10px}.hub-heading{margin:0}
 .binding-box{padding:18px;gap:13px}.binding-box nav button{min-height:64px;gap:6px}
 .binding-options{max-height:clamp(205px,calc(100vh - 480px),350px)}
 .provider-art{padding:16px 20px}.provider-art h2{margin:8px 0 3px}
}
@media(max-width:1130px){.hub-grid{gap:12px;grid-template-columns:266px minmax(0,1fr)}.binding-box,.key-body{padding:15px}.binding-options article{grid-template-columns:17px minmax(0,1fr) 72px;gap:3px 10px}.model-key{grid-column:2}.model-action{grid-column:3;grid-row:1/3}.binding-options input{grid-row:1/3}.binding-box nav span{font-size:12px}.binding-box nav{gap:4px}}
@media(max-width:920px){.hub-grid{grid-template-columns:minmax(0,1fr)}.key-stack{align-items:start}.stack-art{max-width:170px}.key-note{grid-column:1/-1}.hub-heading p{display:none}}
@media(max-width:630px){.binding-box footer .accent{width:100%}.filter-row{flex-wrap:wrap}.filter-row label{flex-basis:100%}}
</style>

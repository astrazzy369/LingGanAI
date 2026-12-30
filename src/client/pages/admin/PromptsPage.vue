<script setup lang="ts">
import PromptModules from './PromptModules.vue'
import PromptSections from './PromptSections.vue'
import {general,scopeKeys,scopeModules,type Overrides} from '../../../shared/prompt-scopes'
import {computed,watch,onMounted,onBeforeUnmount,ref} from 'vue'
import {onBeforeRouteLeave,onBeforeRouteUpdate,useRoute,useRouter} from 'vue-router'
import {useAdminPanel} from '../../layouts/admin-menu'
import {api} from '../../services/auth'
import {useAuthStore} from '../../stores/auth'
import {providerModels,callOutcome,type ProviderModel,type ProviderRun} from '../../services/providers'
import ProviderRunResult from '../../components/ProviderRunResult.vue'
import PhotographyEditor from './PhotographyEditor.vue'
import ProductStrategyEditor from './ProductStrategyEditor.vue'
import {strategyFeature} from '../../../shared/product-creation'
import CopywritingPolicy from './CopywritingPolicy.vue'
interface TemplateInfo{feature:string;name:string;revision:number;activeVersionId:string|null}
interface VersionInfo{overrides?:Overrides;hasOverrides?:number;id:string;versionNumber:number;body:string;changeNote:string;publishedAt:number|null;createdAt:number;fragments:Record<string,string>}
interface Detail extends TemplateInfo{adapterRules:import('../../../shared/prompt-adapters').AdapterRules;variables:Record<string,{default:string;required:boolean;max:number}>;sections:string[];versions:VersionInfo[]}
interface CatalogEntry{modelId:string;name:string;evidenceNote:string;version:number;enabled:number}
const route=useRoute(),router=useRouter(),panel=useAdminPanel()
const linkedSubject=computed(()=>scopeKeys.includes(String(route.query.subject))?String(route.query.subject):undefined)
const auth=useAuthStore(),templates=ref<TemplateInfo[]>([]),feature=ref('copywriting'),detail=ref<Detail>(),versionId=ref(''),body=ref(''),changeNote=ref(''),variablesJson=ref('{}'),section=ref(''),models=ref<ProviderModel[]>([]),model=ref(''),catalog=ref<CatalogEntry[]>([]),candidateId=ref(''),candidateName=ref(''),evidence=ref(''),preview=ref<unknown>(),run=ref<ProviderRun>(),busy=ref(false),loading=ref(true),error=ref(''),message=ref(''),controller=new AbortController()
const adapter=ref('')
const overrides=ref<Overrides>({}),area=ref('base'),subject=ref(general)
const selectedVersion=computed(()=>detail.value?.versions.find(v=>v.id===versionId.value))
const dirty=computed(()=>!!detail.value&&(body.value!==(selectedVersion.value?.body??'')||JSON.stringify(overrides.value)!==JSON.stringify(selectedVersion.value?.overrides??{})))
watch([adapter,subject,area,body,overrides,variablesJson,section],()=>{preview.value=undefined;run.value=undefined})
async function changeVersion(event:Event){
 const el=event.target as HTMLSelectElement,id=el.value
 el.value=versionId.value
 if(dirty.value||busy.value||loading.value)return
 const v=detail.value?.versions.find(v=>v.id===id)
 if(!v?.hasOverrides||v.overrides){selectVersion(id);return}
 loading.value=true
 try{await loadDetail(id)}catch(e){report(e)}finally{loading.value=false}
}
async function navigate(id:string,mode='base'){
 if(busy.value||loading.value||dirty.value)return
 if(detail.value?.feature!==id){feature.value=id;await switchFeature()}
 if(detail.value?.feature===id){area.value=mode;subject.value=general}
}
const scope=()=>isFragment.value?{}:{area:area.value,subject:subject.value}
const sample:Record<string,string>={writingSamples:JSON.stringify(['喜欢这样的日常小物，简单又实用。']),productFacts:'示例商品，外观以参考图为准'}

const modelKey=(entry:ProviderModel)=>JSON.stringify([entry.credentialVersion,entry.id])
const selectedModel=computed(()=>models.value.find(entry=>modelKey(entry)===model.value))
const verifiedText=computed(()=>models.value.filter(m=>m.capabilities.text?.status==='verified')),isFragment=computed(()=>feature.value.startsWith('fragment:'))
function report(e:unknown){if(e instanceof Error&&e.name==='AbortError')return;error.value=e instanceof Error?e.message:'管理操作未完成，请刷新后重试'}
function selectVersion(id=versionId.value){const selected=detail.value?.versions.find(v=>v.id===id);if(selected){versionId.value=selected.id;body.value=selected.body;overrides.value=selected.overrides??{};changeNote.value=''}preview.value=undefined;run.value=undefined}
async function loadDetail(selected?:string,target=detail.value?.feature??feature.value){const next=await api<Detail>('/admin/prompts/'+encodeURIComponent(target)+(selected?'?selected='+encodeURIComponent(selected):''),{signal:controller.signal});const changed=detail.value?.feature!==next.feature;const selectedId=selected??next.activeVersionId??next.versions[0]?.id;if(!next.versions.some(v=>v.id===selectedId))throw new Error('选中版本未加载，请刷新后重试');detail.value=next;feature.value=next.feature;selectVersion(selectedId);const example=Object.fromEntries(Object.entries(next.variables).map(([key,rule])=>[key,sample[key]??(rule.required?(rule.default||'请填写已确认的'+key):rule.default)]));if(changed){area.value='base';subject.value=general;variablesJson.value=JSON.stringify(example,null,2);section.value=''}}
async function switchFeature(){if(busy.value||dirty.value){feature.value=detail.value?.feature??feature.value;return}loading.value=true;error.value='';message.value='';try{await loadDetail(undefined,feature.value)}catch(e){feature.value=detail.value?.feature??feature.value;report(e)}finally{loading.value=false}}
async function action(fn:()=>Promise<unknown>,success?:string){if(busy.value||loading.value)return;busy.value=true;error.value='';message.value='';try{await fn();if(success)message.value=success}catch(e){report(e)}finally{busy.value=false}}
function variables(){try{const data=JSON.parse(variablesJson.value);if(!data||typeof data!=='object'||Array.isArray(data))throw new Error();return data}catch{throw new Error('调试变量JSON格式不正确，请输入对象')}}
async function save(){if(!detail.value)return;await action(async()=>{const result=await api<{versionId:string}>('/admin/prompts/'+encodeURIComponent(detail.value!.feature)+'/versions',{method:'POST',csrf:auth.csrfToken,body:{body:body.value,overrides:overrides.value,changeNote:changeNote.value,expectedRevision:detail.value!.revision}});await loadDetail(result.versionId)},'草稿版本已保存，历史版本保持不变')}
async function publish(){if(!detail.value||!versionId.value||dirty.value)return;await action(async()=>{await api('/admin/prompts/'+encodeURIComponent(detail.value!.feature)+'/publish',{method:'POST',csrf:auth.csrfToken,body:{versionId:versionId.value,expectedRevision:detail.value!.revision}});await loadDetail(versionId.value)},'已发布选中版本；选择旧版本再次发布即可回滚')}
async function rollback(){if(!detail.value||!versionId.value||dirty.value)return;await action(async()=>{await api('/admin/prompts/'+encodeURIComponent(detail.value!.feature)+'/rollback',{method:'POST',csrf:auth.csrfToken,body:{versionId:versionId.value,expectedRevision:detail.value!.revision}});await loadDetail(versionId.value)},'已回滚到选中的已发布版本')}
async function showPreview(saved=false){await action(async()=>{preview.value=await api('/admin/prompts/'+encodeURIComponent(detail.value!.feature)+'/preview',{method:'POST',csrf:auth.csrfToken,body:{...scope(),...(!isFragment.value&&adapter.value?{adapter:adapter.value}:{}),...(saved?{versionId:versionId.value}:{body:body.value,...(isFragment.value?{}:{overrides:overrides.value})}),variables:variables(),...(section.value?{section:section.value}:{})}})},'预览已展开，不产生模型调用')}
async function debug(){if(dirty.value||!selectedModel.value)return;await action(async()=>{const chosen=selectedModel.value!;const value=await api<ProviderRun>('/admin/prompts/'+encodeURIComponent(detail.value!.feature)+'/test',{method:'POST',csrf:auth.csrfToken,body:{...scope(),credentialVersion:chosen.credentialVersion,modelId:chosen.id,versionId:versionId.value,variables:variables(),...(section.value?{section:section.value}:{}),idempotencyKey:crypto.randomUUID()}});run.value=value;if(value.status==='succeeded')message.value=callOutcome(value);else error.value=callOutcome(value)})}
async function loadCatalog(){catalog.value=await api<CatalogEntry[]>('/admin/model-catalog',{signal:controller.signal})}
async function register(){await action(async()=>{const existing=catalog.value.find(c=>c.modelId===candidateId.value);await api('/admin/model-catalog',{method:'POST',csrf:auth.csrfToken,body:{modelId:candidateId.value,name:candidateName.value,evidenceNote:evidence.value,expectedVersion:existing?.version??0,enabled:true}});await loadCatalog()},'候选模型已登记，请由管理员验证能力')}
async function disable(entry:CatalogEntry){await action(async()=>{await api('/admin/model-catalog',{method:'POST',csrf:auth.csrfToken,body:{expectedVersion:entry.version,enabled:false,modelId:entry.modelId,name:entry.name,evidenceNote:entry.evidenceNote}});await loadCatalog()},'候选模型已停用')}
onMounted(async()=>{try{
 if(panel.value.tab==='catalog'){await loadCatalog();return}
 if(panel.value.tab==='copy')return
 const [list,available]=await Promise.all([api<{items:TemplateInfo[]}>('/admin/prompts',{signal:controller.signal}),providerModels(controller.signal)]);templates.value=list.items;if(list.items.some(t=>t.feature===route.query.feature))feature.value=String(route.query.feature);models.value=available.items;model.value=verifiedText.value[0]?modelKey(verifiedText.value[0]):'';await loadDetail()
 const target=String(route.query.subject??''),mode=String(route.query.area??'')
 if(scopeKeys.includes(target))subject.value=target
 if(scopeModules(feature.value).includes(mode))area.value=mode
 }catch(e){report(e)}finally{loading.value=false}})
onBeforeUnmount(()=>controller.abort());function allowLeave(){if(dirty.value){error.value='正文尚未保存，请保存草稿版本或放弃未保存修改后离开';return false}return !busy.value&&!loading.value}
onBeforeRouteLeave(allowLeave)
onBeforeRouteUpdate(allowLeave)
</script>
<template><section class="data-page prompt-workshop"><header class="data-heading"><div><p class="eyebrow">PROMPT WORKSHOP</p><h1>{{panel.label}}</h1><p v-if="!panel.tab">选择创作功能，编辑通用规则或按商品类目单独设置。保存草稿后发布生效。</p></div><RouterLink class="secondary-button" to="/admin/skills">Skill 技能库 ↗</RouterLink><RouterLink class="secondary-button" to="/admin/provider-keys">供应商与模型绑定</RouterLink></header><PromptModules v-if="detail"  :templates="templates" :feature="detail.feature" :area="area" :locked="loading||busy||dirty" @select="navigate"/><p v-if="error" role="alert" class="data-error">{{error}}</p><p v-if="message" role="status" class="data-success">{{message}}</p><p v-if="loading">正在读取提示词…</p><section v-if="detail" class="record-editor glass-panel provider-section"><fieldset :disabled="busy||loading"><div class="prompt-selects"><label>提示词功能<select v-model="feature" aria-label="提示词功能" :disabled="dirty" @change="switchFeature"><option v-for="template in templates" :key="template.feature" :value="template.feature">{{template.name}}</option></select></label><label>查看版本<select :value="versionId" aria-label="查看版本" :disabled="dirty" @change="changeVersion"><option v-for="version in detail.versions" :key="version.id" :value="version.id">v{{version.versionNumber}} · {{version.id===detail.activeVersionId?'当前发布':version.publishedAt?'历史发布':'草稿'}} · {{version.changeNote}}</option></select></label></div><p class="data-help">保存、发布和回滚以当前功能的整个版本为单位，包含共用该模板的创作入口和全部类目。</p><ProductStrategyEditor :initial-subject="linkedSubject" v-if="detail.feature===strategyFeature" v-model="body" @sample="variablesJson=$event;preview=undefined"/><PhotographyEditor :initial-motion="String(route.query.motion||'')" :initial-subject="linkedSubject" v-else-if="detail.feature==='fragment:photography'" :key="versionId" v-model="body" @sample="variablesJson=$event;preview=undefined"/><PromptSections v-else-if="!isFragment" :rules="detail.adapterRules" :feature="detail.feature" v-model:adapter="adapter" :key="detail.feature+versionId" :name="feature==='copywriting'&&area==='full'?'整篇文案':feature==='copywriting'&&area==='hot'?'按标题写文案':detail.name" :area="area" :variables="Object.keys(detail.variables)" v-model:body="body" v-model:subject="subject" v-model:overrides="overrides"/><label v-else>提示词正文<textarea v-model="body" aria-label="提示词正文" rows="14" maxlength="20000" spellcheck="false" class="code-input"/></label><label>变更说明<input v-model="changeNote" aria-label="变更说明" maxlength="1000" placeholder="填写本次修改内容，例如调整项链特写的光线要求"></label><div class="data-actions"><button class="primary" :disabled="!body.trim()||!changeNote.trim()" @click="save">保存草稿版本</button><button class="secondary-button" :disabled="!versionId||dirty" @click="publish">发布选中版本</button><button v-if="detail.versions.find(v=>v.id===versionId)?.publishedAt&&versionId!==detail.activeVersionId" class="secondary-button" :disabled="dirty" @click="rollback">回滚到选中已发布版本</button></div><p v-if="dirty" class="data-help">正文有未保存修改。保存后才能发布、单次调试或切换版本。<button class="secondary-button" @click="selectVersion()">放弃未保存修改</button></p><p class="data-help">预览不调用模型。当前正文使用最新共享片段，已保存版本使用当时固定的片段。预览展示模板展开结果，实际任务另有参数与格式约束。</p><div v-if="feature!==strategyFeature&&feature!=='fragment:photography'" class="prompt-selects"><label>调试变量 JSON<textarea v-model="variablesJson" aria-label="调试变量 JSON" rows="8" spellcheck="false" class="code-input"/></label><div><label v-if="!isFragment">调试分段<select v-model="section" aria-label="调试分段"><option value="">默认执行分段</option><option v-for="name in detail.sections.filter(s=>s!=='system')" :key="name" :value="name">{{name}}</option></select></label><label>自己的已验证文本模型<select v-model="model" aria-label="提示词测试模型"><option value="">先配置并验证文本模型</option><option v-for="m in verifiedText" :key="modelKey(m)" :value="modelKey(m)">{{m.name}} · {{m.keyName}}（{{m.keyLast4}}）</option></select></label><p class="data-help">测试可能产生 OpenAI API 费用，不读取其他用户Key，不运行完整图片或视频管线。</p></div></div><div class="data-actions"><button class="secondary-button" @click="showPreview(false)">预览当前正文</button><button class="secondary-button" :disabled="!versionId" @click="showPreview(true)">预览选中版本</button><button v-if="feature!==strategyFeature&&feature!=='fragment:photography'" class="secondary-button" :disabled="!model||isFragment||!versionId||dirty" @click="debug">单次文本调试（可能计费）</button></div></fieldset><pre v-if="preview&&(feature===strategyFeature||feature==='fragment:photography')" class="provider-json" style="white-space:pre-wrap" data-testid="strategy-preview">{{Object.entries(preview as Record<string,unknown>).map(([k,v])=>k+'\n'+(Array.isArray(v)?v.join('\n\n'):v)).join('\n\n')}}</pre><div v-else-if="preview" class="rendered" data-testid="prompt-preview"><h3>提示词预览 · {{subject}}</h3><section v-for="(text,key) in (preview as {sections:Record<string,string>}).sections" :key="key"><b>{{key}}</b><pre>{{text}}</pre></section><details><summary>查看完整模板快照</summary><pre>{{JSON.stringify(preview,null,2)}}</pre></details></div><ProviderRunResult v-if="run" :run="run"/></section><CopywritingPolicy v-if="panel.tab==='copy'" :locked="busy||loading" @select="router.push({path:'/admin/prompts',query:{feature:$event}})"/><section v-if="panel.tab==='catalog'" class="record-editor glass-panel provider-section"><h2>人工核实模型候选</h2><p class="data-help">仅在模型列表不可用或需补充已核实ID时登记。登记后请在供应商与模型绑定页验证模型能力。</p><form @submit.prevent="register"><fieldset :disabled="busy"><label>候选模型 ID<input v-model="candidateId" aria-label="候选模型 ID" maxlength="200" required></label><label>候选模型名称<input v-model="candidateName" aria-label="候选模型名称" maxlength="200" required></label><label>核实依据<textarea v-model="evidence" aria-label="核实依据" maxlength="2000" minlength="10" required rows="3"/></label><button class="secondary-button" :disabled="!candidateId||!candidateName||evidence.length<10">登记候选模型</button></fieldset></form><article v-for="entry in catalog" :key="entry.modelId" class="provider-history"><strong>{{entry.name}}</strong><small>{{entry.modelId}} · {{entry.enabled?'候选启用':'已停用'}} · v{{entry.version}}</small><p>{{entry.evidenceNote}}</p><button v-if="entry.enabled" class="secondary-button" :disabled="busy" @click="disable(entry)">停用 {{entry.modelId}}</button></article></section></section></template>

<style scoped>
.prompt-guide{line-height:1.8;background:var(--lg-raised);padding:12px 16px;border-radius:10px;color:var(--lg-secondary);font-size:13px}.prompt-guide b{color:var(--lg-accent)}
.prompt-workshop>.data-heading{margin-bottom:12px}
.prompt-workshop .prompt-selects{gap:10px}
.prompt-workshop .record-editor fieldset>.data-help{margin:0;font-size:12px}
.prompt-workshop .record-editor fieldset{gap:10px}
.prompt-workshop>.record-editor{padding:18px 22px}
.rendered{padding:16px 20px;background:var(--lg-raised);border:1px solid var(--lg-line);border-radius:12px;margin:16px 0;color:var(--lg-text)}
.rendered pre{white-space:pre-wrap;overflow-wrap:anywhere;font-size:14px;font-family:inherit;line-height:1.8}
.rendered b{color:var(--lg-accent);font-size:12px}
.rendered summary{cursor:pointer}
</style>

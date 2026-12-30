<script setup lang="ts">
import {providerLabel} from '../../../shared/provider-display'
import {discardChanges} from '../services/decision'
import {computed,onMounted,ref} from 'vue'
import {analysisDefaults,defaultMinimums,defaultTimes,knownModels,maxTimeout,timeKeys,timeFields,type RuntimePolicy} from '../../shared/runtime-settings'
import {effectiveMinimum,liveModelSpec} from '../../shared/live-settings'
import {onBeforeRouteLeave,onBeforeRouteUpdate} from 'vue-router'
import {useAdmin} from '../services/admin'
import AdminState from '../pages/admin/AdminState.vue'

type View=RuntimePolicy & {models:string[];bindings?:{modelId:string;provider:string;usable:boolean;published:boolean}[]}
const endpoint='/admin/runtime-settings'
const {read,load,mutate,action,loading,busy,error,message}=useAdmin()
const detail=ref<View>(),baseline=ref(''),custom=ref(''),issue=ref('')
const captureGroup=timeFields.captureIdle[0]
const groups=[...new Set(timeKeys.map(k=>timeFields[k][0]))].filter(g=>g!==captureGroup)
const summary=()=>JSON.stringify([detail.value?.analysis,detail.value?.times,detail.value?.minimums])
const dirty=computed(()=>!!detail.value&&summary()!==baseline.value)
const discard=async()=>!busy.value&&(!(dirty.value||custom.value.trim())||await discardChanges('视频时长或超时配置还没有保存。'))
onBeforeRouteLeave(discard)
onBeforeRouteUpdate((to,from)=>to.query.tab===from.query.tab||discard())
const bound=computed(()=>[...new Set(detail.value?.bindings?.map(m=>m.modelId.toLowerCase())??[])])
const ordered=computed(()=>[...new Set([...bound.value,...Object.keys(detail.value?.minimums??{})])])
const inactive=computed(()=>ordered.value.filter(id=>!bound.value.includes(id)))
function bindingInfo(id:string){
 return [...new Set(detail.value?.bindings?.filter(m=>m.modelId.toLowerCase()===id).map(m=>
  providerLabel(m.provider)+' · '+(!m.usable?'不可用':m.published?'已发布':'未发布')))].join(' / ')
}
const extra=ref(false)
const suggestions=computed(()=>detail.value?.models.filter(m=>!ordered.value.includes(m.toLowerCase())))
function apply(data:View){
 detail.value={...data,analysis:data.analysis??{...analysisDefaults}}
 baseline.value=summary()
 issue.value=custom.value=''
}
async function refresh(){
 if(!await discard())return
 message.value=''
 return load(async()=>apply(await read<View>(endpoint)))
}
function add(){
 const id=custom.value.trim().toLowerCase()
 if(!detail.value)return
 if(!/^[\p{L}\p{N}][\p{L}\p{N}._:/@+\-]{0,199}$/u.test(id)||ordered.value.includes(id)){
  issue.value='请输入有效且未添加的视频模型 ID'
  return
 }
 detail.value.minimums[id]=liveModelSpec(id).minSeconds??1
 extra.value=true
 issue.value=custom.value=''
}
function reset(){
 if(detail.value){detail.value.analysis={...analysisDefaults};detail.value.minimums=defaultMinimums();detail.value.times=defaultTimes();issue.value=custom.value=''}
}
function save(){
 if(!detail.value||!dirty.value)return
 const {times,minimums,analysis,version}=detail.value
 return action(async()=>apply(await mutate<View>(endpoint,{times,minimums,analysis,expectedVersion:version},'PUT')),'已保存，新任务将使用最新配置')
}
onMounted(refresh)
</script>
<template>
 <section id="runtime-settings" class="glass-panel admin-section timing">
  <header><h2>视频时长与功能超时</h2><span v-if="detail">{{ dirty?'有未保存的修改':'当前配置' }}</span>
   <button class="primary" :disabled="!dirty||busy||loading||!!custom.trim()" form="runtime-form">保存时长设置</button></header>
  <AdminState :loading="loading" :error="error" :message="dirty?'':message" @retry="refresh"/>
  <form id="runtime-form" v-if="detail" @submit.prevent="save">
   <fieldset :disabled="busy||loading">
    <section v-if="detail.analysis" class="group">
     <h3>图片生成 · 分析图长边</h3>
     <p>默认识图、规划和生图都使用高清原图，不压缩。手动选择长边尺寸后，仅缩小对应阶段的超大图片。饰品、美甲、包装和标识优先使用精细档。</p>
     <label v-for="(label,k) in {observe:'普通识别',plan:'普通规划',detailObserve:'精细识别',detailPlan:'精细规划'}" :key="k">
      {{label}} <select v-model.number="detail.analysis[k]"><option :value="0">使用原图</option><option v-for="n in [1024,1536,2048]" :key="n" :value="n">{{n}} px</option></select>
     </label>
     <p>转换不可用时沿用原图，可在完整提示词追踪中核对实际发送尺寸和 Token。</p>
    </section>
    <section class="group capture-settings">
     <h3>{{captureGroup}} <small>单位为秒</small></h3>
     <div class="fields">
      <label v-for="key in timeKeys.filter(k=>timeFields[k][0]===captureGroup)" :key="key">
       <span>{{timeFields[key][1]}}</span>
       <input v-model.number="detail.times[key]" type="number" min="1" :max="maxTimeout" step="1" required :aria-label="timeFields[key][1]+'超时秒数'">
       <small>秒</small>
      </label>
     </div>
     <p>每完成一步重新计时。为等待单次请求结束，高清批量解析实际无进度时限为 {{Math.max(detail.times.captureIdle,detail.times.note,detail.times.noteHd,detail.times.noteImage)}} 秒。超时保留已完成项，未完成项不自动重发。重新提交前请核对供应商记录。</p>
    </section>
    <h3>旧模型最低生成时长</h3>
    <p>以下为旧配置记录。自定义接口按各模型独立设置的时长列表提交，4 秒及以上提供自裁剪。</p>
    <p v-if="!bound.length">当前账号尚未绑定可用的视频模型，请到「API 与模型」配置。</p>
    <p v-else>已绑定 {{bound.length}} 款视频模型。请在个人接口设置中调整自定义模型。<RouterLink to="/app/settings/models">管理绑定</RouterLink></p>
    <button v-if="inactive.length" class="text-button" type="button" @click="extra=!extra">{{extra?'收起':'展开'}}未绑定配置（{{inactive.length}}）</button>
    <div class="models">
     <label v-for="id in extra?ordered:bound" :key="id">
      <span><small>{{bindingInfo(id)||"未绑定"}}</small>{{knownModels[id]||id}}<small v-if="knownModels[id]">{{id}}</small></span>
      <select :value="effectiveMinimum(id,detail.minimums)??0" @change="detail.minimums[id]=Number(($event.target as HTMLSelectElement).value)" :aria-label="(knownModels[id]||id)+' 最低时长'"><option v-if="!effectiveMinimum(id,detail.minimums)" disabled :value="0">自动</option><option v-for="n in 5" :disabled="n<(liveModelSpec(id).minSeconds??1)" :key="n" :value="n">{{n}} 秒</option></select>
      <button v-if="!Object.hasOwn(knownModels,id)&&Object.hasOwn(detail.minimums,id)" type="button" class="text-button" @click="delete detail.minimums[id]">{{bound.includes(id)?'恢复自动':'移除'}}</button>
     </label>
    </div>
    <div class="add"><input v-model="custom" list="video-candidates" placeholder="选择或输入其他视频模型 ID" aria-label="其他视频模型 ID" @keydown.enter.prevent="add"><datalist id="video-candidates"><option v-for="id in suggestions" :key="id" :value="id"/></datalist>
     <button type="button" class="secondary-button" :disabled="!custom.trim()" @click="add">＋ 添加模型</button>
    </div>
    <p v-if="issue" role="alert">{{issue}}</p>
    <p>本页的旧配置不会覆盖个人 API 中的时长。接口拒绝时不会自动加时重提。</p>
    <h3>功能等待时间 <small>单位为秒</small></h3>
    <p>可设置 1–{{maxTimeout}} 秒。视频生成与原片取回分别计时。任务截止额外预留处理时间，外部平台及运行环境仍可能提前中断。</p>
    <section v-for="group in groups" :key="group" class="group">
     <h4>{{group}}</h4>
     <div class="fields">
      <label v-for="key in timeKeys.filter(k=>timeFields[k][0]===group)" :key="key">
       <span>{{timeFields[key][1]}}</span>
       <input v-model.number="detail.times[key]" type="number" min="1" :max="maxTimeout" step="1" required :aria-label="timeFields[key][1]+'超时秒数'">
       <small>{{Number(detail.times[key])>=60?Math.floor(detail.times[key]/60)+'分'+(detail.times[key]%60?detail.times[key]%60+'秒':''):detail.times[key]+'秒'}}</small>
      </label>
     </div>
    </section>
    <footer>
     <button type="button" class="text-button" @click="reset">恢复默认值</button>
     <button type="button" class="secondary-button" @click="refresh">重新读取</button>
     <button class="primary" :disabled="!dirty||!!custom.trim()">保存时长设置</button>
    </footer>
   </fieldset>
  </form>
 </section>
</template>
<style scoped>
.timing header,.add,footer,label{display:flex;align-items:center;gap:10px;flex-wrap:wrap}
.timing h2,.timing h4{margin:0}
.timing h3{font-size:16px;margin:20px 0 6px}
.timing p,.timing small,.timing header span{color:var(--lg-muted);font-size:13px;line-height:1.6}
.timing p{margin:5px 0 12px}
.timing p[role=alert]{color:var(--lg-accent)}
fieldset{border:none;padding:0;margin:0;min-width:0}
.models,.fields{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,330px),1fr));gap:8px 20px}
.timing{background:var(--lg-surface)}
.timing header .primary{margin-left:auto}
.models{grid-template-columns:repeat(auto-fit,minmax(min(100%,390px),1fr))}
@media(max-width:980px){.models{grid-template-columns:1fr}}
.models label{background:var(--lg-raised);padding:12px;border-radius:10px}
label span{flex:1;min-width:100px;overflow-wrap:anywhere}
label small{display:block;min-width:50px}.fields small{text-align:right;font-size:12px}
.timing input,.timing select{height:36px;width:88px;padding:5px 8px;border:1px solid var(--lg-line);border-radius:7px;background:var(--lg-field)}
.add{margin:12px 0 6px}.add input{width:min(100%,330px)}
.group{border-top:1px solid var(--lg-line);padding:13px 0}
.capture-settings{background:var(--lg-raised);padding:14px;border-radius:10px;margin-top:12px}.capture-settings h3{margin:0 0 14px}.capture-settings p{margin:12px 0 0}
.group h4{margin-bottom:10px;font-size:14px}
footer{justify-content:flex-end;border-top:1px solid var(--lg-line);padding-top:16px}
 .primary{background:var(--lg-action);color:var(--lg-inverse);border:none;font-weight:600;padding:10px 20px;border-radius:8px;cursor:pointer}
 .primary:disabled{opacity:.52;cursor:default}
</style>

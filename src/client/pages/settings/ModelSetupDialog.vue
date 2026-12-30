<script setup lang="ts">
import {computed,onBeforeUnmount,onMounted,ref,watch} from 'vue'
import {defaultOptions,type ModelOptions} from '../../../../shared/custom-api'
import {modelGroups,type ModelGroup} from '../../../../shared/model-groups'
import {imageRatios} from '../../../shared/image-settings'
import {api} from '../../services/auth'
import {useAuthStore} from '../../stores/auth'
import {addEndpoint,endpointDraft,type ProviderCredential,type ProviderModel} from '../../services/providers'
import EndpointFields from './EndpointFields.vue'

const props=defineProps<{credentials:ProviderCredential[];initialId:string;group:ModelGroup;model?:ProviderModel;models:ProviderModel[]}>()
const emit=defineEmits<{close:[endpoint?:string];saved:[group:ModelGroup,endpoint:string]}>()
const auth=useAuthStore()
const dialog=ref<HTMLDialogElement>()
const error=ref(''),busy=ref(false)
const newEndpoint=ref(endpointDraft()),created=ref<ProviderCredential>(),token=crypto.randomUUID()
const selectedId=ref(props.model?.credentialId??props.initialId)
const endpoints=computed(()=>created.value?[created.value,...props.credentials]:props.credentials)
const endpoint=computed(()=>endpoints.value.find(entry=>entry.id===selectedId.value))
const catalog=computed(()=>props.models.filter(m=>m.credentialId===selectedId.value))
const modelId=ref(props.model?.id??'')
const name=ref(props.model?.name===props.model?.id?'':props.model?.name??'')
const enabled=ref(props.model?.enabled!==false),makeDefault=ref(false)
const group=ref<ModelGroup>(props.group)
const options=ref<ModelOptions>(props.model?.options?JSON.parse(JSON.stringify(props.model.options)):defaultOptions(group.value))
const protocols={
 text:[['chat','OpenAI 兼容对话']],
 images:[['images','OpenAI 兼容图片'],['chat-image','对话式生图'],['async-image','异步图片任务']],
 video:[['video-json','通用视频接口（同步 / 异步）'],['video-openai','OpenAI 兼容视频']]
}
const capabilities=[['text','文字生成'],['vision','图片识别'],['image_generation','文生图'],['image_edit','图生图与编辑']]
const video=computed(()=>group.value==='video')
const videoOpenai=computed(()=>options.value.protocol==='video-openai')
const poll=computed(()=>video.value||options.value.protocol==='async-image')
const fields=computed(()=>video.value?['model','prompt','image','images','videos','audios','seconds','resolution','ratio','size','firstLast']:['model','prompt','image','images','size'])
const path=computed(()=>video.value?'/videos':options.value.protocol==='chat'||options.value.protocol==='chat-image'?'/chat/completions':'/images/generations')
const forEditing=computed(()=>options.value.purposes.includes('image_edit'))
const types:ModelGroup[]=['text','images','video']
const mappable=computed(()=>options.value.protocol==='video-json'||options.value.protocol==='async-image')
const formFields=ref<Record<string,string>>({...options.value.fields})
const split=(value:string)=>[...new Set(value.split(/[\s,，]+/).filter(Boolean))]
const success=ref(options.value.successValues?.join(', ')??''),failure=ref(options.value.failureValues?.join(', ')??'')
const seconds=ref(options.value.seconds.join(', ')),qualities=ref(options.value.qualities.join(', '))
watch(group,g=>{
 options.value=defaultOptions(g)
 formFields.value={}
 seconds.value=options.value.seconds.join(', ')
 qualities.value=options.value.qualities.join(', ')
 success.value='';failure.value=''
})
watch(()=>options.value.protocol,(protocol,prior)=>{
 if(!prior)return
 if(protocol==='video-openai'){
  options.value.maxImages=Math.min(1,options.value.maxImages)
  options.value.firstLast=false;options.value.videoReference=false;options.value.audioReference=false
 }
 // A different wire format must not inherit old paths, output fields or auth hints.
 const o=options.value
 for(const k of ['submitPath','statusPath','downloadPath','idField','statusField','resultField','fields','imageEncoding','pollSeconds','timeoutSeconds'] as const)delete o[k]
 formFields.value={};success.value='';failure.value=''
})
function close(){if(!busy.value)emit('close',created.value?.id)}
function payload(){
 const o:ModelOptions={...options.value}
 if(!o.purposes.length)throw new Error('请至少选择一项模型能力。')
 if((forEditing.value||o.purposes.includes('vision'))&&o.maxImages<1)throw new Error('图片识别和图生图至少需要一张参考图。')
 if(video.value){
  o.seconds=split(seconds.value).map(Number)
  if(!o.seconds.length||!o.seconds.every(s=>Number.isSafeInteger(s)&&s>0))throw new Error('请填写视频时长，例如 5, 10。')
  if(o.firstLast&&o.maxImages<2)throw new Error('首尾帧生成至少需要两张参考图。')
  if(!o.maxImages&&!o.textToVideo&&!o.videoReference)throw new Error('请设置可用的参考图数量或开启文生视频、视频参考。')
 }
 o.qualities=split(qualities.value.toLowerCase().replace(/(\d)p/g,'$1'))
 if(poll.value){
  const good=split(success.value),bad=split(failure.value)
  if(good.length)o.successValues=good
  else delete o.successValues
  if(bad.length)o.failureValues=bad
  else delete o.failureValues
  if(mappable.value)o.fields=Object.fromEntries(Object.entries(formFields.value).filter(([k,v])=>fields.value.includes(k)&&v.trim()).map(([k,v])=>[k,v.trim()]))
 }
 return Object.fromEntries(Object.entries(o).filter(([,v])=>v!==''&&v!==undefined))
}
async function save(){
 if(busy.value)return
 busy.value=true;error.value=''
 try{
  const config=payload()
  if(!modelId.value.trim())throw new Error('请填写服务商提供的模型名称。')
  if(catalog.value.some(m=>m.id===modelId.value.trim()&&m.options&&props.model?.id!==m.id))throw new Error('此接口已有同名配置，请在模型列表中编辑。')
  if(!selectedId.value){
   const result=await addEndpoint(newEndpoint.value,token,auth.csrfToken)
   newEndpoint.value.key=''
   created.value=result.credential
   selectedId.value=result.credential.id??''
  }
  const credential=endpoint.value
  if(!credential?.configured||!credential.id)throw new Error('接口信息已变更，请刷新设置。')
  await api('/providers/openai/models/manual',{method:'PUT',csrf:auth.csrfToken,body:{
   credentialId:credential.id,credentialVersion:credential.version,modelId:modelId.value.trim(),name:name.value.trim(),
   options:config,enabled:enabled.value,makeDefault:enabled.value&&makeDefault.value,
   ...(props.model?.options?{previousId:props.model.id}:{})
  }})
  emit('saved',group.value,credential.id)
 }catch(e){
  error.value=(created.value?'接口已保存，模型未保存。':'')+(e instanceof Error?e.message:'保存失败，请重试。')
 }finally{busy.value=false}
}
onMounted(()=>dialog.value?.showModal())
onBeforeUnmount(()=>{newEndpoint.value.key='';dialog.value?.close()})
</script>
<template>
 <dialog ref="dialog" aria-labelledby="api-model-title" @cancel.prevent="close">
  <form @submit.prevent="save">
   <header><h2 id="api-model-title">{{model?.options?'编辑模型':'添加模型'}}</h2><button type="button" aria-label="关闭" :disabled="busy" @click="close">×</button></header>
   <fieldset :disabled="busy">
    <nav aria-label="模型类型">
     <button v-for="t in types" :key="t" type="button" :aria-pressed="group===t" @click="group=t">{{modelGroups[t].label}}</button>
    </nav>
    <label v-if="endpoints.length">使用接口
     <select v-model="selectedId" aria-label="使用接口" :disabled="!!model||!!created">
      <option v-for="entry in endpoints" :key="entry.id" :value="entry.id">{{entry.name}} · {{entry.baseUrl}} · #{{entry.version}}</option>
      <option value="" v-if="endpoints.length<20">＋ 新建独立接口</option>
     </select>
    </label>
    <EndpointFields v-if="!selectedId" v-model="newEndpoint"/>
    <div class="pair">
     <label>模型名称<input v-model.trim="modelId" list="api-model-list" aria-label="模型名称" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="填写实际模型 ID" required></label>
     <datalist id="api-model-list"><option v-for="m in catalog" :key="m.id" :value="m.id">{{m.name}}</option></datalist>
     <label>显示名称（选填）<input v-model.trim="name" placeholder="方便区分的备注" maxlength="100"></label>
    </div>
    <label>接口协议<select v-model="options.protocol" aria-label="接口协议">
     <option v-for="[key,label] in protocols[group]" :key="key" :value="key">{{label}}</option>
    </select></label>
    <p class="note">请按服务商文档声明能力。启用后会自动绑定到所选用途，保存不会发起模型调用。</p>
    <div v-if="!video" class="row">
     <label v-for="[id,title] in capabilities.filter(([id])=>group==='text'?!id.startsWith('image_'):id.startsWith('image_'))" :key="id">
      <input v-model="options.purposes" type="checkbox" :value="id">{{title}}
     </label>
    </div>
    <template v-else>
     <div class="row">
      <label><input type="checkbox" v-model="options.textToVideo">文生视频</label>
      <template v-if="!videoOpenai">
       <label><input type="checkbox" v-model="options.firstLast">首尾帧</label>
       <label><input type="checkbox" v-model="options.videoReference">视频参考</label>
       <label><input type="checkbox" v-model="options.audioReference">音频参考</label>
      </template>
     </div>
     <label>视频提示词<select v-model="options.promptStyle">
      <option value="auto">根据协议适配</option><option value="zh">通用中文</option><option value="en">通用英文</option><option value="h3">MiniMax H3 英文 Skill</option>
     </select></label>
    </template>
    <div class="pair" v-if="video||forEditing||options.purposes.includes('vision')">
     <label>最多参考图（张）<input v-model.number="options.maxImages" required type="number" :min="video?0:1" :max="videoOpenai?1:100"></label>
     <label v-if="video">视频时长（秒）<input v-model="seconds" placeholder="5, 10" required></label>
    </div>
    <template v-if="group!=='text'">
     <label>支持的清晰度<input v-model="qualities" :required="video" :placeholder="video?'480, 720, 1080':'sd, hd'"></label>
     <div>画面比例</div>
     <div class="row">
      <label v-for="r in imageRatios" :key="r"><input v-model="options.ratios" type="checkbox" :value="r">{{r}}</label>
     </div>
     <p class="note">多项用逗号分隔。{{video?'视频需填写清晰度。仅支持文生视频时，将参考图数量设为 0。':'清晰度或比例留空时沿用创作设置。'}}</p>
    </template>
    <details>
     <summary>高级设置</summary>
     <div class="advanced">
      <label>提交路径<input v-model.trim="options.submitPath" :placeholder="path"></label>
      <small v-if="options.protocol==='images'">留空时文生图走 /images/generations，图生图走 /images/edits。自定义路径会同时覆盖两项。</small>
      <label v-if="group==='text'" class="check"><input type="checkbox" v-model="options.stream">使用流式传输</label>
      <template v-if="poll">
       <label v-if="mappable">参考图格式<select v-model="options.imageEncoding">
        <option :value="undefined">协议默认</option><option value="data-url">Data URL</option><option value="base64">Base64</option><option value="multipart">Multipart 文件</option>
       </select></label>
       <p class="note">路径相对于 API 地址，任务编号用 {id} 标记。响应字段支持多级路径，例如 data.id。</p>
       <label>任务查询路径<input v-model.trim="options.statusPath" :placeholder="video?'/videos/{id}':'/images/{id}'"></label>
       <label v-if="video">视频下载路径<input v-model.trim="options.downloadPath" placeholder="/videos/{id}/content"></label>
       <div class="pair">
        <label>任务编号字段<input v-model.trim="options.idField" placeholder="id"></label>
        <label>状态字段<input v-model.trim="options.statusField" placeholder="status"></label>
        <label>结果字段<input v-model.trim="options.resultField" placeholder="url"></label>
        <label>成功状态<input v-model="success" placeholder="completed, succeeded"></label>
        <label>失败状态<input v-model="failure" placeholder="failed, canceled"></label>
        <label>查询间隔（秒）<input type="number" min="1" v-model.number="options.pollSeconds" placeholder="使用默认值"></label>
        <label>超时（秒）<input type="number" min="1" v-model.number="options.timeoutSeconds" placeholder="使用默认值"></label>
       </div>
       <template v-if="mappable">
        <small>请求字段映射，留空使用默认名称</small>
        <div class="pair">
         <label v-for="field in fields" :key="field">{{field}}<input v-model.trim="formFields[field]" :placeholder="field"></label>
        </div>
       </template>
      </template>
     </div>
    </details>
    <div class="row"><label><input type="checkbox" v-model="enabled">启用此模型</label>
     <label><input type="checkbox" v-model="makeDefault" :disabled="!enabled">设为默认模型</label>
    </div>
   </fieldset>
   <footer>
    <p v-if="error" role="alert">{{error}}</p>
    <button type="button" :disabled="busy" @click="close">取消</button>
    <button type="submit" :disabled="busy" class="submit">{{busy?'保存中…':'保存模型'}}</button>
   </footer>
  </form>
 </dialog>
</template>
<style scoped>
dialog{color:var(--lg-text);background:var(--lg-surface);padding:0;border:1px solid var(--lg-line);border-radius:17px;width:min(590px,95vw);max-height:92dvh;box-shadow:0 16px 80px #0006;overflow:hidden;margin:auto}
dialog::backdrop{background:#070c15a8;backdrop-filter:blur(5px)}
form{display:grid;grid-template-columns:minmax(0,1fr);grid-template-rows:auto minmax(0,1fr) auto;max-height:90dvh;font-size:14px}
header,footer,nav,.row{display:flex;align-items:center;gap:10px;flex-wrap:wrap}
header,footer{padding:14px 22px;justify-content:space-between;border-bottom:1px solid var(--lg-line)}
h2{font-size:19px;margin:0}
header button{width:34px;font-size:22px;padding:0}
fieldset,.advanced{display:grid;gap:14px;grid-template-columns:minmax(0,1fr);min-width:0;border:0;margin:0}
fieldset{overflow:auto;min-height:0;padding:18px 22px;overscroll-behavior:contain}
.advanced{margin-top:13px}
nav button{flex:1;padding:0 4px}
button,select,input:not([type=checkbox]){font:inherit;background:var(--lg-field);border:1px solid var(--lg-line);border-radius:8px;padding:0 10px;color:var(--lg-text);height:39px;box-sizing:border-box;min-width:0}
select,input:not([type=checkbox]){width:100%}
label{display:grid;gap:6px;min-width:0;font-size:13px}
button,summary{cursor:pointer}
button[aria-pressed=true],summary{color:var(--lg-accent);border-color:var(--lg-accent)}
.row label,.check{display:flex;gap:5px;align-items:center}
input[type=checkbox]{accent-color:var(--lg-accent);width:16px;height:16px;margin:0}
.pair{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px}
.note,small{color:var(--lg-muted);font-size:12px;margin:0;line-height:1.65}
details{border-block:1px solid var(--lg-line);padding:13px 0}
footer{border:0;border-top:1px solid var(--lg-line);justify-content:flex-end}
footer p{flex:1;color:var(--lg-danger);font-size:13px;overflow-wrap:anywhere;margin:0}
.submit{background:var(--lg-accent);color:var(--lg-bg,#12151a);font-weight:650;padding-inline:20px}
@media(max-width:480px){.pair{grid-template-columns:minmax(0,1fr)}fieldset,header,footer{padding:13px 14px}footer p{flex-basis:100%}}
</style>

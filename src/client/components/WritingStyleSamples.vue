<script setup lang="ts">
import WritingSwitch from './WritingSwitch.vue'
import CopyActionIcon from './CopyActionIcon.vue'
import {ref,watch,onBeforeUnmount} from 'vue'
import {useAuthStore} from '../stores/auth'
import {getStyleProfile,saveStyleProfile,validateWritingSamples,type StyleProfile} from '../services/writing-style'
import {listRecords,type BusinessRecord} from '../services/business'
const props=defineProps<{taskId:string;modelValue?:string[];mode?:string;disabled:boolean}>()
const emit=defineEmits<{'update:modelValue':[value:string[]];'update:mode':[value:'other'|'self'];busy:[value:boolean]}>()
const managing=ref(false)
const auth=useAuthStore(),samples=ref<string[]>(['']),error=ref(''),message=ref(''),profile=ref<StyleProfile>(),loading=ref(false),busy=ref(false),worksOpen=ref(false),works=ref<BusinessRecord[]>([]),chosen=ref<string[]>([]),nextOffset=ref<number|null>(null)
let alive=true,serial=0,edited=false,lastPublished='',controller=new AbortController()
const identity=()=>JSON.stringify([auth.user?.id,auth.identityEpoch,props.taskId])
const current=(key:string,turn:number)=>alive&&identity()===key&&serial===turn&&!controller.signal.aborted
function report(e:unknown){if(e instanceof Error&&e.name==='AbortError')return;error.value=e instanceof Error?e.message:'文风操作未完成，请重试'}
function publish(){edited=true;const value=samples.value.filter(x=>x.trim());lastPublished=JSON.stringify(value);emit('update:modelValue',value)}
function updateSample(index:number,value:string){if(props.disabled||busy.value)return;samples.value[index]=value;error.value='';message.value='';publish()}
function addSlot(){if(props.disabled||busy.value)return;if(samples.value.length>=3){error.value='最多3篇文风样本';return}samples.value.push('')}
function removeSlot(index:number){if(props.disabled||busy.value)return;samples.value.splice(index,1);if(!samples.value.length)samples.value=[''];publish()}
async function loadProfile(){
 const key=identity(),turn=++serial;loading.value=true;error.value=''
 try{const value=await getStyleProfile(controller.signal);if(!current(key,turn))return;profile.value=value;if(props.mode==='self'&&props.modelValue===undefined&&!edited){samples.value=value.samples.length?[...value.samples]:[''];lastPublished=JSON.stringify(value.samples);emit('update:modelValue',[...value.samples])}}
 catch(e){if(current(key,turn))report(e)}finally{if(current(key,turn))loading.value=false}
}
async function saveProfile(){
 if(props.disabled||busy.value||!profile.value||loading.value)return
 const key=identity(),turn=serial;busy.value=true;emit('busy',true);error.value='';message.value=''
 try{const value=validateWritingSamples(samples.value),saved=await saveStyleProfile(value,profile.value.version,auth.csrfToken,controller.signal);if(current(key,turn)){profile.value=saved;message.value=value.length?'已保存为我的默认文风，下次开启个人文风时带出':'已清空我的常用文风'}}catch(e){if(current(key,turn))report(e)}finally{if(current(key,turn)){busy.value=false;emit('busy',false)}}
}
function append(values:string[]){const next=[...samples.value.filter(x=>x.trim()),...values];validateWritingSamples(next);samples.value=next.length?next:[''];publish();message.value='样本已加入当前任务，保存常用文风后可供下次使用'}
function content(record:BusinessRecord){return [record.data.title||record.name,record.data.body,...(record.data.topics?.length?[record.data.topics.map((t:string)=>'#'+t).join(' ')]:[])].filter(Boolean).join('\n\n')}
async function openWorks(appendPage=false){
 if(props.disabled||busy.value)return
 const key=identity(),turn=serial;busy.value=true;emit('busy',true);error.value='';worksOpen.value=true
 try{const result=await listRecords('works',{kind:'copywriting',limit:20,offset:appendPage?nextOffset.value??0:0},controller.signal);if(current(key,turn)){works.value=appendPage?[...works.value,...result.items]:result.items;nextOffset.value=result.nextOffset}}
 catch(e){if(current(key,turn))report(e)}finally{if(current(key,turn)){busy.value=false;emit('busy',false)}}
}
function applyWorks(){if(props.disabled||busy.value)return;try{const records=chosen.value.map(id=>works.value.find(w=>w.id===id));if(!records.length||records.some(w=>!w||w.deletedAt))throw Error('请勾选当前账号有效的历史文案');append(records.map(w=>content(w!)));worksOpen.value=false;chosen.value=[]}catch(e){report(e)}}
watch(()=>JSON.stringify(props.modelValue),value=>{if(value===lastPublished)return;samples.value=props.modelValue?.length?[...props.modelValue]:['']},{flush:'sync'})
watch(()=>[props.taskId,auth.user?.id,auth.identityEpoch],()=>{serial++;controller.abort();controller=new AbortController();edited=false;lastPublished='';samples.value=props.modelValue?.length?[...props.modelValue]:[''];profile.value=undefined;works.value=[];worksOpen.value=false;chosen.value=[];nextOffset.value=null;busy.value=false;emit('busy',false);message.value='';managing.value=false},{immediate:true,flush:'sync'})
watch(()=>props.mode,mode=>{
 if(mode==='self'){
  managing.value=!props.modelValue?.length
  if(!profile.value&&!loading.value)void loadProfile()
  else if(profile.value&&props.modelValue===undefined&&!edited){
   samples.value=profile.value.samples.length?[...profile.value.samples]:['']
   emit('update:modelValue',[...profile.value.samples])
  }
 }else{managing.value=false;worksOpen.value=false;error.value='';message.value=''}
},{immediate:true})
onBeforeUnmount(()=>{alive=false;serial++;controller.abort();emit('busy',false)})
</script>
<template>
 <section class="writing-style-input" aria-label="个人文风设置">
  <WritingSwitch label="个人文风" :checked="mode==='self'" :disabled="disabled||busy" @toggle="emit('update:mode',mode==='self'?'other':'self')">
   <button v-if="mode==='self'" type="button" class="text-button" :aria-expanded="managing" :disabled="disabled||busy" @click="managing=!managing">{{managing?'收起样本':'管理文风'}}</button>
  </WritingSwitch>
  <p class="style-help">{{mode==='self'?'使用 '+(modelValue?.length||0)+' 篇样本的语气和节奏，创作方向不变。':'开启后沿用你的用词、断句和排版习惯。'}}</p>
  <Transition name="samples" appear>
   <div v-if="mode==='self'&&managing" class="samples-expansion"><div class="samples-inner">
   <div class="personal-style-samples"><h3>管理文风 · 1–3 篇样稿</h3><p v-if="loading" role="status" class="style-help">正在读取我的常用文风…</p>
   <label v-for="(sample,index) in samples" :key="index" class="style-sample"><span v-if="samples.length>1">文风样本 {{index+1}} <button v-if="samples.length>1" type="button" :disabled="disabled||busy" @click="removeSlot(index)">移除</button></span><textarea :value="sample" :aria-label="'文风样本 '+(index+1)" :disabled="disabled||busy" rows="4" placeholder="粘贴 1–3 篇历史文案，每篇单独一框，保留换行和 Emoji" @input="updateSample(index,($event.target as HTMLTextAreaElement).value)"/><small v-if="Array.from(sample).length>=5000">{{Array.from(sample).length}} / 6000</small></label>
   <button type="button" class="save-style" :disabled="disabled||busy||loading||!profile" @click="saveProfile"><CopyActionIcon name="save"/>{{busy?'正在处理…':'保存为我的默认文风'}}</button><button v-if="error||!profile" type="button" :disabled="disabled||busy||loading" @click="loadProfile">{{profile?'刷新版本并保留当前样稿':'重试读取常用文风'}}</button>
   <div class="sample-actions"><button type="button" :disabled="disabled||busy||samples.length>=3" @click="addSlot">＋ 添加样本</button><button type="button" :disabled="disabled||busy" @click="openWorks()">从我的作品选择</button></div>
   <section v-if="worksOpen" class="sample-works" aria-label="选择我的历史文案"><h4>我的文案作品</h4><p v-if="!busy&&!works.length" class="style-help">暂无文案作品，可直接粘贴样本。</p><label v-for="work in works" :key="work.id"><input v-model="chosen" type="checkbox" :value="work.id" :disabled="disabled||busy">{{work.data.title||work.name}}</label><button v-if="nextOffset!==null" type="button" :disabled="disabled||busy" @click="openWorks(true)">加载更多</button><button type="button" :disabled="disabled||busy||!chosen.length" @click="applyWorks">添加所选文案</button><button type="button" :disabled="busy" @click="worksOpen=false">取消选择</button></section>
   <p class="style-help">仅当前账号可用，最多共 12000 字。</p>
   </div>
   </div></div>
  </Transition>
  <p v-if="error" role="alert" class="data-error">{{error}}</p><p v-if="message" role="status" class="data-success">{{message}}</p>
 </section>
</template>
<style scoped>
.writing-style-input{break-inside:avoid;margin:0 0 18px}.writing-style-input h2{font-size:13px;margin:0 0 14px}.style-help{font-size:11px;line-height:1.8;color:var(--lg-muted);margin:12px 0}.personal-style-samples h3{font-size:13px;margin:18px 0 10px}.style-sample{display:block;margin:14px 0}.style-sample>span{display:flex;align-items:center;justify-content:space-between;font-size:12px;margin-bottom:7px}.style-sample textarea{box-sizing:border-box;width:100%;resize:vertical;border:1px solid var(--lg-line);background:var(--lg-field);border-radius:7px;padding:10px;font:inherit;font-size:12px;line-height:1.8;color:var(--lg-text)}.style-sample small{display:block;font-size:10px;color:var(--lg-muted);text-align:right;margin-top:5px}.sample-actions{display:flex;gap:7px;flex-wrap:wrap}.writing-style-input button:disabled{opacity:.45;cursor:not-allowed}.writing-style-input button.save-style{margin-top:16px;background:var(--lg-tint);color:var(--lg-accent);border-color:var(--lg-edge);width:100%}.sample-works{padding:12px;border:1px solid var(--lg-line);border-radius:8px;margin-top:15px}.sample-works h4{font-size:12px;margin:0 0 10px}.sample-works>label{display:flex;gap:6px;font-size:12px;padding:8px 0}.sample-works>button{margin:6px 5px 0 0}

.personal-style-samples{background:var(--lg-raised);padding:10px;border-radius:9px;margin-top:8px;border:1px solid var(--lg-line)}
.personal-style-samples h3,.style-help,.personal-style-samples .style-sample{margin:5px 0}
.style-sample textarea{min-height:80px;line-height:1.55}
.writing-style-input button.save-style{margin:0 0 8px;display:inline-flex;align-items:center;justify-content:center;gap:5px;width:auto;font-weight:600;background:var(--lg-field);color:var(--lg-text);border-color:var(--lg-line)}
.samples-expansion{display:grid;grid-template-rows:1fr}
.samples-inner{min-height:0}
.samples-enter-active,.samples-leave-active{transition:grid-template-rows .23s ease,opacity .18s ease}
.samples-enter-active .samples-inner,.samples-leave-active .samples-inner{overflow:hidden}
.samples-enter-from,.samples-leave-to{grid-template-rows:0fr;opacity:0}
@media(prefers-reduced-motion:reduce){.samples-enter-active,.samples-leave-active{transition:none}}
</style>

<script setup lang="ts">
import {computed,ref,watch} from 'vue'
import {useAuthStore} from '../stores/auth'
import {batchNoteLinks} from '../services/batch-note-links'
import {api} from '../services/auth'
import {type Ticket,trackTicket} from '../services/studio-jobs'
import NoteQuality from './NoteQuality.vue'
const props=defineProps<{category:string;current:()=>boolean}>()
const busy=defineModel<boolean>('busy',{required:true}),dirty=defineModel<boolean>('dirty',{required:true})
const emit=defineEmits<{close:[];submitted:[]}>()
const auth=useAuthStore(),input=ref(''),hd=ref(true),price=ref<number>(),error=ref('')
const parsed=computed(()=>batchNoteLinks(input.value)),remaining=computed(()=>parsed.value.links.length)
const unit=computed(()=>hd.value?price.value:0)
let key=crypto.randomUUID(),sending=false
watch([input,hd,()=>props.category],()=>{dirty.value=!!input.value.trim();key=crypto.randomUUID();error.value=''})
async function run(){
 if(sending||!props.category||!remaining.value||unit.value===undefined)return
 busy.value=sending=true;error.value=''
 try{
  const item=await api<Ticket>('/jobs',{method:'POST',csrf:auth.csrfToken,body:{idempotencyKey:key,kind:'capture',hd:hd.value,category:props.category,expectedPoints:unit.value,links:parsed.value.links}})
  if(!props.current())return
  if(!item?.id)throw Error('请先核对任务队列，再重试提交。')
  trackTicket(item)
  dirty.value=false;busy.value=false
  emit('submitted')
 }catch(e){if(props.current())error.value=(e as Error).message}
 finally{sending=false;if(props.current())busy.value=false}
}
</script>
<template>
 <section class="batch-capture">
  <fieldset :disabled="busy">
   <label>批量粘贴小红书链接或分享文字<textarea v-model="input" rows="5" placeholder="每行一篇，自动识别短链接和完整链接"/></label>
   <div class="counts"><span>识别 {{parsed.links.length}} 篇 · 重复 {{parsed.repeats}} 条 · 无效 {{parsed.invalid}} 条</span><button v-if="input" type="button" @click="input=''">清空</button></div>
   <NoteQuality v-model="hd" :disabled="busy" @price="price=$event"/>

   <p v-if="!category">请先选择本批笔记的灵感分类。</p>
   <p>提交后可关闭页面。进度和失败重试可在顶部「任务队列」查看。</p>
   <p v-if="!hd">后台标准解析保存网页静态图。需要从 Live 实况取帧时，请使用单篇采集。</p>
   <p v-if="remaining&&unit!==undefined" class="cost">预计解析 {{remaining}} 篇。优先复用本人已导入的高清笔记。</p>
   <p v-if="error" role="alert">{{error}}</p>
   <footer>
    <button type="button" @click="emit('close')">取消</button>
    <button type="button" class="save-button" :disabled="busy||!category||!remaining||unit===undefined" @click="run">{{busy?'正在提交…':'开始批量解析（'+remaining+' 篇）'}}</button>
   </footer>
  </fieldset>
 </section>
</template>
<style scoped>
fieldset{padding:0;margin:0;border:0;min-width:0}
.batch-capture{font-size:13px;color:var(--lg-secondary)}
textarea{display:block;padding:12px;border-radius:10px;margin:8px 0;width:100%;box-sizing:border-box;border:1px solid var(--lg-line);background:var(--lg-field);color:var(--lg-text);font:inherit;resize:vertical}
button{background:var(--lg-field);color:var(--lg-text);padding:8px 12px;border-radius:8px;border:1px solid var(--lg-line);cursor:pointer}
button:disabled{opacity:.5;cursor:default}
.counts,li,footer{display:flex;align-items:center;gap:8px;justify-content:space-between}
.counts{padding:5px 0}
.failed small,.partial small,[role=alert]{color:#ef9575}
.running small,.cost{color:var(--lg-accent)}
footer{justify-content:flex-end;margin-top:14px}
.save-button{background:var(--lg-action);color:var(--lg-inverse)}
</style>

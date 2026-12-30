<script setup lang="ts">
import {computed,onBeforeUnmount,ref} from 'vue'
import CopyFeedbackButton from './CopyFeedbackButton.vue'
import {copyParts} from '../../../shared/note-text'
const props=defineProps<{copy:{title:string;body:string;tags:string[];titles?:string[]};embedded?:boolean;expiresAt:number}>()
const parts=computed(()=>props.copy.titles?{main:'',topics:'',all:props.copy.titles.join('\n')}:copyParts(props.copy))
const sections=computed(()=>props.copy.titles?.map((value,i)=>({label:'标题 '+(i+1),value}))??(parts.value.main?[{label:'标题 + 正文',value:parts.value.main},{label:'推荐话题',value:parts.value.topics}]:[{label:'推荐话题',value:parts.value.topics}]))
const message=ref(''),manual=ref<HTMLTextAreaElement>(),fallback=ref('')
const confirmation=ref<{label:string;id:number}>()
let attempt=0,timeout:ReturnType<typeof setTimeout>|undefined
onBeforeUnmount(()=>{attempt++;clearTimeout(timeout)})
function successId(label:string){
 return confirmation.value?.label===label?confirmation.value.id:0
}
async function copyText(text:string,label:string){
 if(!text)return
 const id=++attempt
 clearTimeout(timeout)
 confirmation.value=undefined
 message.value=''
 fallback.value=''
 try{
  await navigator.clipboard.writeText(text)
 }catch{
  if(id!==attempt||!manual.value)return
  const box=manual.value
  box.value=text
  box.focus({preventScroll:true})
  box.select()
  try{if(!document.execCommand('copy'))throw Error()}
  catch{
   fallback.value=text
   message.value='请长按下方选中的文字，选择复制'
   return
  }
  box.blur()
 }
 // Only the latest successful copy represents the current clipboard.
 if(id!==attempt)return
 confirmation.value={label,id}
 message.value=label+'已复制'
 timeout=setTimeout(()=>{confirmation.value=undefined;message.value=''},1800)
}
</script>
<template>
 <component :is="embedded?'div':'main'" class="mobile-copy" :class="{embedded}">
  <header v-if="!embedded"><strong>灵感AI</strong><h1>{{copy.titles?'标题预览':parts.main?'文案预览':'话题预览'}}</h1><p>轻点文字或按钮即可复制</p></header>
  <section v-for="part in sections"  :key="part.label">
   <div><h2>{{part.label}}</h2><CopyFeedbackButton :label="'复制'+part.label" :success-id="successId(part.label)" :disabled="!part.value" @click="copyText(part.value,part.label)"/></div>
   <div class="box" role="textbox" aria-readonly="true" :aria-label="part.label" tabindex="0" @click="copyText(part.value,part.label)" @keydown.enter="copyText(part.value,part.label)">{{part.value||'暂无话题'}}</div>
  </section>
  <footer><CopyFeedbackButton v-if="parts.main||copy.titles" class="all" :label="copy.titles?'一键复制所有标题':embedded?'一键复制全套文案':'一键复制所有内容'" :success-id="successId('全部内容')" :disabled="!parts.all" @click="copyText(parts.all,'全部内容')"/>
   <p role="status">{{message||'链接有效至 '+new Date(expiresAt).toLocaleString('zh-CN')}}</p>
   <textarea ref="manual" readonly aria-label="手动复制" :class="{hidden:!fallback}" :value="fallback" rows="4"/>
  </footer>
 </component>
</template>
<style scoped>
.mobile-copy{box-sizing:border-box;min-height:100dvh;max-width:640px;margin:auto;padding:32px 16px 0;color:var(--lg-text)}
.mobile-copy.embedded{padding:0;min-height:0}
.embedded footer{position:static;padding:0;background:transparent}
.embedded footer p:empty{display:none}
strong{color:var(--lg-accent)}h1{margin:18px 0 6px;font-size:24px}p{font-size:13px;color:var(--lg-secondary);margin:6px 0}
section{margin:16px 0;background:var(--lg-surface);border-radius:16px;border:1px solid var(--lg-line);padding:16px}
section>div:first-child{display:flex;justify-content:space-between;align-items:center;gap:8px}
h2{font-size:16px;margin:0}
.box{white-space:pre-wrap;line-height:1.75;overflow-wrap:anywhere;margin-top:14px;user-select:text;cursor:copy}
footer{position:sticky;bottom:0;padding:12px 12px calc(10px + env(safe-area-inset-bottom));text-align:center;background:var(--lg-surface);border-radius:16px 16px 0 0}
textarea{width:100%}.hidden{position:fixed;left:-9999px}
</style>

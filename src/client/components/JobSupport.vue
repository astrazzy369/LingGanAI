<script setup lang="ts">
import {watch,ref} from 'vue'
import {api} from '../services/auth'
import {useAuthStore} from '../stores/auth'
const props=defineProps<{jobId:string}>(),auth=useAuthStore()
const item=ref<{id:string;message:string;status:string;reply:string}|null>(),category=ref('扣分疑问'),message=ref(''),busy=ref(false),error=ref('')
let serial=0
async function load(send=false){
 const seq=++serial
 busy.value=true;error.value=''
 try{
  const {item:found}=await api<{item:typeof item.value}>('/studio-support'+(send?'':'?job='+encodeURIComponent(props.jobId)),send?{method:'POST',csrf:auth.csrfToken,body:{category:category.value,message:message.value,job:props.jobId}}:{})
  if(seq===serial)item.value=found
 }catch(e){if(seq===serial)error.value=(e as Error).message}finally{if(seq===serial)busy.value=false}
}
watch(()=>props.jobId,()=>{item.value=undefined;message.value='';void load()},{immediate:true})
</script>
<template><div class="job-help">
<p role="alert" v-if="error">{{error}}</p>
<template v-if="item"><b>{{item.id}} · {{item.status==='closed'?'已处理':item.status==='active'?'跟进中':'待处理'}}</b><p>{{item.message}}</p><p v-if="item.reply">客服回复　{{item.reply}}</p></template>
<form v-if="item===null" @submit.prevent="load(true)">
<select v-model="category" aria-label="问题类型"><option v-for="x in ['扣分疑问','生成失败','下载异常','作品质量','其他']" :key="x">{{x}}</option></select>
<textarea v-model.trim="message" placeholder="描述遇到的问题。请勿填写密码、验证码或卡密。" required maxlength="400"/>
<button :disabled="busy||!message" type="submit">提交反馈</button></form>
<button type="button" v-else :disabled="busy" @click="load()">{{busy?'读取中…':'刷新反馈'}}</button>
</div></template>
<style scoped>.job-help{grid-column:1/-1;width:100%;overflow-wrap:anywhere;padding:10px;background:#6ee6fa0b}.job-help form{display:grid;gap:10px}.job-help textarea,.job-help select{border-radius:8px;padding:8px;background:#1a1c22;color:inherit;border:1px solid #8885}.job-help button{color:#92e4ef}</style>

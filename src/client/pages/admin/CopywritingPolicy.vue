<script setup lang="ts">
import {copyDirections} from '../../../shared/copy-directions'
import {outputTokens} from '../../../../shared/output-tokens'
import {onMounted,ref} from 'vue'
import {useAdmin} from '../../services/admin'
interface Policy{bodyLimit:number;maxTokens:number;version:number}
const {loading,busy,error,message,read,mutate,load,action}=useAdmin()
const path='/admin/settings/copywriting',policy=ref<Policy>()
const emit=defineEmits<{select:[feature:string]}>()
defineProps<{locked:boolean}>()
function refresh(){return load(async()=>{policy.value=await read<Policy>(path)})}
function save(){return action(async()=>{
 if(policy.value)policy.value=await mutate<Policy>(path,{maxTokens:policy.value.maxTokens,expectedVersion:policy.value.version},'PUT')
},'文案生成配置已更新')}
onMounted(refresh)
</script>
<template>
 <section class="record-editor glass-panel">
  <h2>文案生成配置</h2>
  <div class="data-actions">
   <button v-for="(label,id) in {copywriting:'基础文案','copywriting-personal':'个人文风','fragment:copy-common':'创作共用规则','fragment:copy-selling':'商品卖点与事实来源'}" :key="id" :disabled="locked" class="secondary-button" @click="emit('select',id)">{{label}}</button>
   <button v-for="d in copyDirections" :key="d.key" :disabled="locked" class="secondary-button" @click="emit('select','fragment:'+d.key)">{{d.name}}</button>
  </div>
  <p class="data-help">每次使用共用规则和一个创作方向。文案生成按原笔记或关联的产品档案提取卖点，不附带档案图片。编辑时请保留各分段标题。个人文风样稿只影响表达方式。</p>
  <form v-if="policy" class="data-actions" @submit.prevent="save">
   <strong>正文固定上限 {{policy.bodyLimit}} 字</strong>
   <label>模型输出 Token 上限 <input v-model.number="policy.maxTokens" type="number" min="512" :max="outputTokens.copyPolicyMax" step="1" required :disabled="loading||busy"></label>
   <button type="submit" class="primary" :disabled="loading||busy">保存文案配置</button>
  </form>
  <p class="data-help">仅适用于独立文案生成。字数包含标点和换行，标题与话题另计。Token 预算覆盖模型的整份回复，取值 512–{{outputTokens.copyPolicyMax}}。</p>
  <p v-if="error" role="alert" class="data-error">{{error}} <button class="text-button" @click="refresh">重新读取</button></p>
  <p v-if="message" role="status">{{message}}</p>
 </section>
</template>
<style scoped>
form{align-items:center;margin-top:14px;gap:16px}input{width:108px;padding:7px;border:1px solid var(--lg-line);border-radius:6px}
</style>

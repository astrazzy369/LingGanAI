<script setup lang="ts">
import {onMounted,ref} from 'vue'
import {useAuthStore} from '../stores/auth'
const auth=useAuthStore()
import {api} from '../services/auth'
import type {PointCostRule} from '../../../shared/point-costs'
defineProps<{disabled:boolean}>()
const hd=defineModel<boolean>({required:true})
const emit=defineEmits<{price:[number]}>()
const config=ref<PointCostRule>()
const price=ref<number>(),failed=ref(false)
async function load(){
 failed.value=false
 try{
  const rules=await api<PointCostRule[]>('/points/costs')
  config.value=rules.find(r=>r.action==='note_hd')
  const amount=config.value?.amount
  if(amount===undefined)throw Error()
  price.value=amount
  emit('price',price.value)
 }catch{failed.value=true}
}
onMounted(load)
</script>
<template>
 <div class="note-quality">
  <div role="group" aria-label="图片获取方式">
   <button type="button" :aria-pressed="hd" :disabled="disabled" @click="auth.user?.modules?.includes('hd')?hd=true:auth.denied()">高清原图</button>
   <button type="button" :aria-pressed="!hd" :disabled="disabled||config?.standard===false" @click="auth.user?.modules?.includes('parse')?hd=false:auth.denied()">标准解析</button>
  </div>
  <small v-if="!hd&&config?.standard===false">标准解析已暂停。</small>
  <small v-else-if="!hd">免费读取网页图，可能含平台水印。<span v-if="config?.standardDaily">每天限 {{config.standardDaily}} 篇，重复不计，北京时间零点重置。</span></small>
  <small v-else-if="failed">无法读取解析设置 <button type="button" @click="load">重新读取</button></small>
  <small v-else-if="price===undefined">正在读取解析设置…</small>
  <small v-else-if="config?.hd===false">暂仅开放本人已导入的高清笔记，复用免费。</small>
  <small v-else>优先复用已导入内容，调用第三方解析服务可能产生费用。</small>
 </div>
</template>
<style scoped>
.note-quality{margin:9px 0 8px}
.note-quality>div{display:grid;grid-template-columns:1fr 1fr;gap:3px;background:var(--lg-raised);border:1px solid var(--lg-line);border-radius:8px;padding:3px}
.note-quality button{font:inherit;font-size:12px;color:var(--lg-secondary);background:none;border:0;border-radius:6px;min-width:0;padding:6px 2px;cursor:pointer}
.note-quality button[aria-pressed=true]{color:var(--lg-accent);background:var(--lg-field);box-shadow:0 1px 4px #20192e13;font-weight:600}
.note-quality small{display:block;font-size:11px;line-height:1.6;color:var(--lg-muted);margin:4px 0}
.note-quality small button{color:var(--lg-accent);padding:0}
</style>
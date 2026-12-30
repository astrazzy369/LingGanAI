<script setup lang="ts">
import {computed,onMounted,ref} from 'vue'
import {useAuthStore} from '../stores/auth'
const auth=useAuthStore()
const browse=location.pathname.endsWith('/skills')&&!auth.canOpen('/app/commerce')
const search=ref(''),loading=ref(true),error=ref('')
const items=ref<{id:string;title:string;category:string;price:number;needsUnlock:boolean;lockedReason:string}[]>([])
const shown=computed(()=>items.value.filter(s=>(s.title+s.category).toLowerCase().includes(search.value.trim().toLowerCase())))
async function load(){
 loading.value=true;error.value=''
 try{
  const res=await fetch('/api/v1/commerce/api/hub',{cache:'no-store'})
  if(!res.ok)throw Error()
  items.value=(await res.json()).items
 }catch{error.value='暂时无法读取技能市场'}finally{loading.value=false}
}
onMounted(()=>{if(browse)void load();else window.location.replace('/app/commerce/editor'+(location.pathname.endsWith('/skills')?'#market':''))})
</script>
<template>
<section v-if="browse" class="data-page">
 <header class="data-heading"><div><h1>技能市场</h1><p>浏览本机技能。使用技能需要画布访问权限。</p></div></header>
 <input type="search" placeholder="搜索技能或分类" v-model="search" aria-label="搜索技能或分类">
 <p v-if="loading" role="status">正在读取技能…</p><p v-else-if="error">{{error}} <button @click="load">重试</button></p>
 <div class="skill-list" v-else><article v-for="s in shown" :key="s.id" class="glass-panel">
 <small>{{s.category}}</small><h2>{{s.title}}</h2><span>{{!s.needsUnlock?'已永久解锁':'免费'}} · {{s.lockedReason||'仅浏览'}}</span>
 </article><p v-if="!shown.length">暂无匹配技能</p></div>
</section>
<p v-else role="status">正在打开 灵感AI画布…</p>
</template>
<style scoped>
.skill-list{display:grid;grid-template-columns:repeat(auto-fill,minmax(min(100%,264px),1fr));gap:16px;margin-top:24px}.skill-list article{padding:24px;background:linear-gradient(140deg,#19292e,#191a1f);border:1px solid #323d45;border-radius:18px}.skill-list small{color:#85e4f5}.skill-list h2{margin:18px 0 36px;font-size:20px}.skill-list span{font-size:14px;color:#c3ccd3}
</style>

<script setup lang="ts">
import {discardChanges} from '../../services/decision'
import {computed,onMounted,ref} from 'vue'
import {onBeforeRouteLeave,onBeforeRouteUpdate} from 'vue-router'
import {type DirectoryItem,modelGroup,groupForPurpose,supports} from '../../../../shared/model-groups'
import {modelScopes,type ModelLimits,type ModelScope} from '../../../../shared/model-limits'
import {api} from '../../services/auth'
import {useAuthStore} from '../../stores/auth'
const directory=ref<DirectoryItem[]>([]),baseline=ref('')
const discard=async()=>!busy.value&&(!baseline.value||baseline.value===JSON.stringify(limits.value)||await discardChanges('本次调整的模型范围还没有保存。'))
async function reloadLimits(){if(await discard())await load()}
onBeforeRouteLeave(discard)
onBeforeRouteUpdate((to,from)=>to.query.tab===from.query.tab||discard())
const auth=useAuthStore(),scope=ref<ModelScope>('text'),search=ref(''),limits=ref<ModelLimits>({}),catalog=ref<string[]>([])
const busy=ref(false),version=ref(0),message=ref(''),error=ref('')
const selected=computed(()=>limits.value[scope.value])
const matches=computed(()=>{
 const known=new Map(directory.value.map(m=>[m.id,m.classification]))
 const available=catalog.value.filter(id=>{
  const category=known.get(id)
  const purpose=scope.value==='topics'?'text':scope.value
  if(category)return purpose==='images'?supports(category,'image_generation')||supports(category,'image_edit'):supports(category,purpose)
  const group=modelGroup({id})
  return !group||group===groupForPurpose(purpose)
 })
 return [...new Set([...(selected.value??[]),...available])].filter(id=>id.toLowerCase().includes(search.value.trim().toLowerCase()))
})
function update(ids?:string[]){
 if(ids===undefined)delete limits.value[scope.value]
 else limits.value[scope.value]=[...new Set(ids)]
 message.value=''
}
async function load(save=false){
 if(busy.value)return
 busy.value=true;message.value='';error.value=''
 try{
  if(!save)directory.value=(await api<{items:DirectoryItem[]}>('/admin/model-classification')).items??[]
  const data=await api<{limits:ModelLimits;models:string[];version:number}>('/admin/model-limits',save?{method:'PUT',csrf:auth.csrfToken,body:{limits:limits.value,expectedVersion:version.value}}:{})
  limits.value=data.limits;baseline.value=JSON.stringify(data.limits);catalog.value=data.models;version.value=data.version
  if(save)message.value='模型限制已保存'
 }catch(e){error.value=e instanceof Error?e.message:'读取配置失败'}finally{busy.value=false}
}
onMounted(()=>load())
</script>
<template>
<section class="glass-panel admin-section limits">
 <h2>创作模型限制</h2>
 <p class="data-help">按功能选择允许的模型 ID，用户只能选择已绑定且符合用途限制的模型。未发布模型即使勾选也不会自动上架。文案规则同时用于整篇文案和图片规划，图片规则覆盖生图与参考图编辑。热门标题单独设置。</p>
 <fieldset :disabled="busy||!version">
  <nav><button v-for="(name,key) in modelScopes" :key="key" :aria-pressed="scope===key" @click="scope=key;search=''">{{name}} · {{limits[key]?.length??'不限'}}</button></nav>
  <div class="modes"><label><input type="radio" name="model_scope" :checked="!selected" @change="update()"> 不限制</label>
  <label><input type="radio" name="model_scope" :checked="!!selected" @change="update([])"> 仅允许勾选的模型</label></div>
  <template v-if="selected">
   <div class="modes">
    <input v-model="search" type="search" placeholder="搜索模型 ID，如 gemini、gpt">
    <button class="secondary-button" :disabled="!matches.length" @click="update([...selected,...matches])">勾选搜索结果</button>
    <button class="text-button" @click="update([])">清空选择</button>
   </div>
   <div class="models"><label v-for="id in matches" :key="id"><input type="checkbox" :checked="selected.includes(id)" @change="update(selected.includes(id)?selected.filter(v=>v!==id):[...selected,id])">{{id}}</label>
    <span v-if="!matches.length">暂无匹配的模型，请先获取模型列表或添加模型。</span>
   </div>
   <small v-if="!selected.length">当前未勾选任何模型，保存后该功能将无法生成。</small>
  </template>
 </fieldset>
 <div class="modes"><button class="primary" :disabled="busy||!version" @click="load(true)">保存模型限制</button>
 <button class="secondary-button" :disabled="busy" @click="reloadLimits()">重新读取</button>
 <span role="status">{{message}}</span><span v-if="error" role="alert">{{error}}</span></div>
</section>
</template>
<style scoped>
.limits{margin:1rem 0}.limits fieldset{margin:0;padding:0;border:0;min-width:0}
.modes,.limits nav{display:flex;gap:12px;align-items:center;flex-wrap:wrap;margin-top:14px}
.limits nav button{padding:9px 12px;border:1px solid var(--lg-line);background:var(--lg-field);color:var(--lg-secondary);border-radius:9px;cursor:pointer}
.limits nav button[aria-pressed=true]{color:var(--lg-accent);background:var(--lg-tint);border-color:var(--lg-accent)}
.models{display:grid;grid-template-columns:repeat(auto-fill,minmax(min(100%,260px),1fr));gap:10px;overflow:auto;max-height:235px;margin-top:14px;border-radius:10px;padding:12px;background:var(--lg-raised)}
.limits label{display:flex;align-items:center;gap:7px;overflow-wrap:anywhere;font-size:14px}.limits input{accent-color:var(--lg-accent);flex:none}
.limits input[type=search]{padding:9px;border:1px solid var(--lg-line);border-radius:8px;width:min(100%,330px)}.limits small,.limits [role=alert]{color:var(--lg-accent)}
</style>

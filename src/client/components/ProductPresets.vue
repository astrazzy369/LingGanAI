<script setup lang="ts">
import {confirmAction} from '../services/decision'
import {computed,ref,onMounted,onBeforeUnmount} from 'vue'
import {api} from '../services/auth'
import {useAuthStore} from '../stores/auth'
import {categories,canonicalSubject,type ProductChoice,type Catalog} from '../../shared/product-creation'
import {editOf,type Controls,type Preset,type Subject} from '../../shared/shot-settings'
const props=defineProps<{choice?:ProductChoice;controls?:Controls;modelValue?:Subject;live?:boolean;disabled?:boolean}>()
const emit=defineEmits<{apply:[Preset];'update:modelValue':[Subject|undefined]}>()
const auth=useAuthStore(),epoch=auth.identityEpoch,abort=new AbortController()
const items=ref<Preset[]>([]),version=ref(-1),name=ref(''),busy=ref(false),message=ref(''),failed=ref(false)
const catalog=ref<Catalog>()
const path='/prompts/product-presets'
async function sync(updated?:Preset[]){
 if(busy.value||epoch!==auth.identityEpoch)return
 busy.value=true;failed.value=false;message.value=''
 try{
  const result=await api<{items:Preset[];version:number}>(path,{signal:abort.signal,...(updated?{method:'PUT',csrf:auth.csrfToken,body:{items:updated,version:version.value}}:{})})
  if(epoch!==auth.identityEpoch)return
  items.value=result.items.map(p=>({...p,...canonicalSubject(p.category,p.item)}));version.value=result.version
  if(updated){message.value='已保存';name.value=''}
  if(!props.choice&&!catalog.value)catalog.value=(await api<{catalog:Catalog}>('/prompts/product-catalog',{signal:abort.signal})).catalog
 }catch(e){failed.value=true;message.value=e instanceof Error?e.message:'读取常用方案失败'}
 finally{busy.value=false}
}
onMounted(()=>sync())
onBeforeUnmount(()=>abort.abort())
const selected=computed(()=>items.value.find(p=>p.name===name.value.trim()))
async function save(){
 if(!props.choice||!name.value.trim()||selected.value&&!await confirmAction('覆盖常用方案？','「'+name.value.trim()+'」已存在，保存后将覆盖原设置。','确认覆盖','warning'))return
 const {category,item}=props.choice
 sync([...items.value.filter(p=>p!==selected.value),{name:name.value.trim(),category,item,edit:editOf(props.choice,props.controls)}])
}
async function remove(){
 if(selected.value&&await confirmAction('删除常用方案？','已保存的任务不受影响。','删除方案','danger'))sync(items.value.filter(p=>p!==selected.value))
}
const subjects=computed(()=>Object.keys(categories).filter(k=>catalog.value?.[k]?.enabled)
 .flatMap(category=>['',...categories[category]].map(item=>({category,item}))))
const selectedSubject=computed(()=>props.modelValue?canonicalSubject(props.modelValue.category,props.modelValue.item):undefined)
const label=(s:Subject)=>[s.category,s.item].filter(Boolean).join(' / ')
function choose(e:Event){
 const select=e.target as HTMLSelectElement,key=select.value
 const sub=key.startsWith('@')?items.value[Number(key.slice(1))]:subjects.value.find(s=>label(s)===key)
 emit('update:modelValue',sub?{category:sub.category,item:sub.item}:undefined)
 select.value=sub?(!select.dataset.child?sub.category:label(sub)):''
}
</script>
<template>
 <div class="preset-box">
  <details v-if="choice">
   <summary>我的常用方案 <span>{{items.length}} / 30</span></summary>
   <small>仅保存类目、动作、幅度和精细设置，不保存图片或商品关联。</small>
   <div class="presets"><button v-for="p in items" :key="p.name" type="button" :aria-pressed="selected===p" @click="name=p.name">{{p.name}}</button></div>
   <input v-model="name" aria-label="方案名称" placeholder="输入新方案名称或点选已有方案" maxlength="32" @keydown.enter.prevent>
   <div class="presets">
    <button type="button" :disabled="!name.trim()||busy||version<0||failed||(!selected&&items.length>=30)" @click="save">{{selected?'覆盖方案':'保存方案'}}</button>
    <button v-if="selected" type="button" @click="emit('apply',selected)">应用方案</button>
    <button v-if="selected" :disabled="busy||failed" type="button" @click="remove">删除</button>
   </div>
  </details>
  <template v-else>
   <label>{{live?'商品类目':'一级类目'}}
    <select :disabled="disabled||busy" :value="selectedSubject?.category??''" @change="choose">
     <option value="">{{live?'自动沿用每张图的类目':'跟随笔记主题'}}</option>
     <option v-if="selectedSubject&&!subjects.some(s=>s.category===selectedSubject!.category)" :value="selectedSubject.category">{{selectedSubject.category}}（已停用）</option>
     <optgroup v-if="items.length" label="从常用方案复用类目"><option v-for="(p,i) in items" :key="p.name" :value="'@'+i">{{p.name}} · {{label(p)}}</option></optgroup>
     <option v-for="s in subjects.filter(s=>!s.item)" :key="label(s)">{{label(s)}}</option>
    </select>
   </label>
   <label v-if="selectedSubject?.category&&categories[selectedSubject.category]?.length">二级类目
    <select data-child="true" :disabled="disabled||busy" :value="label(selectedSubject)" @change="choose">
     <option :value="selectedSubject.category">全部{{selectedSubject.category}}</option>
     <option v-for="item in categories[selectedSubject.category]" :key="item" :value="label({category:selectedSubject.category,item})">{{item}}</option>
    </select>
   </label>
   <small v-if="live">只复用商品保护规则，动态由本页设置。</small>
  </template>
  <small v-if="message" role="status">{{message}} <button v-if="failed" type="button" @click="sync()">重新加载</button></small>
 </div>
</template>
<style scoped>
.preset-box{display:grid;gap:5px;min-width:0;font-size:13px;color:var(--lg-text)}
.preset-box summary{cursor:pointer;font-weight:600}.preset-box summary span{float:right;color:var(--lg-muted);font-weight:400}
.preset-box label{display:grid;grid-template-columns:66px minmax(0,1fr);align-items:center;gap:6px}
.preset-box small{display:block;color:var(--lg-muted);line-height:1.6;margin-top:4px}
.preset-box input,.preset-box select,.preset-box button{min-width:0;max-width:100%;border:1px solid var(--lg-line);background:var(--lg-field);border-radius:6px;padding:6px;font-size:12px}
.preset-box input{width:100%}.presets{display:flex;flex-wrap:wrap;gap:5px;margin:7px 0}.presets button{overflow-wrap:anywhere;cursor:pointer}
.presets button[aria-pressed=true]{background:var(--lg-tint);border-color:var(--lg-accent);color:var(--lg-accent)}
</style>

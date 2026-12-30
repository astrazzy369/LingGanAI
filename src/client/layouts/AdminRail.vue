<script setup lang="ts">
import {ref,computed,watch,onMounted,onBeforeUnmount} from 'vue'
import {useRoute} from 'vue-router'
import {adminGroups,overview,currentAdminLink,adminUrl,workspaceFor,workspaces} from './admin-menu'

const props=defineProps<{mobile:boolean}>()
const emit=defineEmits<{close:[]}>()
const route=useRoute()

const current=computed(()=>currentAdminLink(route))
const expanded=ref('')
const query=ref(''),field=ref<HTMLInputElement>()
const term=computed(()=>query.value.trim().toLowerCase())
const groups=computed(()=>adminGroups.map(g=>{
 const items=term.value?g.items.filter(i=>
  [g.name,workspaceFor(i)?.name,i.label,i.keywords].join(' ').toLowerCase().includes(term.value)):
  workspaces.filter(w=>g.items.includes(w.home)).map(w=>w.home)
 return {...g,items,active:g.items.includes(current.value)}
}).filter(g=>g.items.length))
const matches=(item:typeof overview)=>term.value?item===current.value:workspaceFor(item)===workspaceFor(current.value)
const showHome=computed(()=>!term.value||('管理总览 首页 数据看板').includes(term.value))
function toggle(name:string){
 expanded.value=expanded.value===name?'':name
}
watch(()=>route.fullPath,()=>{
 query.value=''
 const group=adminGroups.find(g=>g.items.includes(current.value))
 expanded.value=group?.name??adminGroups[2].name
},{immediate:true})
function shortcut(e:KeyboardEvent){
 if(e.key==='Escape'&&props.mobile)emit('close')
 if(e.key==='/'&&!e.ctrlKey&&!e.metaKey&&!e.altKey&&!(e.target as HTMLElement)?.closest('input,textarea,select,[contenteditable]')&&field.value?.offsetWidth){
  e.preventDefault()
  field.value.focus()
 }
}
onMounted(()=>window.addEventListener('keydown',shortcut))
onBeforeUnmount(()=>window.removeEventListener('keydown',shortcut))
</script>
<template>
<aside class="rail" :class="{mobile}" id="admin-rail">
 <div class="identity"><RouterLink class="brand" to="/admin/dashboard"><span class="brand-mark"/>灵感AI</RouterLink><span class="tag">管理中心</span>
  <button type="button" class="close" aria-label="关闭导航" @click="emit('close')">×</button>
 </div>
 <label class="finder"><svg viewBox="0 0 24 24"><circle cx="10" cy="10" r="7"/><path d="m15 15 6 6"/></svg>
  <input ref="field" type="search" aria-label="搜索后台功能" placeholder="搜索后台功能" v-model="query" @keydown.esc.stop="query ? query='' : emit('close')">
  <kbd v-if="!query">/</kbd>
 </label>
 <nav aria-label="管理导航">
  <RouterLink v-if="showHome" class="row" :class="{selected:current===overview}" :to="adminUrl(overview)" @click="emit('close')">
   <svg viewBox="0 0 24 24"><path d="M3 3h7v8H3zM14 3h7v5h-7zM3 15h7v6H3zM14 12h7v9h-7z"/></svg>管理总览
  </RouterLink>
  <section v-for="g in groups" :key="g.name">
   <button class="row" type="button" :class="{active:g.active}" :aria-expanded="!!term||expanded===g.name" @click="toggle(g.name)" :disabled="!!term">
    <svg viewBox="0 0 24 24"><path :d="g.icon"/></svg>{{g.name}}<svg class="arrow" viewBox="0 0 24 24"><path d="m9 6 6 6-6 6"/></svg>
   </button>
   <div v-if="term||expanded===g.name" class="sub">
    <template v-for="item in g.items" :key="item.label">
     <RouterLink :class="{selected:matches(item)}" :aria-current="matches(item)?'page':undefined" aria-current-value="false" :to="adminUrl(item)" @click="emit('close');query=''">{{term?item.label:workspaceFor(item)?.name}}</RouterLink>
    </template>
   </div>
  </section>
  <p v-if="!groups.length&&!showHome">未找到相关功能</p>
 </nav>
 <RouterLink class="back" to="/app/home"><svg viewBox="0 0 24 24"><path d="M14 4h6v16h-6M4 12h12M9 7l-5 5 5 5"/></svg>返回工作台</RouterLink>
</aside>
</template>
<style scoped>
.rail{height:100dvh;display:flex;flex-direction:column;position:sticky;top:0;background:#141517;border-right:1px solid var(--lg-line);padding:0 14px;min-width:0;box-sizing:border-box}
.identity,.row,.finder,.back{display:flex;align-items:center;gap:11px}
.identity{height:74px;flex-shrink:0;padding:0 9px}
.identity .brand{font-size:21px;color:white;white-space:nowrap}
.identity .brand-mark{width:29px;height:29px}
.tag,kbd{font-size:11px;color:var(--lg-muted);border:1px solid var(--lg-line);border-radius:5px;padding:2px 6px}
svg{fill:none;stroke:currentColor;stroke-width:1.65;stroke-linecap:round;stroke-linejoin:round;width:18px;height:18px;flex-shrink:0}
.finder{border:1px solid var(--lg-line);background:var(--lg-raised);border-radius:10px;padding:0 11px;color:var(--lg-muted);margin:2px 4px 18px;height:38px;flex-shrink:0;gap:8px}
.finder:focus-within{border-color:var(--lg-accent)}
.finder input{width:0;flex:1;min-width:0;padding:0;border:none;background:none!important;font:inherit;font-size:13px;outline:none!important}
nav{overflow:auto;scrollbar-width:thin;scrollbar-color:#393a3d transparent;flex:1}
.row,.back,.sub a,.close{box-sizing:border-box;color:var(--lg-secondary);text-decoration:none;font-size:14px;border:0;background:transparent;cursor:pointer}
.row,.back{width:100%;height:42px;border-radius:9px;padding:0 13px;margin:3px 0;font-weight:550}
.row:disabled{opacity:1;cursor:default}
.row.active{color:white}
.arrow{margin-left:auto;width:14px;transition:transform .16s}
[aria-expanded=true] .arrow{transform:rotate(90deg)}
.sub{border-left:1px solid var(--lg-line);margin:4px 0 9px 22px;padding-left:10px;display:grid;gap:2px}
.sub a{padding:9px 12px;border-radius:8px;font-size:13px;line-height:1.4}
.row:hover,.sub a:hover,.back:hover{background:#ffffff09;color:white}
nav .selected,nav .selected:hover{background:var(--lg-tint);color:var(--lg-accent);font-weight:650}
.back{margin:12px 0 18px;border:1px solid var(--lg-line);justify-content:center;font-size:13px}
.close{display:none}
nav p{font-size:13px;text-align:center;color:var(--lg-muted)}
@media(max-width:900px){.rail{display:none}.rail.mobile{position:fixed;inset:0 auto 0 0;width:min(300px,86vw);z-index:2001;display:flex}.close{display:block;font-size:23px;margin-left:auto}}
</style>
<script setup lang="ts">
import {discardChanges} from '../services/decision'
import {computed,onBeforeUnmount,onMounted,ref,watch} from 'vue'
import {api} from '../services/auth'
import {useAuthStore} from '../stores/auth'
import {listTemplates,type TemplateCard} from '../services/inspiration-templates'

const props=defineProps<{categories:{id:string;name:string}[];source?:TemplateCard;initialCategory?:string}>()
const emit=defineEmits<{close:[];saved:[count:number]}>()
const auth=useAuthStore(),owner=auth.user?.id,epoch=auth.identityEpoch
const dialog=ref<HTMLDialogElement>(),busy=ref(false),error=ref('')
const titles=ref(''),category=ref(props.initialCategory??'')
const notes=ref<TemplateCard[]>([]),offset=ref<number|null>(null),query=ref(''),search=ref('')
const loading=ref(false),choosing=ref(false),noteError=ref('')
let controller:AbortController|undefined,alive=true
const active=()=>alive&&!!owner&&auth.user?.id===owner&&auth.identityEpoch===epoch
const normalized=computed(()=>[...new Set(titles.value.split(/\r?\n/).map(t=>t.trim()).filter(Boolean))])
const tooLong=computed(()=>normalized.value.some(t=>Array.from(t).length>120))
const valid=computed(()=>category.value&&normalized.value.length>0&&normalized.value.length<=50&&!tooLong.value)
function add(note:TemplateCard){
 const text=(note.title||note.name).replace(/[\r\n]+/g,' ').trim()
 if(!normalized.value.includes(text))titles.value=[titles.value.trim(),text].filter(Boolean).join('\n')
 if(!category.value)category.value=props.categories.find(c=>c.id===note.categoryId)?.id??''
 choosing.value=false
}
async function readNotes(more=false){
 if(!active())return
 controller?.abort()
 const request=controller=new AbortController()
 loading.value=true
 noteError.value=''
 if(!more){search.value=query.value.trim();notes.value=[];offset.value=null}
 try{
  const page=await listTemplates({tab:'imported',sort:'newest',q:search.value,limit:12,offset:offset.value??0},request.signal)
  if(!active()||request.signal.aborted)return
  notes.value.push(...page.items.filter(n=>n.origin==='personal'&&n.importEntry))
  offset.value=page.nextOffset
 }catch(e){if(!request.signal.aborted)noteError.value=e instanceof Error?e.message:'笔记读取失败'}
 finally{if(!request.signal.aborted)loading.value=false}
}
function togglePicker(){
 choosing.value=!choosing.value
 if(choosing.value&&!notes.value.length)void readNotes()
}
async function publish(){
 if(!active()||busy.value||!valid.value)return
 busy.value=true
 error.value=''
 try{
  const result=await api<{saved:number}>(auth.user?.role==='admin'?'/admin/hot-titles':'/hot-titles',{method:'POST',csrf:auth.csrfToken,body:{categoryId:category.value,titles:normalized.value,published:true}})
  if(active())emit('saved',result.saved)
 }catch(e){if(active())error.value=e instanceof Error?e.message:'上架未完成，请重试'}
 finally{busy.value=false}
}
async function close(){
 if(!busy.value&&(!titles.value.trim()||await discardChanges('尚未上架的标题将丢失。')))emit('close')
}
onMounted(()=>{
 if(props.source)add(props.source)
 dialog.value?.showModal()
})
watch([()=>auth.user?.id,()=>auth.identityEpoch],()=>emit('close'),{flush:'sync'})
onBeforeUnmount(()=>{alive=false;controller?.abort();dialog.value?.close()})
</script>
<template>
 <Teleport to="body">
  <dialog ref="dialog" class="title-publisher" aria-label="添加热门标题" @cancel.prevent="close">
   <header><h2>添加热门标题</h2><button type="button" aria-label="关闭" :disabled="busy" @click="close">×</button></header>
   <fieldset :disabled="busy">
    <label>标题类目<select v-model="category"><option value="" disabled>选择类目</option><option v-for="c in categories" :key="c.id" :value="c.id">{{c.name}}</option></select></label>
    <div class="row"><label for="new-hot-titles">标题内容</label><button type="button" class="pick" :aria-expanded="choosing" @click="togglePicker">{{choosing?'收起笔记':'＋ 从我导入的笔记选择'}}</button></div>
    <section v-if="choosing">
     <form @submit.prevent="readNotes()"><input v-model="query" type="search" placeholder="搜索导入笔记" aria-label="搜索导入笔记"><button>搜索</button></form>
     <div class="notes">
      <button v-for="note in notes" :key="note.id" type="button" @click="add(note)">{{note.title||note.name}}</button>
      <small v-if="noteError||loading||!notes.length">{{noteError||(loading?'读取中…':'暂无匹配的导入笔记')}}</small>
      <button v-if="offset!==null&&!loading" class="pick" type="button" @click="readNotes(true)">加载更多</button>
     </div>
    </section>
    <textarea id="new-hot-titles" v-model="titles" rows="5" placeholder="输入或粘贴标题，每行一条"></textarea>
    <small :class="{warning:tooLong||normalized.length>50}">已填 {{normalized.length}} / 50 条，每条最多 120 字。重复标题会跳过。</small>
    <p>上架后所有用户均可使用这些标题。笔记正文、图片和分享链接不会公开。</p>
    <p v-if="error" role="alert" class="warning">{{error}}</p>
   </fieldset>
   <footer><button type="button" :disabled="busy" @click="close">取消</button><button type="button" class="confirm" :disabled="busy||!valid" @click="publish">{{busy?'上架中…':'确认上架'}}</button></footer>
  </dialog>
 </Teleport>
</template>
<style scoped>
.title-publisher{width:min(510px,94vw);padding:0;border:0;border-radius:16px;max-height:90dvh;color:var(--lg-text);font-size:14px;box-shadow:0 18px 64px #20203530}
.title-publisher[open]{display:flex;flex-direction:column}
dialog::backdrop{background:#19182766}
header,footer,.row,form{display:flex;gap:8px;align-items:center;justify-content:space-between}
header,footer{padding:14px 22px;border-bottom:1px solid var(--lg-line)}
h2{font-size:18px;margin:0}
button,select,input,textarea{color:inherit;font:inherit;border:1px solid var(--lg-line);border-radius:8px;background:var(--lg-field);padding:9px 12px;box-sizing:border-box}
button{cursor:pointer}
button:disabled{opacity:.48;cursor:default}
header button,.pick{border:0;padding:5px 0;color:var(--lg-accent)}
header button{font-size:22px;color:var(--lg-secondary)}
fieldset{padding:20px 22px 10px;min-width:0;min-height:0;overflow:auto;border:none;margin:0}
label{font-weight:600}
select,textarea{display:block;width:100%;margin:8px 0 12px;font-weight:400}
textarea{line-height:1.6;resize:vertical}
small,p,.pick{font-size:13px;line-height:1.65}
small,p{color:var(--lg-muted)}
.warning{color:var(--lg-danger)}
section{background:var(--lg-raised);padding:10px;border-radius:10px;margin-top:6px}
form input{flex:1;min-width:0}
.notes{max-height:170px;overflow:auto;margin-top:6px}
.notes button{display:block;width:100%;text-align:left;border:none;background:transparent;overflow-wrap:anywhere}
.notes button:hover{background:var(--lg-field);color:var(--lg-accent)}
footer{border-top:1px solid var(--lg-line);justify-content:flex-end}
.confirm{background:var(--lg-accent-fill);color:white;border-color:var(--lg-accent)}
</style>

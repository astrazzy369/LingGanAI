<script setup lang="ts">
import DisplayPreview from './DisplayPreview.vue'
import {previewUrl} from '../services/preview'
import {computed,onBeforeUnmount,onMounted,ref} from 'vue'
import {useAuthStore} from '../stores/auth'
import {api,ApiError} from '../services/auth'
import {getTemplate,type TemplateCard,type TemplateCategory,type TemplateDetail} from '../services/inspiration-templates'

const props=defineProps<{mode:'templates'|'titles';cards:TemplateCard[];categories:TemplateCategory[]}>()
const emit=defineEmits<{close:[completed:string[],message:string]}>()
const templates=props.mode==='templates'
const heading=templates?'批量上架精选模板':'批量加入热门标题'
const auth=useAuthStore(),owner=auth.user?.id,epoch=auth.identityEpoch,controller=new AbortController()
const active=()=>!controller.signal.aborted&&auth.user?.id===owner&&auth.identityEpoch===epoch&&auth.user?.role==='admin'
const dialog=ref<HTMLDialogElement>(),busy=ref(false),reading=ref(templates),progress=ref(''),bulk=ref('')
type Row={card:TemplateCard;title:string;category:string;images:TemplateDetail['images'];indexes:number[];selected:boolean;status:'ready'|'saved'|'duplicate'|'error';error:string}
const rows=ref<Row[]>(props.cards.map(card=>({
 card,title:(card.title||card.name).replace(/[\r\n]+/g,' ').trim(),
 category:props.categories.find(c=>c.id===card.categoryId)?.id??'',images:[],indexes:[],selected:true,status:'ready',error:''
})))
const finished=(r:Row)=>r.status==='saved'||r.status==='duplicate'
function issue(r:Row){
 if(templates&&!r.indexes.length)return '请选择可用图片'
 if(templates&&r.indexes.length>9)return '每篇最多 9 张'
 if(!templates&&(!r.title.trim()||Array.from(r.title.trim()).length>120))return '标题需要 1 至 120 字'
 return r.category?'':'请选择类目'
}
const pending=computed(()=>rows.value.filter(r=>!finished(r)&&r.selected))
const ready=computed(()=>pending.value.filter(r=>!issue(r)))
const completed=computed(()=>rows.value.filter(finished))
const summary=computed(()=>{
 const saved=rows.value.filter(r=>r.status==='saved').length
 const skipped=completed.value.length-saved
 const failed=rows.value.filter(r=>r.status==='error').length
 return (templates?'已上架 ':'已加入 ')+saved+' 篇'+(skipped?'，重复跳过 '+skipped+' 篇':'')+(failed?'，未完成 '+failed+' 篇':'')
})
function setCategory(){
 if(!bulk.value)return
 for(const r of pending.value)r.category=bulk.value
 bulk.value=''
}
function close(){
 if(!busy.value)emit('close',completed.value.map(r=>r.card.id),completed.value.length?summary.value:'')
}
async function readPictures(){
 for(const row of rows.value){
  if(!active())return
  try{
   const detail=await getTemplate(row.card.id,'personal',controller.signal)
   if(!active())return
   if(!detail.importEntry||detail.version!==row.card.version)throw Error('笔记已更新，请刷新后重新选择')
   row.images=detail.images.filter(i=>i.available)
   row.indexes=row.images.slice(0,9).map(i=>i.index)
   if(!row.indexes.length)throw Error('无可用原图，请重新导入')
  }catch(e){
   if(!active())return
   row.error=(e as Error).message
   row.status='error'
  }
 }
 reading.value=false
}
async function submitTitles(queue:Row[]){
 const groups=new Map<string,Row[]>()
 for(const row of queue){
  const group=groups.get(row.category)??[]
  group.push(row)
  groups.set(row.category,group)
 }
 let count=0
 for(const [categoryId,group] of groups){
  for(let pos=0;pos<group.length;pos+=50){
   if(!active())return
   const part=group.slice(pos,pos+50)
   progress.value='正在处理 '+(count+1)+'–'+(count+part.length)+' / '+queue.length
   try{
    const result=await api<{inserted:string[]}>('/admin/hot-titles',{method:'POST',signal:controller.signal,csrf:auth.csrfToken,confirmed:true,
     body:{titles:part.map(r=>r.title.trim()),categoryId,published:true,importBatch:true}})
    const inserted=new Set(result.inserted)
    for(const row of part){
     row.error=''
     row.status=inserted.delete(row.title.trim())?'saved':'duplicate'
    }
   }catch(e){
    if(!active())return
    for(const row of part){row.status='error';row.error=(e as Error).message}
    if(!(e instanceof ApiError)||[401,403,429].includes(e.status)||e.status>=500)return
   }
   count+=part.length
  }
 }
}
async function submit(){
 if(!active()||busy.value||reading.value||!ready.value.length)return
 const queue=[...ready.value]
 busy.value=true
 try{
  if(!templates)return await submitTitles(queue)
  for(const [i,row] of queue.entries()){
   if(!active())return
   progress.value='正在处理 '+(i+1)+' / '+queue.length
   row.error=''
   const options={method:'POST',signal:controller.signal,csrf:auth.csrfToken,confirmed:true}
   try{
     const result=await api<{duplicate:boolean}>('/admin/inspiration-templates/publish-import',{...options,body:{
      postId:row.card.id,expectedVersion:row.card.version,categoryId:row.category,indexes:[...row.indexes].sort((a,b)=>a-b)
     }})
     row.status=result.duplicate?'duplicate':'saved'
   }catch(e){
    if(!active())return
    if(e instanceof ApiError&&e.code==='DUPLICATE_IMPORT'){row.status='duplicate';continue}
    row.status='error'
    row.error=(e as Error).message
    if(!(e instanceof ApiError)||[401,403,429].includes(e.status)||e.status>=500)break
   }
  }
 }finally{busy.value=false;progress.value=''}
}
onMounted(()=>{dialog.value?.showModal();if(templates)void readPictures()})
onBeforeUnmount(()=>{controller.abort();dialog.value?.close()})
</script>

<template>
 <Teleport to="body">
  <dialog class="import-batch" ref="dialog" :aria-label="heading" @cancel.prevent="close">
   <header><h2>{{heading}}</h2><button type="button" aria-label="关闭批量操作" :disabled="busy" @click="close">×</button></header>
   <div class="instructions">
    <p>{{templates?'每篇生成一个公共模板，包含原标题、正文、话题和所选图片。默认选中前 9 张可用图，可取消后换选。请确认有权公开。':'只公开标题，可逐条修改。每条最多 120 字，不会发布正文或图片。'}} 原笔记保持私有。</p>
    <label>统一类目
     <select v-model="bulk" aria-label="批量设置类目" :disabled="busy||!pending.length" @change="setCategory">
      <option value="">应用到勾选项</option><option v-for="c in categories" :key="c.id" :value="c.id">{{c.name}}</option>
     </select>
    </label>
   </div>
   <div class="batch-list">
    <article v-for="r in rows" :key="r.card.id" :class="{done:finished(r)}">
     <div class="note-line">
      <input type="checkbox" v-model="r.selected" :disabled="busy||finished(r)" :aria-label="'本次处理 '+r.card.name">
      <strong v-if="templates">{{r.title}}</strong>
      <input v-else type="text" v-model="r.title" :aria-label="'标题 '+r.card.name" :disabled="busy||finished(r)">
      <select v-model="r.category" :aria-label="'类目 '+r.card.name" :disabled="busy||finished(r)">
       <option value="">选择类目</option><option v-for="c in categories" :key="c.id" :value="c.id">{{c.name}}</option>
      </select>
     </div>
     <template v-if="templates">
      <details v-if="r.card.body||r.card.topics?.length"><summary>查看正文和话题</summary><p>{{r.card.body}} {{r.card.topics?.join(' · ')}}</p></details>
      <div class="pics" v-if="r.images.length">
       <button type="button" v-for="image in r.images" :key="image.index" :aria-pressed="r.indexes.includes(image.index)" :aria-label="'选择第 '+(image.index+1)+' 张图'"
        :disabled="busy||finished(r)||(!r.indexes.includes(image.index)&&r.indexes.length>=9)"
        @click="r.indexes=r.indexes.includes(image.index)?r.indexes.filter(n=>n!==image.index):[...r.indexes,image.index]">
        <DisplayPreview decoding="async" :src="previewUrl(image.url)" alt="" loading="lazy"/><span>{{image.index+1}}</span>
       </button>
       <small>已选 {{r.indexes.length}} / {{r.card.imageCount}} 张{{r.images.length<r.card.imageCount?'，缺失图片已排除':''}}</small>
      </div>
     </template>
     <small v-if="finished(r)">{{r.status==='duplicate'?'重复，已跳过':templates?'已上架':'已加入'}}</small>
     <small class="problem" v-else-if="r.error||(!reading&&r.selected&&issue(r))">{{r.error||issue(r)}}</small>
    </article>
   </div>
   <footer>
    <div role="status">{{reading?'正在读取图片…':progress||(completed.length||rows.some(r=>r.error)?summary:'已勾选 '+pending.length+' 篇')}}<br v-if="!busy&&!reading&&pending.length>ready.length"><span v-if="!busy&&!reading&&pending.length>ready.length">有 {{pending.length-ready.length}} 篇待补充，本次不提交</span></div>
    <button type="button" :disabled="busy" @click="close">{{completed.length?'完成':'取消'}}</button>
    <button v-if="pending.length" class="confirm" type="button" :disabled="busy||reading||!ready.length" @click="submit">{{templates?'确认上架':'确认加入'}} {{ready.length}} 篇</button>
   </footer>
  </dialog>
 </Teleport>
</template>

<style scoped>
.import-batch{margin:auto;padding:0;width:min(760px,94vw);max-height:90dvh;border:1px solid var(--lg-line);border-radius:16px;color:var(--lg-text);background:var(--lg-surface);font-size:14px}
.import-batch[open]{display:flex;flex-direction:column}
dialog::backdrop{background:#11141d88;backdrop-filter:blur(4px)}
header,footer,.instructions,.note-line,.pics{display:flex;align-items:center;gap:10px}
header,footer,.instructions{padding:14px 20px;justify-content:space-between;flex-wrap:wrap}
header,article{border-bottom:1px solid var(--lg-line)}
h2{font-size:18px;margin:0}
p{font-size:13px;line-height:1.65;margin:0;color:var(--lg-muted);white-space:pre-wrap;overflow-wrap:anywhere}
.instructions{background:var(--lg-raised)}.instructions p{flex:1 1 330px}
button,select,input[type=text]{font:inherit;min-width:0;border:1px solid var(--lg-line);background:var(--lg-field);color:inherit;padding:8px 10px;border-radius:8px}
button,select,summary{cursor:pointer}button:disabled,select:disabled,input:disabled{opacity:.55;cursor:default}
header button{font-size:20px;padding:2px 9px}
.batch-list{overflow:auto;overscroll-behavior:contain;min-height:100px}
article{padding:14px 20px}.note-line strong,input[type=text]{flex:1;overflow-wrap:anywhere}
input[type=checkbox]{accent-color:var(--lg-accent);width:16px;height:16px;flex:none}
details,.pics,article>small{margin:9px 0 0 26px}summary,small,footer div{color:var(--lg-muted);font-size:12px}
.pics{flex-wrap:wrap;gap:6px}.pics button{position:relative;width:48px;aspect-ratio:3/4;padding:0;overflow:hidden;border:2px solid transparent;opacity:.5}
.pics button[aria-pressed=true]{border-color:var(--lg-accent);opacity:1}img{display:block;width:100%;height:100%;object-fit:cover}
.pics span{position:absolute;right:0;bottom:0;background:#111a;color:white;padding:2px 4px;font-size:11px}
article>small{display:block;color:var(--lg-accent)}.problem{color:#db8646}.done{background:var(--lg-tint)}
footer{border-top:1px solid var(--lg-line);justify-content:flex-end}footer div{margin-right:auto;line-height:1.6}
.confirm{background:var(--lg-action);color:var(--lg-inverse);font-weight:600}
@media(max-width:540px){.note-line{flex-wrap:wrap}.note-line select{margin-left:26px;width:calc(100% - 26px)}header,footer,article,.instructions{padding:12px}}
</style>

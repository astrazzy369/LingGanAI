<script setup lang="ts">
import {confirmAction} from '../services/decision'
import PointPrice from './PointPrice.vue'
import JobProgress from './JobProgress.vue'
import {queuedRun,jobs,activeJob,progressLabel} from '../services/studio-jobs'
import {useGenerationPoints} from '../services/generation-points'
import {computed,onBeforeUnmount,ref,watch} from 'vue'
import {ApiError,api} from '../services/auth'
import {useAuthStore} from '../stores/auth'
import type {Mapping} from '../services/providers'
import type {BusinessRecord} from '../services/business'
import {validVariant,titleSize} from '../../../shared/title-variants'
import MobileShareButton from './MobileShareButton.vue'

interface Batch{id:string;taskId:string;createdAt:number;reference:string;sourceId:string;direction:string;titles:string[];version:number;status:string;baseId:string}
const props=defineProps<{taskId:string;sourceId:string;reference:string;model?:Mapping;count:string;locked:boolean;actionTarget:string;favoriteRevision:number;prepare:()=>Promise<BusinessRecord>}>()
const emit=defineEmits<{busy:[state:boolean];favorite:[]}>()
const auth=useAuthStore(),owner=auth.user?.id,epoch=auth.identityEpoch
const root='/hot-titles/variants',storage='studio.title-variants:'+owner+':'+props.taskId
const batches=ref<Batch[]>([]),batchId=ref(''),liked=ref<string[]>([]),selected=ref<number[]>([])
const loading=ref(false),busy=ref(false),more=ref(false),error=ref(''),notice=ref('')
const edit=ref(-1),draft=ref(''),pending=ref(''),copyDone=ref(''),retrying=ref(-1)
let alive=true,turn=0,timer:ReturnType<typeof setTimeout>
const active=()=>alive&&auth.user?.id===owner&&epoch===auth.identityEpoch
const batch=computed(()=>batches.value.find(b=>b.id===batchId.value))
const sameSource=computed(()=>batch.value?.sourceId===props.sourceId&&batch.value?.reference===props.reference)
const ticket=computed(()=>jobs.value.find(j=>j.taskId===props.taskId&&j.kind==='variants'&&activeJob(j)))
watch(ticket,(current,old)=>{if(old&&!current&&!busy.value&&active())void history()})
const disabled=computed(()=>props.locked||busy.value||loading.value||!!ticket.value)
const chosen=computed(()=>batch.value?.titles.filter((_,i)=>selected.value.includes(i))??[])
const {pointLabel,verify}=useGenerationPoints(()=>[{module:'titles',model:props.model,count:1}],error)
const ready=computed(()=>!disabled.value&&edit.value<0&&!pending.value&&!!props.model)
function mark(value:string){
 pending.value=value
 try{if(value)sessionStorage.setItem(storage,value);else sessionStorage.removeItem(storage)}catch{}
}
function inform(e:unknown){error.value=e instanceof Error?e.message:'操作未完成，请重试'}
function pick(id:string){
 batchId.value=id
 selected.value=batch.value?.titles.map((_,i)=>i)??[]
 edit.value=-1
 copyDone.value=notice.value=''
 try{sessionStorage.setItem(storage+':view',id)}catch{}
}
function chooseSource(){
 let saved=''
 try{saved=sessionStorage.getItem(storage+':view')??''}catch{}
 const matches=batches.value.filter(b=>b.sourceId===props.sourceId&&b.reference===props.reference)
 pick(matches.find(b=>b.id===saved)?.id??matches[0]?.id??'')
}
async function history(append=false,preferred=''){
 const round=++turn
 loading.value=true
 error.value=''
 const offset=append?batches.value.length:0
 try{
  const data=await api<{items:Batch[];liked:string[];more:boolean}>(root+'?'+new URLSearchParams({taskId:props.taskId,offset:String(offset)}))
  if(!active()||turn!==round)return
  batches.value=append?[...batches.value,...data.items.filter(i=>!batches.value.some(b=>b.id===i.id))]:data.items
  liked.value=append?[...new Set([...liked.value,...data.liked])]:data.liked
  more.value=data.more
  if(!append){if(preferred&&batches.value.some(b=>b.id===preferred))pick(preferred);else chooseSource()}
 }catch(e){if(active()&&turn===round)inform(e)}
 finally{if(active()&&turn===round)loading.value=false}
}
function lock(value:boolean){busy.value=value;emit('busy',value)}
async function accept(data:Batch){
 if(!active())return
 if(data.status==='submitted'){notice.value='还在生成，请稍后查询。';return}
 mark('')
 if(data.status!=='succeeded'){error.value='未得到符合要求的标题，请核对模型记录。已保留之前的批次。';return}
 await history(false,data.id)
}
async function generate(index?:number){
 if(!ready.value||!props.model)return
 const source=sameSource.value?batch.value:undefined
 if(index!==undefined&&!source)return
 const {modelId,credentialVersion,version:mappingVersion}=props.model
 retrying.value=index??-1
 error.value=notice.value=''
 lock(true)
 try{
  if(!await verify()||!active())return
  const task=await props.prepare()
  if(!active()||task.id!==props.taskId)return
  const body={taskId:task.id,expectedVersion:task.version,modelId,credentialVersion,mappingVersion,idempotencyKey:crypto.randomUUID(),
   ...(source?{baseId:source.id,baseVersion:source.version,index}:{})}
  mark(body.idempotencyKey)
  await accept(await queuedRun<Batch>('variants',body,()=>{mark('');emit('busy',false)},active))
 }catch(e){
  if(!active())return
  if(e instanceof ApiError&&e.status>=400&&e.status<500&&e.status!==408)mark('')
  inform(e)
 }finally{if(active()){retrying.value=-1;lock(false)}}
}
async function check(){
 if(!pending.value||disabled.value)return
 lock(true)
 error.value=notice.value=''
 try{await accept(await api<Batch>(root+'/requests/'+pending.value))}
 catch(e){if(active())inform(e)}finally{if(active())lock(false)}
}
async function change(index:number,favorite?:boolean){
 const current=batch.value
 if(disabled.value||!current)return
 lock(true)
 error.value=notice.value=''
 try{
  const fields={version:current.version,index}
  if(favorite===undefined){
   const data=await api<Batch>(root+'/'+current.id,{method:'PATCH',body:{...fields,title:draft.value.trim()},csrf:auth.csrfToken})
   if(active()){Object.assign(current,data);edit.value=-1;notice.value='已保存编辑'}
  }else{
   await api(root+'/'+current.id,{method:'PUT',body:{...fields,favorite},csrf:auth.csrfToken})
   if(!active())return
   const title=current.titles[index]!
   liked.value=favorite?[...liked.value,title]:liked.value.filter(t=>t!==title)
   emit('favorite')
  }
 }catch(e){if(active())inform(e)}finally{if(active())lock(false)}
}
async function copy(text:string,id:string){
 try{await navigator.clipboard.writeText(text);copyDone.value=id;clearTimeout(timer);timer=setTimeout(()=>copyDone.value='',1600)}
 catch{error.value='复制失败，请手动选择标题复制'}
}
async function forget(){
 if(await confirmAction('清除提交标记？','请先核对调用记录。清除标记不会取消已提交的请求，再次生成可能产生费用。','清除标记','warning'))mark('')
}
try{pending.value=sessionStorage.getItem(storage)??''}catch{}
watch(()=>props.sourceId,chooseSource)
watch(()=>props.favoriteRevision,()=>{if(!busy.value)void history(false,batchId.value)})
void history()
onBeforeUnmount(()=>{alive=false;turn++;clearTimeout(timer)})
</script>
<template>
 <section class="variants" aria-label="标题裂变结果">
  <Teleport :to="actionTarget" defer><button class="primary" type="button" :disabled="!ready" @click="generate()">{{busy&&pending?'正在生成…':(sameSource?'换一批 · ':'一键裂变 ')+count+' 条标题'}}<PointPrice v-if="!busy" :price="pointLabel"/></button></Teleport>
  <JobProgress v-if="ticket" :label="progressLabel(ticket)" :waiting="ticket.state==='queued'"/>
  <div v-if="pending&&!busy"  class="pending">本次请求待确认，不会自动重发。<button :disabled="disabled" @click="check">查询结果</button><button @click="forget">清除标记</button></div>
  <p v-if="error" class="data-error" role="alert">{{error}} <button :disabled="disabled" @click="history()">刷新记录</button></p>
  <p v-if="notice" role="status">{{notice}}</p>
  <header v-if="batches.length">
   <strong>历史批次</strong>
   <select aria-label="历史批次" :value="batchId" :disabled="disabled||edit>=0" @change="pick(($event.target as HTMLSelectElement).value)">
    <option value="" disabled>选择历史结果</option>
    <option v-for="(b,i) in batches" :key="b.id" :value="b.id">{{i===0?'最新 · ':''}}{{new Date(b.createdAt).toLocaleString('zh-CN')}} · {{b.titles.length}}条 · {{b.direction}} · {{b.reference}}</option>
   </select>
   <button v-if="more" :disabled="disabled" @click="history(true)">更早</button>
  </header>
  <div v-if="busy&&pending" role="status" class="working">{{retrying>=0?'正在重做第 '+(retrying+1)+' 条':'正在创作 '+count+' 条标题'}}<PointPrice v-if="!busy" :price="pointLabel"/>…</div>
  <div v-if="!batch&&!busy" class="intro"><b>{{loading?'正在读取记录…':'从一个标题，换出不同角度'}}</b><p>选择裂变方向和数量，点击「一键裂变」。生成后可逐条编辑、复制或收藏。</p></div>
  <MobileShareButton v-if="!batch" title-list :asset-ids="[]" disabled/>
  <template v-if="batch">
   <p v-if="!sameSource">这批结果来自「{{batch.reference}}」。重新选择对应原题即可重做。</p>
   <header><span>{{batch.direction}} · 已选 {{chosen.length}} / {{batch.titles.length}}</span>
    <button :disabled="disabled" @click="selected=chosen.length===batch.titles.length?[]:batch.titles.map((_,i)=>i)">{{chosen.length===batch.titles.length?'取消全选':'全选'}}</button>
   </header>
   <article v-for="(title,i) in batch.titles" :key="batch.id+i" :class="{picked:selected.includes(i)}">
    <header><label><input v-model="selected" type="checkbox" :value="i" :disabled="disabled" :aria-label="'选择第'+(i+1)+'条'">{{String(i+1).padStart(2,'0')}}</label>
     <button class="heart" :class="{liked:liked.includes(title)}" :disabled="disabled||edit>=0" :aria-pressed="liked.includes(title)" @click="change(i,!liked.includes(title))">{{liked.includes(title)?'♥ 已收藏':'♡ 收藏'}}</button>
    </header>
    <template v-if="edit===i">
     <input v-model="draft" class="edit" aria-label="修改标题" :disabled="disabled" @keydown.esc="edit=-1" @keydown.enter.prevent="validVariant(draft.trim())&&change(i)">
     <footer><span>{{titleSize(draft.trim())}} / 20</span><button :disabled="disabled" @click="edit=-1">取消</button><button class="adopt" :disabled="disabled||!validVariant(draft.trim())" @click="change(i)">保存修改</button></footer>
    </template>
    <template v-else>
     <h3>{{title}}</h3>
     <footer><button @click="copy(title,String(i))">{{copyDone===String(i)?'✓ 已复制':'复制'}}</button>
      <button :disabled="disabled||edit>=0" @click="draft=title;edit=i">编辑</button>
      <button :disabled="!ready||!sameSource" @click="generate(i)">重新生成<PointPrice :price="pointLabel"/></button>
     </footer>
    </template>
   </article>
   <div class="delivery">
    <MobileShareButton title-list :asset-ids="[]" :copy-run-id="batch.id" :topics="chosen" :disabled="disabled||!chosen.length||edit>=0"/>
    <button class="copy-all" :disabled="!chosen.length||edit>=0" @click="copy(chosen.join('\n'),'all')">{{copyDone==='all'?'✓ 已复制':'复制已选 '+chosen.length+' 条'}}</button>
   </div>
  </template>
 </section>
</template>
<style scoped>
.variants{display:flex;flex-direction:column;gap:12px;min-width:0;font-size:13px;color:var(--lg-text)}
.variants header,.variants footer,.delivery,.variants label{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
.variants header{justify-content:space-between;color:var(--lg-muted);font-size:12px}
.variants select,.edit{min-width:0;flex:1;background:var(--lg-field);border:1px solid var(--lg-line);border-radius:7px;padding:8px;color:var(--lg-text);font:inherit}
.variants article{padding:12px;border-radius:12px;border:1px solid var(--lg-line)}
.variants article.picked{border-color:var(--lg-edge);background:var(--lg-surface)}
.variants h3{font-size:15px;margin:8px 0 14px;line-height:1.5;overflow-wrap:anywhere}
.variants input[type=checkbox]{accent-color:var(--lg-accent);margin:0;width:16px;height:16px}
.variants .edit{width:100%;margin:10px 0;box-sizing:border-box}
.variants button:not(.mobile-share){cursor:pointer;border:0;background:none;color:var(--lg-secondary);font-size:12px;padding:5px 2px}
.variants button:hover,.variants button.liked{color:var(--lg-accent)}
.variants button.adopt{color:var(--lg-accent);background:var(--lg-tint);margin-left:auto;border-radius:7px;font-weight:600;padding:7px}
.variants button:disabled{cursor:default;opacity:.5}
.delivery{position:sticky;bottom:0;background:var(--lg-surface);border-top:1px solid var(--lg-line);padding:12px 0;z-index:1;margin-top:auto}
.variants .delivery button{padding:9px 12px;border:1px solid var(--lg-line);border-radius:8px;font-size:13px;font-weight:600}
.variants .delivery .mobile-share{background:var(--lg-accent-fill);border:1px solid var(--lg-accent);color:white}
.intro{padding:40px 12px;text-align:center;color:var(--lg-muted);line-height:1.8}
.intro b{color:var(--lg-text);font-size:15px}
.working,.pending{border-radius:10px;padding:12px;background:var(--lg-tint);color:var(--lg-accent)}
.working:before{content:'';display:inline-block;height:12px;width:12px;border:2px solid var(--lg-edge);border-top-color:currentColor;border-radius:50%;animation:turn .9s linear infinite;margin-right:8px}
@keyframes turn{to{transform:rotate(360deg)}}
</style>

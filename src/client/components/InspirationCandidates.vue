<script setup lang="ts">
import {confirmAction} from '../services/decision'
import {onBeforeUnmount,ref} from 'vue'
import {api} from '../services/auth'
import {useAuthStore} from '../stores/auth'

interface Candidate {
 noteId:string;revision:string;title:string;body:string;topics:string[];favorites:number;latest:number;images:string[]
}
defineProps<{categories:{id:string;name:string;enabled:boolean}[];disabled:boolean}>()
const emit=defineEmits<{published:[];busy:[boolean]}>()
const auth=useAuthStore(),root='/admin/inspiration-templates/candidates'
const controller=new AbortController(),signal=controller.signal
const expanded=ref(false),loading=ref(false),saving=ref(false),error=ref(''),message=ref('')
const items=ref<Candidate[]>([]),sort=ref('favorites'),next=ref<number|null>(null)
const dialog=ref<HTMLDialogElement>(),selected=ref<Candidate>(),categoryId=ref(''),name=ref(''),broken=ref(false)
async function load(append=false){
 if(loading.value||saving.value)return
 loading.value=true;error.value=''
 if(!append){items.value=[];next.value=null}
 try{
  const page=await api<{items:Candidate[];nextOffset:number|null}>(root+'?sort='+sort.value+'&offset='+(next.value??0),{signal})
  if(signal.aborted)return
  const known=new Set(items.value.map(item=>item.noteId))
  items.value.push(...page.items.filter(item=>!known.has(item.noteId)))
  next.value=page.nextOffset
 }catch(e){if(!signal.aborted)error.value=e instanceof Error?e.message:'读取候选失败'}
 finally{loading.value=false}
}
function toggle(){expanded.value=!expanded.value;if(expanded.value){message.value='';void load()}}
function open(item:Candidate){
 selected.value=item;name.value=Array.from(item.title).slice(0,100).join('')
 categoryId.value='';error.value='';message.value='';broken.value=false
 dialog.value?.showModal()
}
function close(){if(!saving.value){selected.value=undefined;dialog.value?.close()}}
async function submit(decision:'approve'|'reject'){
 const item=selected.value
 if(!item||saving.value)return
 if(decision==='reject'&&!await confirmAction('移出候选池？','该笔记将退出候选池，用户的私有笔记和收藏不受影响。','确认移出','danger'))return
 error.value='';saving.value=true;emit('busy',true)
 try{
  await api(root+'/'+item.noteId+'/review',{method:'POST',csrf:auth.csrfToken,signal,body:{
   revision:item.revision,decision,...(decision==='approve'?{name:name.value.trim(),categoryId:categoryId.value}:{})
  }})
  if(signal.aborted)return
  message.value=decision==='approve'?'已上架到精选模板，可在下方管理。':'已剔除候选，个人收藏保持不变。'
  dialog.value?.close();selected.value=undefined
  items.value=items.value.filter(row=>row.noteId!==item.noteId)
  if(next.value!==null)next.value=Math.max(0,next.value-1)
  if(decision==='approve')emit('published')
 }catch(e){if(!signal.aborted)error.value=e instanceof Error?e.message:'审核未完成，请刷新候选池'}
 finally{saving.value=false;if(!signal.aborted)emit('busy',false)}
}
onBeforeUnmount(()=>controller.abort())
</script>
<template>
 <section class="pool glass-panel">
  <button class="pool-head" type="button" :aria-expanded="expanded" @click="toggle">
   <strong>用户优质模板候选池</strong><span>待人工审核</span><b>{{expanded?'收起 ↑':'展开审核 ↓'}}</b>
  </button>
  <div v-if="expanded" class="pool-content">
   <div class="pool-tools"><p>同一笔记按收藏人数统计。仅审核通过后才会生成公共模板。</p>
    <select v-model="sort" aria-label="候选池排序" :disabled="loading" @change="load()"><option value="favorites">被收藏次数从高到低</option><option value="latest">最新收藏时间</option></select>
    <button class="secondary-button" type="button" :disabled="loading" @click="load()">刷新</button>
   </div>
   <p v-if="message" role="status" class="data-success">{{message}}</p>
   <p v-if="error&&!selected" role="alert" class="data-error">{{error}}</p>
   <article v-for="row in items" :key="row.noteId">
    <img v-if="row.images[0]" :src="row.images[0]" loading="lazy" alt="笔记封面"><span v-else class="unavailable">缺图</span>
    <div><strong>{{row.title||'未命名笔记'}}</strong><small>小红书 · {{row.noteId}} · 最新收藏于 {{new Date(row.latest).toLocaleString('zh-CN')}}</small></div>
    <b>{{row.favorites}} 人收藏</b>
    <button type="button" class="secondary-button" :disabled="disabled||saving" @click="open(row)">查看并审核</button>
   </article>
   <p v-if="loading">正在读取候选…</p><p v-else-if="!items.length&&!error&&next===null">暂无待审核的笔记</p>
   <button v-if="next!==null" class="secondary-button" :disabled="loading" @click="load(true)">加载更多候选</button>
  </div>
  <dialog ref="dialog" aria-label="审核候选笔记" @cancel.prevent="close">
   <form v-if="selected" @submit.prevent="submit('approve')">
    <header><h2>审核候选笔记</h2><button type="button" :disabled="saving" class="text-button" @click="close">关闭</button></header>
    <p>小红书 · {{selected.noteId}} · {{selected.favorites}} 人收藏</p>
    <div class="photos"><img v-for="(url,index) in selected.images" :key="url" :src="url" :alt="'原图 '+(index+1)" @error="broken=true"></div>
    <p v-if="!selected.images.length||broken" class="data-error">原图不全或已过期，暂不能上架。</p>
    <h3>{{selected.title}}</h3><div class="original">{{selected.body}}</div><p>{{selected.topics.map(t=>'#'+t).join(' ')}}</p>
    <label>模板标题<input v-model="name" required maxlength="100" :disabled="saving"></label>
    <label>风格类目<select v-model="categoryId" required :disabled="saving"><option value="">请选择风格类目</option><option v-for="c in categories.filter(c=>c.enabled)" :key="c.id" :value="c.id">{{c.name}}</option></select></label>
    <p>上架后所有用户可使用以上图文。请核对内容和使用授权，原分享链接与用户信息不会发布。</p>
    <p v-if="error" class="data-error" role="alert">{{error}}</p>
    <footer><button type="button" class="secondary-button" :disabled="saving" @click="submit('reject')">剔除候选</button><button class="primary" :disabled="saving||!categoryId||!name.trim()||broken||!selected.images.length">{{saving?'正在处理…':'审核通过并上架'}}</button></footer>
   </form>
  </dialog>
 </section>
</template>
<style scoped>
.pool{margin:0 0 20px;padding:18px 22px}.pool-head,.pool-tools,article,header,footer{display:flex;align-items:center;gap:12px;flex-wrap:wrap}.pool-head{width:100%;cursor:pointer;color:inherit;background:none;border:0;padding:0;text-align:left;font-size:16px}.pool-head span{font-size:11px;border-radius:6px;background:var(--lg-tint);color:var(--lg-warn);padding:4px 8px}.pool-head b{margin-left:auto;font-size:13px;color:var(--lg-accent)}.pool-content{padding-top:14px}.pool-tools p,article div{flex:1;min-width:150px}article{padding:12px 0;border-top:1px solid var(--lg-line);font-size:14px}article img,.unavailable{width:60px;height:70px;object-fit:cover;border-radius:6px;background:var(--lg-raised)}.unavailable{display:grid;place-items:center}small{display:block;color:var(--lg-secondary);margin-top:6px;overflow-wrap:anywhere}article b{color:var(--lg-accent);font-size:13px}.pool p{font-size:13px;line-height:1.7}.pool input,.pool select{border:1px solid var(--lg-line);color:inherit;background:var(--lg-field);padding:9px 12px;border-radius:8px}dialog{border:none;border-radius:18px;padding:24px;width:min(720px,92vw);max-height:88vh;color:var(--lg-text);overflow-wrap:anywhere}dialog::backdrop{background:#221a3470}header,footer{justify-content:space-between}h2{margin:0}.photos{display:flex;gap:10px;overflow:auto}.photos img{height:230px;max-width:95%;object-fit:contain}.original{white-space:pre-wrap;max-height:190px;overflow:auto;font-size:14px;line-height:1.7}label{display:grid;gap:6px;margin:14px 0;font-size:14px}footer{margin-top:20px}
</style>

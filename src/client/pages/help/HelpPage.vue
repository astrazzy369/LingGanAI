<script setup lang="ts">
import {computed,ref,watch,onMounted,nextTick} from 'vue'
import {useRoute,useRouter,onBeforeRouteLeave} from 'vue-router'
import {api} from '../../services/auth'
import {useAuthStore} from '../../stores/auth'
import {discardChanges} from '../../services/decision'
import {searchableLinks} from '../../router/navigation'
type Step={title:string;text:string;image:string}
type Lesson={id:string;topic:string;title:string;intro:string;steps:Step[];tip:string;path:string;published:boolean;position:number;version:number}
const props=defineProps<{admin?:boolean}>()
const route=useRoute(),router=useRouter(),auth=useAuthStore()
const base=props.admin?'/admin/help':'/help'
const items=ref<Lesson[]>([]),query=ref(''),problem=ref(''),status=ref(''),busy=ref(false),loading=ref(true)
const draft=ref<Lesson>(),editing=ref(false),initial=ref(''),panel=ref<HTMLElement>()
const viewer=ref<HTMLDialogElement>(),zoom=ref(''),caption=ref(''),large=ref(false)
const matched=computed(()=>{
 const term=query.value.toLowerCase().replace(/\s/g,'')
 return items.value.filter(l=>{
  const text=[l.topic,l.title,l.intro,l.tip,...l.steps.flatMap(s=>[s.title,s.text])].join('').toLowerCase().replace(/\s/g,'')
  return text.includes(term)
 }).sort((a,b)=>Number(b.topic.toLowerCase().includes(term))-Number(a.topic.toLowerCase().includes(term)))
})
const selected=computed(()=>matched.value.find(l=>l.id===route.query.topic)??matched.value[0])
const lesson=computed(()=>draft.value??selected.value)
const dirty=computed(()=>draft.value&&JSON.stringify(draft.value)!==initial.value)
const next=computed(()=>matched.value[matched.value.indexOf(selected.value)+1])
const dest=computed(()=>searchableLinks.find(l=>l.path===lesson.value?.path)?.title)
const blank=()=>({title:'',text:'',image:''})
const mayLeave=()=>!busy.value&&(!dirty.value||discardChanges('还有未保存的教程修改，要放弃这些修改吗？'))
onBeforeRouteLeave(mayLeave)
async function load(){
 loading.value=true;problem.value=''
 try{items.value=(await api<{items:Lesson[]}>(base)).items}
 catch(e){problem.value=(e as Error).message}
 finally{loading.value=false}
}
onMounted(load)
function source(key:string){
 if(key.startsWith('data:'))return key
 return '/api/v1'+base+'/'+lesson.value?.id+'/image/'+key
}
function show(step:Step){
 zoom.value=source(step.image);caption.value=step.title;large.value=false;viewer.value?.showModal()
}
function edit(add=false){
 panel.value?.scrollTo(0,0)
 const data=add?{id:'',version:0,position:(items.value.at(-1)?.position??0)+10,topic:'',title:'',intro:'',steps:[blank()],tip:'',path:'',published:false}:selected.value
 initial.value=JSON.stringify(data);draft.value=JSON.parse(initial.value);editing.value=true;status.value='';problem.value=''
}
function reset(){draft.value=undefined;editing.value=false}
async function select(id:string){
 if(!await mayLeave())return
 panel.value?.scrollTo(0,0)
 reset();status.value='';problem.value=''
 await router.replace({query:{topic:id}})
}
watch(()=>lesson.value?.id,()=>{panel.value?.scrollTo(0,0)})
async function upload(event:Event,step:Step){
 const input=event.target as HTMLInputElement,file=input.files?.[0];input.value=''
 if(!file)return
 if(file.size>3145728||!['image/png','image/jpeg','image/webp'].includes(file.type)){problem.value='请使用 3 MB 以内的 JPG、PNG 或 WebP 图片';return}
 const reader=new FileReader()
 reader.onerror=()=>{problem.value='截图读取失败，请重新选择文件'}
 reader.onload=()=>{step.image=String(reader.result);problem.value=''}
 reader.readAsDataURL(file)
}
function move(i:number,j:number){
 const a=draft.value!.steps
 a.splice(j,0,a.splice(i,1)[0])
}
async function save(){
 if(!editing.value){editing.value=true;await nextTick()}
 if(!draft.value||busy.value)return
 problem.value='';status.value=''
 const {id,version,...fields}=draft.value
 const body={...fields,expectedVersion:version||undefined}
 if(new Blob([JSON.stringify(body)]).size>5*1024*1024){problem.value='一次上传的图片过多，请缩小截图或分次保存';return}
 busy.value=true
 try{
  const result=await api<{id:string}>(base+(id?'/'+id:''),{method:id?'PATCH':'POST',csrf:auth.csrfToken,body})
  reset();query.value=''
  await router.replace({query:{topic:result.id}})
  await load();status.value=fields.published?'已发布，用户下次打开教程即可查看。':'已保存，当前仅后台可见。'
 }catch(e){problem.value=(e as Error).message;await nextTick();panel.value?.scrollTo(0,0)}
 finally{busy.value=false}
}
</script>
<template>
<section class="tutorial" :class="{management:admin}">
 <header><div><h1>{{admin?'使用教程管理':'使用教程'}}</h1><small>{{admin?'编辑图文和展示顺序，发布后对用户可见。':'在本机配置模型并管理自己的素材和工作流。'}}</small></div>
 <button v-if="admin" :disabled="!!draft||busy" class="accent" @click="edit(true)">＋ 新建教程</button>
 <RouterLink v-else to="/app/home">返回首页</RouterLink></header>
 <div class="columns">
 <nav aria-label="教程目录"><input v-model="query" type="search" aria-label="搜索教程" placeholder="搜索功能或步骤" :disabled="!!draft">
 <div class="entries"><button v-for="row in matched" :key="row.id" :aria-current="row.id===lesson?.id?'page':undefined" :disabled="!!draft||busy" @click="select(row.id)">{{row.topic}}<small v-if="admin&&!row.published">未上架</small></button></div>
 </nav>
 <div ref="panel" class="reader">
 <details v-if="!admin" class="community-help" open>
  <summary>社区版快速开始</summary>
  <ol>
   <li>进入 <RouterLink to="/app/settings/models">API 与模型</RouterLink>，点击「添加模型」，填写 API 地址、API Key 和模型名称，选择协议和支持的能力。文字、图片、视频可以共用或分别保存接口。</li>
   <li>离线模式可保存配置、编辑素材和工作流。启用外部调用后可按需获取模型列表。没有目录时可以直接填写模型 ID。可将个人每日调用上限设为 0 暂停模型调用。</li>
   <li>在 <RouterLink to="/app/images">图片生成</RouterLink> 直接导入参考图，或在 <RouterLink to="/app/full-note">整篇生成</RouterLink> 准备图文。提交前核对模型与供应商收费。</li>
   <li>打开 <RouterLink to="/app/commerce/gallery">探索画廊</RouterLink>，免费解锁本机模板，复制到画布后替换素材。复制不会触发模型生成。选择支持所需时长、清晰度和参考素材的视频模型即可生成。</li>
  </ol>
 </details>
 <p v-if="problem" role="alert">{{problem}} <button v-if="!draft" @click="load">重新加载</button></p>
 <p v-if="status" role="status">{{status}}</p>
 <p v-if="loading">正在读取教程…</p>
 <template v-else-if="lesson">
 <div v-if="admin" class="tools"><button v-if="!draft" @click="edit()">编辑教程</button>
 <template v-else><button :disabled="busy" @click="editing=!editing">{{editing?'预览效果':'继续编辑'}}</button>
 <button :disabled="busy" @click="async()=>{if(await mayLeave()){reset();problem=''}}">取消</button>
 <button class="accent" :disabled="busy" form="lesson-form">{{busy?'正在保存…':draft.published?'保存并发布':'保存为未上架'}}</button></template></div>
 <form v-if="draft" v-show="editing" id="lesson-form" @invalid.capture="editing=true" @submit.prevent="save">
 <fieldset :disabled="busy">
 <label>功能名称<input v-model.trim="draft.topic" required maxlength="30"></label>
 <label>教程标题<input v-model.trim="draft.title" required maxlength="90"></label>
 <label>简介<textarea v-model="draft.intro" maxlength="600"/></label>
 <div class="tools"><label>跳转入口<select v-model="draft.path"><option value="">不显示</option><option v-for="link in searchableLinks" :key="link.path" :value="link.path">{{link.title}}</option></select></label>
 <label>排序（小的靠前）<input type="number" min="0" max="9999" v-model.number="draft.position" required></label>
 <label><input type="checkbox" v-model="draft.published"> 用户可见</label></div>
 <section v-for="(step,i) in draft.steps" :key="i" class="step">
 <div class="tools">步骤 {{i+1}}<button type="button" :disabled="i===0" @click="move(i,i-1)">上移</button><button type="button" :disabled="i===draft.steps.length-1" @click="move(i,i+1)">下移</button><button type="button" :disabled="draft.steps.length===1" @click="draft.steps.splice(i,1)">删除步骤</button></div>
 <label>步骤标题<input v-model="step.title" maxlength="100" required></label>
 <label>操作说明<textarea v-model="step.text" maxlength="1200" required/></label>
 <img v-if="step.image" decoding="async" loading="lazy" :src="source(step.image)" alt="步骤配图" class="thumb">
 <label>上传截图 · JPG、PNG、WebP，单张不超过 3 MB<input type="file" accept="image/jpeg,image/png,image/webp" @change="upload($event,step)"></label>
 <button type="button" v-if="step.image" @click="step.image=''">移除截图</button>
 </section>
 <button type="button" @click="draft.steps.push(blank())" :disabled="draft.steps.length>=20">＋ 添加步骤</button>
 <label>页尾提示<textarea v-model="draft.tip" maxlength="600"/></label>
 </fieldset></form>
 <article v-if="!editing">
 <small>{{lesson.topic}}　/　{{lesson.steps.length}} 个步骤</small>
 <h2>{{lesson.title}}</h2><p>{{lesson.intro}}</p>
 <section v-for="(step,i) in lesson.steps" :key="i" class="step">
 <h3><b>{{i+1}}</b>{{step.title}}</h3><p>{{step.text}}</p>
 <button v-if="step.image" type="button" class="photo" :aria-label="'放大截图 '+step.title" @click="show(step)"><img decoding="async" loading="lazy" :src="source(step.image)" :alt="step.title"><span>点击放大 ↗</span></button>
 </section>
 <aside v-if="lesson.tip">{{lesson.tip}}</aside>
 <footer v-if="!admin"><RouterLink v-if="dest" class="accent" :to="lesson.path">前往{{dest}} →</RouterLink><button v-if="next" @click="select(next.id)">下一篇 · {{next.topic}} →</button></footer>
 </article></template>
 <p v-else-if="!problem">{{query?'没有匹配的教程，试试其他关键词。':'管理员尚未添加其他图文教程。'}}</p>
 </div></div>
 <dialog ref="viewer" aria-label="查看教程大图" @click.self="viewer?.close()">
 <div class="bar"><button @click="large=!large">{{large?'适应窗口':'原始大小'}}</button><button autofocus @click="viewer?.close()">关闭 ×</button></div>
 <div class="zoom" :class="{large}" @click.self="viewer?.close()"><img :src="zoom||undefined" :alt="caption" @click="large=!large"></div>
 </dialog>
</section></template>
<style scoped>
.tutorial{width:100%;max-width:1360px;margin:0 auto;color:var(--lg-text);font-size:14px;min-width:0;padding:0 4px}
header,footer,.tools,.bar{display:flex;align-items:center;gap:10px;flex-wrap:wrap}
header,footer{justify-content:space-between;margin:12px 0 20px}
h1,h2,h3,p{margin:0 0 10px}h1{font-size:24px}h2{font-size:clamp(22px,2vw,30px);margin-top:10px}h3{font-size:17px;line-height:1.65}
small{color:var(--lg-muted);font-size:13px}
.columns{display:grid;grid-template-columns:220px minmax(0,1fr);gap:16px;height:calc(100dvh - 210px);min-height:410px}
nav,.reader,.step{border:1px solid var(--lg-line);border-radius:16px;background:var(--lg-surface)}
nav{padding:12px;display:flex;flex-direction:column;min-height:0}
.entries,.reader{overflow:auto;scrollbar-width:thin;scrollbar-gutter:stable}
.entries{margin-top:10px}
.reader{padding:24px clamp(14px,3vw,46px);overflow-wrap:anywhere}
article,form{max-width:890px;margin:auto}
p,aside{line-height:1.85;white-space:pre-line}
button,a,input,textarea,select{color:inherit;font:inherit;border-radius:9px;background:var(--lg-field);padding:9px 12px;border:1px solid var(--lg-line)}
button,a{cursor:pointer;display:inline-flex;align-items:center;text-decoration:none;gap:8px}
button:hover,a:hover{border-color:var(--lg-accent)}
button:disabled{opacity:.55;cursor:default}
.entries button{width:100%;background:transparent;border-color:transparent;min-height:39px;text-align:left;justify-content:space-between}
.entries button:hover,.entries button[aria-current]{background:#19a3ad22;color:var(--lg-accent)}
.step{margin:20px 0;padding:18px;background:var(--lg-field)}
b,.accent{background:var(--lg-accent-fill,#88edfa);color:#10232a;font-weight:600}
b{display:inline-grid;place-items:center;margin-right:10px;font-size:14px;width:26px;height:26px;border-radius:8px}
.photo{position:relative;display:block;width:100%;border-radius:10px;overflow:hidden;background:#101114;cursor:zoom-in;padding:0}
.photo span{display:block;background:#22242a;color:white;font-size:12px;padding:6px}
.photo img{display:block;margin:auto;max-width:100%;max-height:460px}
aside,[role=status]{border-left:3px solid #24b7b8;padding:12px 18px;background:#28ada513;border-radius:6px;margin-bottom:20px}
[role=alert]{color:#ec795b}
.tools{margin-bottom:16px}
.reader>.tools{position:sticky;top:0;background:var(--lg-surface);z-index:2;padding:8px 0}
fieldset{padding:0;border:none;min-width:0}
label{display:block;margin:12px 0}
input:not([type=checkbox]),textarea,select{display:block;width:100%;margin-top:5px;min-width:0}
textarea{min-height:88px;resize:vertical}
.thumb{max-width:100%;max-height:180px}
dialog{border:0;padding:0;background:#121418;color:#fff;max-width:96vw;max-height:96vh;border-radius:15px}
dialog::backdrop{background:#050609dc}
.bar{padding:10px;justify-content:flex-end}.bar button{background:#30333a;color:white}
.zoom{overflow:auto;max-height:calc(95vh - 68px);max-width:95vw}
.zoom img{display:block;margin:auto;max-width:95vw;max-height:calc(95vh - 68px);cursor:zoom-in}
.large img{max-width:none;max-height:none;cursor:zoom-out}
@media(max-width:900px){.columns{display:block;height:auto}.entries{display:flex;overflow:auto}.entries button{width:auto;white-space:nowrap}nav{margin-bottom:12px}.reader{padding:14px;overflow:visible}.step{padding:12px}.tools{flex-wrap:wrap}h1{font-size:20px}}
</style>
<style scoped>
.community-help{margin:0 0 18px;padding:16px 20px;background:var(--lg-tint);border-radius:12px;line-height:1.8}.community-help summary{cursor:pointer;font-weight:700}.community-help a{color:var(--lg-accent)}.community-help li{margin:8px 0}
</style>

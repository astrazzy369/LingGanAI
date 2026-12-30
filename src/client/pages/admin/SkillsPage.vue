<script setup lang="ts">
import {sceneScopes} from '../../../shared/photo-scenes'
import {discardChanges} from '../../services/decision'
import SkillSources from './SkillSources.vue'
import SkillComparison from './SkillComparison.vue'
import SkillRegression from './SkillRegression.vue'
import SkillTransfer from './SkillTransfer.vue'
import RuleDiff from './RuleDiff.vue'
import {copyDirections} from '../../../shared/copy-directions'
import {computed,ref,onMounted,watch} from 'vue'
import {onBeforeRouteLeave} from 'vue-router'
import {api} from '../../services/auth'
import {useAuthStore} from '../../stores/auth'
import {displays,elements,movements} from '../../../shared/live-scene'
import LiveVariables from './LiveVariables.vue'
import {scopeKeys} from '../../../shared/prompt-scopes'
import {motionTypes} from '../../../shared/live-settings'
import {adapterNames} from '../../../shared/prompt-adapters'
import {actions,groups as allGroups,products,modules as allModules,stages,blankContext,blankSkill as makeSkill,validateSkill,markdown,parseSkill,type Skill,type SkillRow,type SkillTrace} from '../../../shared/skills'

type History=SkillRow&{published:number|null;created:number}
type Result={messages:{role:string;content:string}[];trace?:SkillTrace}
type Library={liveV2?:boolean;layered?:boolean;revision:number;active:string;enabled:boolean;items:SkillRow[];history:History[]}
type Audit={id:string;feature:string;status:string;model_id:string;created_at:number;trace?:SkillTrace;charge_cny_micros:number|null;returned_images:number|null;output_count:number;paid:number|null;state:string}
const props=defineProps<{canvas?:boolean}>()
const canvas=!!props.canvas
const modules=Object.fromEntries(Object.entries(allModules).filter(([key])=>(key==='commerce')===canvas))
const groups=allGroups.filter(g=>!canvas||!['Live 场景','重拍流程'].includes(g))
const blankSkill=():Skill=>({...makeSkill(),modules:[canvas?'commerce':'images']})
const auth=useAuthStore(),url=canvas?'/admin/prompts/canvas-skills':'/admin/prompts/skills',busy=ref(false),note=ref(''),error=ref('')
const lib=ref<Library>({revision:0,enabled:false,active:'',items:[],history:[]}),history=ref<History[]>([]),audit=ref<Audit[]>([])
const tab=ref('规则编辑'),q=ref(''),group=ref(''),drafts=ref(false),file=ref<HTMLInputElement>()
const form=ref<Skill>(blankSkill()),saved=ref(''),selected=ref(''),locked=ref(false)
const simulation=ref<{previous:Result;candidate:Result}>(),ctx=ref(blankContext()),source=ref('只输出一张自然照片。'),data=ref('类别："服装穿搭"\n事实：""\n要求："保留衣领绣花"\n结构化商品模式："source-product"')
const factory=ref(true)
async function liveRules(){
 if(!await discard())return
 group.value='Live 场景';q.value='';drafts.value=false
 const s=lib.value.items.find(v=>v.name==='live-frame-lock')
 if(s)run(async()=>{setForm(s,s.id);await versions(s.name)})
}
const dirty=computed(()=>JSON.stringify(form.value)!==saved.value&&!!saved.value)
const current=computed(()=>lib.value.items.find(x=>x.name===form.value.name))
const rows=computed(()=>(drafts.value?lib.value.history:lib.value.items).filter(s=>(!group.value||s.group===group.value)&&[s.name,s.title,s.subject,s.model,s.adapter,s.description,displays[s.display],movements[s.movement],...s.elements.map(x=>elements[x]),s.body,s.h3Zh,s.h3Body,s.h3Subject].join(' ').toLowerCase().includes(q.value.trim().toLowerCase())).sort((a,b)=>groups.indexOf(a.group)-groups.indexOf(b.group)||a.name.localeCompare(b.name)))
const stats=computed(()=>{
 const map=new Map<string,{label:string;n:number;success:number}>()
 for(const a of audit.value)for(const h of a.trace?.hits??[]){
  const r=map.get(h.id)??{label:h.title+' v'+h.version,n:0,success:0}
  r.n++;if(a.status==='succeeded')r.success++;map.set(h.id,r)
 }
 return [...map.values()].sort((a,b)=>b.n-a.n)
})
const time=(v:number)=>new Date(v).toLocaleString('zh-CN')
const discard=async()=>!dirty.value||await discardChanges('当前规则的修改还没有保存。')
async function reloadRules(){if(await discard())await run(()=>refresh(form.value.name))}
onBeforeRouteLeave(()=>discard())
watch([ctx,source,data,form,factory],()=>simulation.value=undefined,{deep:true})
async function run(fn:()=>Promise<void>){
 if(busy.value)return
 busy.value=true;note.value='';error.value=''
 try{await fn()}catch(e){error.value=(e as Error).message}finally{busy.value=false}
}
function post<T>(action:string,b:object){return api<T>(url+'/'+action,{method:'POST',csrf:auth.csrfToken,body:{expected:lib.value.revision,...b}})}
function setForm(s:Skill,id='',imported=false){
 if(s.modules.some(m=>(m==='commerce')!==canvas))throw Error('规则适用模块不属于当前技能库')
 const fields=Object.fromEntries(Object.keys(blankSkill()).map(k=>[k,s[k as keyof Skill]]))
 form.value=JSON.parse(JSON.stringify(fields));saved.value=imported?'imported':JSON.stringify(form.value)
 whole.value=false;advanced.value=!id;selected.value=id;locked.value=!!id;tab.value='规则编辑'
 ctx.value={scenePolicy:s.scenePolicy,display:s.display||(s.group==='Live 场景'?'unknown':''),elements:[...s.elements],module:s.modules[0],stage:s.stages[0],model:s.model||({wenxi:'minimax-h3-wenxi',wuxi:'minimax-h3-wuxi',h3:'minimax-h3',gemini:'gemini',gpt:'gpt-image'} as Record<string,string>)[s.adapter]||(s.group==='Live 场景'?'minimax-h3-wenxi':''),subject:s.subject||'通用商品',product:s.product,action:s.action||(s.group==='Live 场景'?'subtle':'')}
 if(lib.value.layered){
  const c=ctx.value
  if(canvas){
   c.stage=s.stages.find(k=>stageMap.commerce.includes(k))??'image'
   c.model||=c.stage==='image'?'gpt-image-1':c.stage==='video'?'minimax-h3-wenxi':'gpt-4.1'
   data.value=''
   return
  }
  if(s.stages[0]==='video'&&s.modules.includes('live')){
   c.module='live';c.action||='subtle';liveMode.value=s.livePhase==='vision'?'advanced':'standard'
   liveScene.value='';liveReply.value=''
   if(!s.display)c.display=''
   if(!s.model&&!s.adapter)c.model='minimax-h3-wenxi'
   if(s.intensity)strength.value=s.intensity==='moderate'?'适中':'轻微'
  }
  if(s.stages[0]==='copy'&&s.modules.includes('copywriting'))c.module='copywriting'
  if(s.stages[0]==='title')c.module='topics'
  if(s.stages.includes('image'))c.stage='image'
  if(s.group==='重拍流程'||s.name==='community-photo'){
   c.scenePolicy='smart';c.shotOrder='0';c.action='自然重拍';c.product='each'
   data.value='';observation.value=''
  }
  if(!c.model)c.model=c.stage==='image'?'gpt-image-1':'gpt-4.1'
  if(['plan','image'].includes(c.stage)){c.action||='自然重拍';c.product||='each'}
  data.value='';facts.value=''
 }
}
async function versions(name:string){
 history.value=name?(await api<{history:History[]}>(url+'?name='+encodeURIComponent(name))).history:[]
}
async function refresh(name='',id=''){
 lib.value=await api<Library>(url)
 const s=lib.value.history.find(v=>v.id===id)??lib.value.items.find(v=>v.name===name)??lib.value.items.find(v=>v.name==='single-shot')??lib.value.items[0]
 if(s){setForm(s,s.id);await versions(s.name)}
}
async function choose(s?:SkillRow){
 if(!await discard())return
 run(async()=>{setForm(s??(group.value==='Live 场景'?{...blankSkill(),group:'Live 场景',modules:['live'],stages:['video']}:blankSkill()),s?.id);await versions(s?.name??'')})
}
async function mutate(action:string,id=''){
 const name=form.value.name
 if(action!=='draft'&&!await discard())return
 run(async()=>{
  const b=action==='draft'?{skill:validateSkill(form.value)}:action==='switch'?{enabled:!lib.value.enabled}:{id}
  const r=await post<{id:string}>(action,b)
  await refresh(name,r.id)
  drafts.value=action==='draft'
  if(drafts.value){group.value='';q.value=''}
  note.value=action==='draft'?'草稿已保存，发布后才会进入匹配。':'已更新，仅影响后续新任务。'
 })
}
function download(){
 run(async()=>{
  const blob=new Blob([markdown(form.value)],{type:'text/markdown;charset=utf-8'})
  const a=document.createElement('a');a.href=URL.createObjectURL(blob);a.download=form.value.name+'-SKILL.md';a.click();setTimeout(()=>URL.revokeObjectURL(a.href),1000)
 })
}
async function transfer(s:Skill){
 if(!await discard())return
 run(async()=>{
  tab.value='规则编辑';q.value='';group.value='';drafts.value=false
  setForm(s,'',true);await versions(s.name)
  note.value='来源规则已载入，尚未写入本站。请核对差异后保存草稿。'
 })
}
async function upload(){
 const f=file.value?.files?.[0]
 if(!f||!file.value)return
 file.value.value=''
 if(!await discard())return
 run(async()=>{
  if(!/\.md$/i.test(f.name)||f.size>131072)throw Error('请选择 128 KB 以内的 Markdown 文件')
  const s=parseSkill(await f.text());setForm(s,'',true);await versions(s.name)
  note.value=history.value.length?'同名技能已存在，保存会新增版本。':'已读入，请核对触发条件后保存草稿。'
 })
}
import {livePhases} from '../../../shared/live-phases'
import LiveStages from './LiveStages.vue'
const liveMode=ref('standard'),liveScene=ref(''),liveReply=ref('')
const livePreview=computed(()=>!canvas&&lib.value.liveV2&&ctx.value.module==='live'&&ctx.value.stage==='video')
function withoutLiveScene(){
 liveScene.value=''
 ctx.value.display='';ctx.value.elements=[]
 delete ctx.value.camera;delete ctx.value.framing
}
function previewLive(subject:string,action:string,amplitude:string,mode:string){
 published.value=true
 ctx.value={...blankContext(),module:'live',subject,product:''}
 setModule()
 ctx.value.action=action
 strength.value=amplitude==='moderate'?'适中':'轻微'
 liveMode.value=mode
 simulation.value=undefined
 open('匹配预览')
}
import PhotoStages from './PhotoStages.vue'
const observation=ref('')
const photoSubject=ref('食饮生鲜'),photoModule=ref('images')
function hasCategoryChapter(item:SkillRow){
 const names=[photoSubject.value,photoSubject.value.split(' / ')[0]]
 return item.body.split(/\r?\n/).some(line=>names.some(name=>line.trim()==='## 类目 · '+name||line.trim().startsWith('## 类目 · '+name+' · ')))
}
function inspectReshoot(stage:string,policy='advanced'){
 ctx.value={...blankContext(),subject:photoSubject.value}
 strength.value='适中'
 facts.value=''
 inspectStage(stage)
 ctx.value.module=photoModule.value
 ctx.value.scenePolicy=policy
}
function inspectStage(stage:string){
 published.value=true
 data.value=''
 observation.value=''
 ctx.value.module='images'
 setModule()
 ctx.value.stage=stage
 ctx.value.scenePolicy='advanced'
 ctx.value.model=stage==='image'?'gpt-image-1':'gpt-4.1'
 simulation.value=undefined
 open('匹配预览')
}
const sourceLinks=[
 ['主视觉识别','image-observe-plan'],['整篇主视觉识别','image-observe-plan','full'],
 ['图片规划','image-inspire-plan'],['图片生成','image-inspire-multi'],['整篇规划','image-batch-plan','full'],['整篇配图','image-batch','full'],
 ['商品策略','fragment:product-strategy'],['摄影与场景','fragment:photography'],['视觉分析','fragment:visual-plan'],['独立文案','copywriting'],['整篇文案','copywriting','full'],['卖点与事实','fragment:copy-selling'],['文案共用','fragment:copy-common'],
 ...copyDirections.map(d=>[d.name,'fragment:'+d.key]),['热门标题','title-variants'],['Live 文戏与武戏','live-h3'],['Live 通用','live-delivery']
].map(([label,feature,area='base'])=>({label,feature,area}))
const strength=ref('适中'),style=ref('通用表达'),facts=ref(''),published=ref(true)
const traceId=ref(''),search=ref(''),page=ref(0),more=ref(false),includeDraft=ref(false)
const records=ref<{id:string;feature:string;model_id:string;created_at:number;subject?:string}[]>([])
const replay=ref<typeof simulation.value>(),advanced=ref(false),whole=ref(false)
const chapterTitles=['适用条件','商品识别','商品保护','允许修改','禁止修改','动作要求','光影要求','模型特殊要求','输出要求']
const chapters=computed(()=>form.value.body.split(/(?=^## [^\n]+\n)/m).map(part=>{
 const h=part.match(/^## ([^\n]+)\n/)
 return {name:h?.[1]||'规则正文',head:h?.[0]||'',text:part.slice(h?.[0].length??0)}
}))
function chapter(i:number,text:string){
 form.value.body=chapters.value.map((p,j)=>p.head+(i===j?text+(j<chapters.value.length-1&&!text.endsWith('\n')?'\n':''):p.text)).join('')
}
function append(text:string){
 form.value.body=[form.value.body.trimEnd(),text].filter(Boolean).join('\n')
 tab.value='规则编辑';whole.value=true
}
function follow(name:string){
 if(name===form.value.name){tab.value='规则编辑';return}
 const s=lib.value.items.find(x=>x.name===name)
 if(s){group.value='';q.value='';drafts.value=false;choose(s)}
}
function list(n=0){
 run(async()=>{
  const r=await api<{items:typeof records.value;more:boolean}>(url+'/records?page='+n+'&q='+encodeURIComponent(search.value.trim()))
  records.value=r.items;more.value=r.more;page.value=n;traceId.value='';replay.value=undefined
 })
}
function review(id:string){
 run(async()=>{
  traceId.value=id;replay.value=undefined
  replay.value=await post('replay',{id,...(includeDraft.value?{skill:validateSkill(form.value)}:{})})
 })
}
const inherited=computed(()=>[...new Set(['通用商品',form.value.subject.split(' / ')[0],form.value.subject])].filter(Boolean).map(key=>lib.value.items.find(s=>s.group==='类目'&&s.subject===key)).filter((s):s is SkillRow=>!!s))
const stageMap:Record<string,string[]>={images:['image','observe','plan','redo','vision','locate','check'],'full-note':['image','observe','plan','redo','vision','copy'],copywriting:['copy'],topics:['title'],live:['video'],commerce:['image','copy','video','vision']}
function setModule(){
 ctx.value.stage=stageMap[ctx.value.module][0]
 ctx.value.action=ctx.value.module==='live'?'subtle':'自然重拍'
 ctx.value.model=ctx.value.module==='live'?'minimax-h3-wenxi':ctx.value.stage==='image'?'gpt-image-1':'gpt-4.1'
 ctx.value.display='';ctx.value.elements=[]
 if(livePreview.value){
  withoutLiveScene()
  liveMode.value='standard';liveReply.value='';data.value=''
  if(strength.value==='较大')strength.value='适中'
 }
}
watch([style,strength,published,facts,observation,liveMode,liveScene,liveReply],()=>simulation.value=undefined)
watch([includeDraft,form],()=>replay.value=undefined,{deep:true})
function preview(){run(async()=>{
 simulation.value=undefined
 const sample=livePreview.value?(liveMode.value==='advanced'?liveReply.value:liveScene.value):observation.value
 simulation.value=await post('preview',{...(!selected.value||dirty.value||current.value?.id!==selected.value?{skill:validateSkill(form.value)}:{}),context:ctx.value,factory:factory.value,
  ...(!canvas&&lib.value.liveV2&&ctx.value.module==='live'?{generationMode:liveMode.value}:{}),
  published:canvas||!!lib.value.layered&&published.value,strength:strength.value,style:style.value,facts:facts.value,source:source.value,data:data.value,observation:['plan','image','video'].includes(ctx.value.stage)?sample.trim():undefined})
})}
function open(t:string){
 tab.value=t
 if(t==='历史回放')list()
 if(t==='命中统计')run(async()=>{audit.value=(await api<{items:Audit[]}>(url+'/audit')).items})
}
onMounted(()=>run(()=>refresh()))
</script>
<template>
<section class="data-page skill-page">
 <header class="data-heading"><div><p class="eyebrow">SKILL LIBRARY</p><h1>{{canvas?'画布 Skill · 社区版':'创作 Skill · 社区版'}}</h1><p>{{canvas?'仅管理无限画布的图片、视频、文字与识图规则。单个模板的分镜和执行稿在探索画廊中编辑。':'管理图片、整篇、文案、标题和 Live 图规则。画布规则独立管理。'}}已排队的任务沿用原版本。</p></div>
 <div class="tools"><RouterLink v-if="canvas" class="secondary-button" to="/admin/gallery">管理画廊模板</RouterLink>
 <template v-else><RouterLink class="secondary-button" to="/admin/prompts">提示词引擎</RouterLink>
 <button v-if="lib.liveV2" @click="open('Live 分阶段')">Live 分阶段</button>
 <RouterLink v-else-if="lib.layered" class="secondary-button" to="/admin/prompts?feature=live-h3">Live 分镜模板 ↗</RouterLink>
 <button v-else :disabled="busy||!lib.revision" @click="liveRules">Live 场景规则</button></template>
 <button :disabled="busy||!lib.revision"  @click="mutate('switch')">{{canvas?(lib.enabled?'停用画布规则':'启用画布规则'):lib.enabled?'停用创作规则':'启用创作规则'}}</button></div></header>
 <div class="tools"><button v-for="t in canvas?['规则编辑','匹配预览','历史回放','版本与回退','命中统计']:['规则编辑','图片规则','图片三阶段','提示词原文','匹配预览','离线回归','历史回放','版本与回退','命中统计']" :key="t" :class="{on:tab===t}" :disabled="busy" @click="open(t)">{{t}}</button>
 <small>修订 {{lib.revision}} · {{lib.items.length}} 条规则</small><button class="push" :disabled="busy" @click="reloadRules()">刷新</button></div>
 <p v-if="error" role="alert">{{error}}</p><p v-else-if="note" role="status">{{note}}</p>
 <SkillTransfer :canvas="canvas" v-if="lib.active" :items="lib.items" :active="lib.active" :busy="busy" @edit="transfer"/>
 <LiveStages v-if="tab==='Live 分阶段'" :items="lib.items" @edit="follow" @sample="previewLive" @history="search='live';open('历史回放')"/>
 <section v-else-if="tab==='图片规则'" class="workflow glass-panel">
  <h2>图片规则</h2>
  <div class="tools">
   <label>预览模块<select v-model="photoModule"><option value="images">图片生成</option><option value="full-note">整篇生成</option></select></label>
   <label>预览类目<select v-model="photoSubject"><option v-for="key in scopeKeys" :key="key">{{key}}</option></select></label>
   <button @click="inspectReshoot('image','smart')">标准出图</button>
   <button @click="inspectReshoot('observe')">高级识别</button><button @click="inspectReshoot('plan')">高级规划</button><button @click="inspectReshoot('image')">高级出图</button>
   <RouterLink :to="{path:'/admin/prompts',query:{feature:'fragment:photography',subject:photoSubject}}">共享拍摄、光线与幅度 ↗</RouterLink>
  </div>
  <p>这里展示本机图片与整篇配图规则。选择模块、类目和阶段可离线预览。编辑完成后保存草稿或发布。</p>
  <details v-for="item in lib.items.filter(s=>s.modules.some(m=>m==='images'||m==='full-note'))" :key="item.id">
   <summary>{{item.title}}　·　{{item.stages.map(k=>stages[k]).join(' / ')}}　·　{{item.enabled?'v'+item.version:'已停用'}} <small v-if="hasCategoryChapter(item)">含所选类目章节</small></summary>
   <pre>{{item.body}}</pre><button type="button" :disabled="busy" @click="follow(item.name)">编辑此阶段</button>
  </details>
 </section>
 <PhotoStages v-else-if="tab==='图片三阶段'" :items="lib.items" @sample="inspectStage" @edit="follow" @history="search=$event;open('历史回放')"/>
 <SkillSources v-else-if="tab==='提示词原文'" :subject="form.subject"/>
 <SkillRegression v-else-if="!canvas&&tab==='离线回归'" :revision="lib.revision" :active="lib.active" :enabled="lib.enabled" :rule="!selected||dirty||current?.id!==selected?form:undefined"/>
 <fieldset :disabled="busy" class="work" v-else-if="tab!=='命中统计'">
 <aside v-if="tab==='历史回放'" class="glass-panel">
 <h2>历史调用</h2>
 <input type="search" v-model="search" placeholder="类目、模型、批次或调用 ID" @keyup.enter="list()">
 <div class="tools"><button @click="list()">查询</button><button :disabled="!page" @click="list(page-1)">上一页</button>{{page+1}}<button :disabled="!more" @click="list(page+1)">下一页</button></div>
 <nav><button v-for="r in records" :key="r.id" :class="{on:r.id===traceId}" @click="review(r.id)">{{r.subject||'通用'}} · {{r.feature}}<small>{{time(r.created_at)}}<br>{{r.model_id}} · {{r.id.slice(0,8)}}</small></button><p v-if="!records.length">未找到记录</p></nav>
 </aside>
 <aside v-else class="glass-panel">
 <div class="tools"><button :class="{on:!drafts}" @click="drafts=false">已发布</button><button :class="{on:drafts}" @click="drafts=true">草稿 {{lib.history.length}}</button><button class="push" @click="choose()">＋ 新建</button></div>
 <input v-model="q" type="search" placeholder="搜索技能、类目、模型或中英文正文"><select v-model="group" aria-label="技能分组"><option value="">全部分组 · {{rows.length}}</option><option v-for="g in groups.filter(x=>lib.liveV2||!lib.layered||x!=='Live 场景')" :key="g">{{g}}</option></select>
 <nav><button v-for="s in rows" :key="s.id" :class="{on:selected===s.id}" @click="choose(s)">{{s.title}}<small>{{s.group}} · v{{s.version}} {{s.enabled?'':'· 停用'}}</small></button><p v-if="!rows.length">没有匹配的技能</p></nav>
 </aside>
 <article v-if="tab==='历史回放'" class="glass-panel">
 <h2>离线回放</h2>
 <p v-if="canvas">仅回放画布调用，使用原节点输入对比当前规则，不会生成或计费。</p><p v-else>选择左侧调用，对比当时提交的原文和当前 Skill。保留原始数据与拍摄规划，图片候选稿按当前版本更新能准确匹配的类目、光线和重拍原句，不会重新生成图片或文案，也不计费。</p>
 <label><input type="checkbox" v-model="includeDraft">同时试用当前编辑内容 · {{form.title}}</label>
 <div v-if="traceId" class="tools"><small>{{traceId}}</small><button @click="review(traceId)">重新回放</button></div>
 <SkillComparison v-if="replay" :value="replay" history @select="follow"/>
 </article>
 <article v-else class="glass-panel">
 <div class="tools"><h2>{{form.title||'新技能'}} {{dirty?' · 未保存':''}}</h2><button class="push" @click="file?.click()">导入 SKILL.md</button><input ref="file" type="file" hidden accept=".md" @change="upload"><button @click="download">导出</button></div>
 <template v-if="tab==='规则编辑'">
 <div class="tools" v-if="lib.layered">
 <small>{{form.group}}　·　{{form.modules.map(m=>modules[m]).join(' / ')}}　·　{{form.enabled?'参与匹配':'停用'}}</small>
 <button class="push" @click="advanced=!advanced">{{advanced?'收起':'编辑'}}适用条件</button></div>
 <div v-if="lib.layered&&form.subject" class="tools">继承自
 <button v-for="r in inherited" :key="r.id" :class="{on:form.name===r.name}" @click="follow(r.name)">{{r.title}}</button></div>
 <div v-show="!lib.layered||advanced">
 <div class="grid"><label>名称<input v-model="form.title" maxlength="64"></label><label>唯一标识<input v-model="form.name" :disabled="locked" placeholder="denim-details"></label>
 <label>分组<select v-model="form.group" aria-label="规则分组"><option v-for="g in groups.filter(x=>lib.liveV2||!lib.layered||x!=='Live 场景')" :key="g" :value="g">{{g==='展示方式'?'图片展示':g}}</option></select></label>
 <label>类目<select v-model="form.subject"><option value="">不限类目</option><option v-for="c in scopeKeys" :key="c">{{c}}</option></select></label>
 <label>模型系列<select v-model="form.adapter" :disabled="!!form.model"><option value="">不限系列</option><option v-for="(v,k) in adapterNames" :key="k" :value="k">{{v}}</option></select></label>
 <label>精确模型 ID<input v-model.trim="form.model" :disabled="!!form.adapter" placeholder="留空则按系列匹配"></label>
 <label>动作<select v-model="form.action"><option value="">不限动作</option><option v-for="x in actions" :key="x" :value="x">{{({subtle:'轻微动态',camera:'镜头运动',product:'商品展示'} as Record<string,string>)[x]||x}}</option></select></label>
 <label v-if="form.scenePolicy||form.modules.some(m=>['images','full-note'].includes(m))">图片生成方式与场景<select v-model="form.scenePolicy"><option value="">不限</option><option v-for="(v,k) in sceneScopes" :key="k" :value="k">{{v}}</option></select></label>
 <label>商品保留方式<select v-model="form.product" ><option value="">不限方式</option><option v-for="(v,k) in products" :key="k" :value="k">{{v}}</option></select></label>
 <label>同等条件下的优先级<input v-model.number="form.priority" type="number" min="0" max="100"></label>
 <label>互斥组 · 同章节具体规则优先<input v-model.trim="form.exclusive" placeholder="留空可叠加"></label></div>
 <p>功能模块</p><div class="tools"><label v-for="(v,k) in modules" :key="k"><input type="checkbox" v-model="form.modules" :disabled="canvas" :value="k">{{v}}</label></div>
 <p>执行阶段</p><div class="tools"><label v-for="(v,k) in stages" :key="k"><input type="checkbox" v-model="form.stages" :value="k">{{v}}</label></div>
 <div class="scene-box" v-if="((!lib.layered||lib.liveV2)&&form.modules.includes('live')&&form.stages.includes('video'))||(lib.layered&&form.modules.every(m=>['images','full-note'].includes(m))&&form.stages.every(k=>['image','redo','plan'].includes(k)))">
 <h3>{{form.modules.includes('live')?'Live 场景条件':'图片展示条件'}}</h3>
 <div class="grid">
 <template v-if="lib.liveV2&&form.modules.includes('live')">
 <label>Live 阶段<select v-model="form.livePhase"><option value="">跟随原分组</option><option v-for="(title,id) in livePhases" :value="id" :key="id">{{title}}</option></select></label>
 <label style="grid-column:1/-1">场景线索<input v-model="form.cues" placeholder="任一词命中，用 | 分隔。留空不限"></label>
 <label>推断展示方式<select v-model="form.inferDisplay"><option value="">沿用识别</option><option v-for="(v,k) in displays" :key="k" :value="k">{{v}}</option></select></label>
 <label>幅度<select v-model="form.intensity"><option value="">不限</option><option value="gentle">轻柔</option><option value="moderate">适中</option></select></label>
 </template>
 <label>展示方式<select v-model="form.display"><option value="">不限</option><option v-for="(v,k) in displays" :key="k" :value="k">{{v}}</option></select></label>
 <label v-if="!lib.layered||form.modules.includes('live')">匹配的动作<select v-model="form.movement" :disabled="!!form.allow"><option value="">不限</option><option v-for="(v,k) in movements" :key="k" :value="k">{{v}}</option></select></label>
 </div>
 <p>画面已有元素 · 所选项须全部存在</p>
 <div class="tools"><label v-for="(v,k) in elements" :key="k"><input type="checkbox" v-model="form.elements" :value="k">{{v}}</label></div>
 <label v-if="!lib.layered||form.modules.includes('live')">动作匹配提示<select v-model="form.allow" :disabled="!!form.movement"><option value="">跟随画面判断</option><option value="still">保持静止</option><option value="glint">仅局部光泽</option><option value="finger">已有手指与吊坠 · 指尖微动</option><option value="wrist">手持展示 · 手腕微调</option><option value="breath">真人穿戴 · 呼吸起伏</option></select></label>
 <small v-if="!lib.layered">动作规则按实际动作匹配。要限制动作，请将匹配的动作设为不限。镜头模式独立，动作与场景不兼容时保持静止。</small>
 </div>
 <label>用途说明<input v-model="form.description" placeholder="仅后台可见，不发送给模型"></label>
 </div>
 <details v-if="lib.liveV2&&form.stages.includes('video')&&form.modules.includes('live')"><summary>Live 可用变量与匹配说明</summary>
 <LiveVariables/></details>
 <div v-if="lib.layered" class="tools"><button :class="{on:!whole}" @click="whole=false">分章编辑</button><button :class="{on:whole}" @click="whole=true">完整原文</button>
 <select style="width:auto;margin:0" aria-label="添加章节" @change="e=>{const input=e.target as HTMLSelectElement;if(input.value)append('## '+input.value+'\n');input.value=''}"><option value="">＋ 添加章节</option><option v-for="h in chapterTitles" :key="h">{{h}}</option></select>
 <button class="push" @click="open('匹配预览')">查看完整提示词</button></div>
 <div v-if="lib.layered&&!whole">
 <label v-for="(p,i) in chapters" :key="i" class="chapter">{{p.name}}
 <textarea :value="p.text" :rows="Math.max(3,Math.ceil(p.text.length/42))" @input="chapter(i,($event.target as HTMLTextAreaElement).value)"/></label></div>
 <label v-else>规则正文<small v-if="form.group==='重拍流程'">保留 ## 章节标题以按阶段匹配。适用范围可在上方配置。</small><textarea v-model="form.body" rows="12" maxlength="8000" placeholder="使用 ## 章节名称 分段，或直接输入完整规则"></textarea></label>
 <section v-if="lib.liveV2&&form.modules.includes('live')&&form.stages.includes('video')&&!form.adapter.startsWith('seed')" class="scene-box">
 <h3>MiniMax H3 · 文戏与武戏</h3>
 <p>中文供审阅。按官方 I2VA 写法同步维护英文执行稿。保存草稿、预览与发布不会调用翻译模型。</p>
 <label>独立中文审阅稿（留空沿用上方正文）<textarea v-model="form.h3Zh" rows="4"/></label>
 <details v-if="current&&form.h3Zh!==current.h3Zh" open><summary>中文审阅稿与当前发布版对比</summary><RuleDiff :before="current.h3Zh||current.body" :after="form.h3Zh||form.body"/></details>
 <label v-if="form.h3Subject||form.exclusive==='live-detail'">英文商品名称<input v-model="form.h3Subject"></label>
 <label>{{form.livePhase==='vision'?'文字模型英文指令':'MiniMax 英文执行稿'}}<textarea v-model="form.h3Body" lang="en" rows="7" spellcheck="false" placeholder="按官方 Skill 填写英文稿。原规则已是英文时可直接沿用。"/></label>
 <details v-if="current&&form.h3Body!==current.h3Body" open><summary>英文稿与当前发布版对比</summary><RuleDiff :before="current.h3Body" :after="form.h3Body"/></details>
 </section>
 <details v-if="lib.layered" class="source"><summary>提示词与编辑入口</summary>
 <p>以下模板与商品策略仍然生效。点击进入原文编辑器，可保存草稿、发布或回退。Live 各阶段可在「Live 分阶段」中编辑，可查看当前生效的提示词。</p>
 <div class="tools"><RouterLink v-for="item in sourceLinks" :key="item.label" :to="{path:'/admin/prompts',query:{feature:item.feature,subject:form.subject||'通用商品',area:item.area}}">{{item.label}} ↗</RouterLink></div></details>
 <details v-if="current&&form.body!==current.body" open><summary>与当前发布版对比</summary><RuleDiff :before="current.body" :after="form.body" restore @restore="append"/></details>
 <div class="tools"><label><input v-model="form.enabled" type="checkbox">参与匹配</label><small>{{form.body.length}} / 8000</small>
 <button class="push" @click="open('匹配预览')">预览</button><button class="save" @click="mutate('draft')">保存草稿</button>
 <button v-if="!dirty&&lib.history.some(x=>x.id===selected)" class="save" @click="mutate('publish',selected)">发布此版本</button></div>
 </template>
 <template v-else-if="tab==='匹配预览'">
 <label v-if="lib.layered&&!canvas"><input type="checkbox" v-model="published">使用已发布模板、商品策略及适配规则</label>
 <p v-if="canvas">输入画布节点提示词，预览本库当前版本与编辑结果。画廊 H3 视频可粘贴完整英文执行稿，不会提交生成。</p>
 <p v-else-if="lib.layered">在本地编译样例。带入本张计划或笔记可查看完整文本，真实任务的逐张设置请到历史回放核对。未发布的修改只在候选栏试用。</p>
 <p v-else>将当前编辑内容临时替换同名规则进行模拟。优先级相同时优先具体类目，再比较模型与动作。不会提交模型请求。</p>
 <div class="grid">
 <label>测试模块<select v-model="ctx.module" @change="setModule"><option v-for="(v,k) in modules" :key="k" :value="k">{{v}}</option></select></label>
 <label>阶段<select v-model="ctx.stage"><option v-for="k in stageMap[ctx.module]" :key="k" :value="k">{{stages[k]}}</option></select></label>
 <label>商品类目<select v-model="ctx.subject"><option v-for="x in scopeKeys" :key="x">{{x}}</option></select></label>
 <label>模型 ID<input v-model="ctx.model"></label>
 <template v-if="!canvas"><label>动作<select v-model="ctx.action"><option v-if="ctx.module!=='live'" value="">无</option><option v-for="x in ctx.module==='live'?motionTypes:actions" :key="x" :value="x">{{({subtle:'轻微动态',camera:'镜头运动',product:'商品展示'} as Record<string,string>)[x]||x}}</option></select></label>
 <label v-if="lib.liveV2&&ctx.module==='live'">预览生成方式<select v-model="liveMode"><option value="standard">标准生成</option><option value="advanced">高级生成</option></select></label>
 <label v-if="['images','full-note'].includes(ctx.module)">预览生成方式<select v-model="ctx.scenePolicy"><option value="">不限</option><option v-for="(v,k) in sceneScopes" :key="k" :value="k">{{v}}</option></select></label>
 <label v-if="['images','full-note'].includes(ctx.module)">组图顺序<select v-model="ctx.shotOrder"><option v-for="n in 10" :key="n" :value="String(n-1)">第 {{n}} 张</option></select></label>
 <label>保留方式<select v-model="ctx.product" ><option value="">无</option><option v-for="(v,k) in products" :key="k" :value="k">{{v}}</option></select></label>
 <label v-if="lib.layered&&ctx.stage==='copy'">创作方向<select v-model="style"><option v-for="d in copyDirections" :key="d.key">{{d.name}}</option></select></label>
 <label v-if="lib.layered&&['plan','image','video'].includes(ctx.stage)">{{ctx.stage==='video'?'动态幅度':'变化幅度'}}<select v-model="strength"><option value="轻微">{{ctx.stage==='video'?'轻柔':'轻微'}}</option><option>适中</option><option v-if="ctx.stage!=='video'">较大</option></select></label>
 <label v-if="!lib.layered||!published">原系统规则<textarea rows="4" v-model="source"/></label>
 <label v-if="lib.layered&&ctx.stage!=='video'">已确认商品资料<textarea rows="3" v-model="facts"/></label>
 </template><label v-if="canvas">画布节点提示词<textarea rows="6" v-model="data"/></label>
 <label v-else-if="lib.layered||ctx.module!=='live'">{{ctx.stage==='video'?'自定义动作要求（选填）':ctx.stage==='image'?'本张拍摄计划':ctx.stage==='copy'?'原笔记文案':'任务数据'}}<textarea rows="4" v-model="data"/></label></div>
 <div v-if="!canvas&&lib.layered&&['image','plan','redo'].includes(ctx.stage)" class="scene-box">
 <div class="grid">
 <label v-if="published&&ctx.stage!=='redo'">主视觉识别结果（可选）<textarea rows="4" v-model="observation" placeholder="粘贴第一阶段 JSON，自动匹配类目、拍法和可见范围。留空使用手选条件。"/></label>
 <label>拍摄方式<select v-model="ctx.camera"><option value="">未指定</option><option v-for="v in ['镜面自拍','他拍','本人视角','俯拍','近拍','前置自拍']" :key="v">{{v}}</option></select></label>
 <label>可见范围<select v-model="ctx.framing"><option value="">未指定</option><option v-for="v in ['全身','半身','腰胯','腿部','上脚','局部','特写','整体']" :key="v">{{v}}</option></select></label>
 </div>
 <label>样例展示方式<select v-model="ctx.display"><option value="">不指定</option><option v-for="(v,k) in displays" :key="k" :value="k">{{v}}</option></select></label>
 <div class="tools"><label v-for="(v,k) in elements" :key="k"><input type="checkbox" v-model="ctx.elements" :value="k">{{v}}</label></div></div>
 <div v-if="(!lib.layered||lib.liveV2)&&ctx.module==='live'&&ctx.stage==='video'" class="scene-box">
 <p v-if="lib.liveV2">{{liveMode==='advanced'?'粘贴已有识图规划回复，可查看按该回复组装的执行稿。留空可查看识图请求和临时分镜。':'留空可检查无拍摄资料时的标准稿。已有拍摄资料用于匹配类目和场景，不沿用高级规划的动作。'}} 离线对比不调用模型。</p>
 <label>样例展示方式<select v-model="ctx.display"><option value="">不指定</option><option v-for="(v,k) in displays" :key="k" :value="k">{{v}}</option></select></label>
 <div class="tools"><label v-for="(v,k) in elements" :key="k"><input type="checkbox" v-model="ctx.elements" :value="k">{{v}}</label></div>
 <template v-if="lib.liveV2">
  <label v-if="liveMode==='advanced'">识图与动作规划回复（选填）<textarea v-model="liveReply" rows="5" placeholder="粘贴已有 JSON 回复。MiniMax 英文分镜使用回复中的 en 字段。"/></label>
  <template v-else>
   <label>已有拍摄资料（选填）<textarea v-model="liveScene" rows="4" placeholder="填写画面中已有的承托和位置，例如手托餐盘。也可粘贴带 scene、support 或 shotPrompt 等字段的 JSON。"/></label>
   <button @click="withoutLiveScene">清空资料与展示条件</button>
  </template>
 </template>
 <label v-else><input type="checkbox" v-model="factory">模拟内置分镜 · 5 秒轻柔</label>
 </div>
 <button class="save" @click="preview">离线对比</button>
 <SkillComparison v-if="simulation&&lib.layered" :value="simulation" @select="follow"/>
 <template v-else-if="simulation?.candidate.trace">
 <p v-if="simulation.candidate.trace.context?.movement">允许动作 · {{movements[simulation.candidate.trace.context.movement]}}</p>
 <p>命中 {{simulation.candidate.trace.hits.length}} 项 · {{simulation.candidate.trace.before}} → {{simulation.candidate.trace.after}} 字符</p>
 <div class="tools"><span v-for="h in simulation.candidate.trace.hits" :key="h.id">{{h.title}} {{h.version?'v'+h.version:'草稿'}}</span></div>
 <p v-if="simulation.candidate.trace.skipped.length">互斥与跳过 · {{simulation.candidate.trace.skipped.join('、')}}</p>
 <p v-if="simulation.candidate.trace.removed.length">精简 · {{simulation.candidate.trace.removed.join('、')}}</p>
 <div class="grid"><div>当前运行版本<pre v-for="m in simulation.previous.messages">{{m.content}}</pre></div><div>启用草稿后<pre v-for="m in simulation.candidate.messages">{{m.content}}</pre></div></div>
 </template></template>
 <template v-else>
 <p>当前发布 {{current?'v'+current.version:'无'}} · 选择历史版本可查看完整规则和匹配条件。</p>
 <details v-for="h in history" :key="h.id"><summary>v{{h.version}}　{{h.id===current?.id?'当前':h.published?'历史':'草稿'}}　{{time(h.published||h.created)}}</summary>
 <pre>{{h.body}}</pre><template v-if="h.h3Body">
 <template v-if="h.h3Zh"><small>中文审阅稿</small><pre>{{h.h3Zh}}</pre></template>
 <small>MiniMax 英文执行稿</small><pre lang="en">{{h.h3Body}}</pre>
 <RuleDiff v-if="h.h3Body!==form.h3Body" :before="h.h3Body" :after="form.h3Body"/></template><RuleDiff v-if="h.body!==form.body" :before="h.body" :after="form.body" restore @restore="append"/><small>{{h.subject||'全部类目'}} · {{h.adapter||h.model||'全部模型'}} · {{h.stages.map(x=>stages[x]).join('、')}} · 优先级 {{h.priority}}</small>
 <div class="tools"><button @click="choose(h)">载入编辑</button><button v-if="current?.id!==h.id" @click="mutate(h.published?'rollback':'publish',h.id)">{{h.published?'回退到':'发布'}} v{{h.version}}</button></div></details>
 <p v-if="!history.length">此技能还未保存。</p></template>
 </article>
 </fieldset>
 <article v-else class="glass-panel">
 <h2>最近 {{audit.length}} 次业务调用</h2><p>按版本统计命中和成功次数。同一次调用可以命中多条规则，费用仅在调用记录里列一次。</p>
 <div class="tools"><span v-for="s in stats" :key="s.label">{{s.label}} · 命中 {{s.n}} · 成功 {{s.success}}</span></div>
 <details v-for="a in audit" :key="a.id"><summary>{{time(a.created_at)}}　{{a.feature}} · {{a.model_id}}　{{a.status}}　{{a.trace?'命中 '+a.trace.hits.length+' 项':'无 Skill 快照'}}</summary>
 <p>{{a.id}} · 费用 {{a.charge_cny_micros==null?'未记录':'¥'+a.charge_cny_micros/1000000}} · 返回图片 {{a.returned_images??'—'}} · 输出 {{a.output_count}}</p>
 <template v-if="a.trace"><p v-if="a.trace.context.display">{{displays[a.trace.context.display]}} · {{a.trace.context.elements?.map(x=>elements[x]).join('、')}} · {{movements[a.trace.context.movement||'']}}</p><p>{{a.trace.context.subject}} · {{stages[a.trace.context.stage]}} · {{a.trace.before}} → {{a.trace.after}} 字符 · {{a.trace.release}}</p>
 <div class="tools"><span v-for="h in a.trace.hits" :key="h.id">{{h.title}} v{{h.version}}</span></div><p>{{[...a.trace.removed,...a.trace.skipped].join(' · ')}}</p></template>
 </details></article>
</section>
</template>
<style scoped>
.source a{color:var(--blue);border:1px solid var(--rule);border-radius:8px;padding:7px 10px;text-decoration:none}.chapter{color:#e5eef5;margin:16px 0;font-weight:600}.chapter textarea{font-weight:400}.tools h2{font-size:20px;margin:0}.scene-box{padding:16px;margin:16px 0;background:#81d8fa08;border:1px solid #81d8fa30;border-radius:12px;display:grid;gap:10px}
.scene-box h3,.scene-box p{margin:0}.scene-box .tools label{padding:5px 9px;background:#ffffff08;border-radius:8px}.scene-box .tools label:has(:checked){background:#78ddf21c;color:var(--blue)}

.skill-page{--rule:#ffffff1a;--blue:#86e6f6;min-width:0}
.work,.grid{display:grid;grid-template-columns:minmax(256px,28%) minmax(0,1fr);gap:16px;min-width:0;padding:0;border:0;margin:0}
.grid{grid-template-columns:repeat(2,minmax(0,1fr));gap:12px;margin:15px 0}
aside,article{min-width:0;padding:20px;align-self:start;overflow-wrap:anywhere}
.tools{display:flex;align-items:center;gap:9px;flex-wrap:wrap;margin-block:10px}
.push{margin-left:auto}
nav{display:grid;gap:4px;max-height:66vh;overflow:auto;margin-top:12px}
button,span{padding:8px 13px;border:1px solid var(--rule);border-radius:9px;background:#ffffff07;color:inherit;font:inherit;font-size:14px;cursor:pointer}
nav button{text-align:left;display:grid;gap:5px;overflow-wrap:anywhere}
small,p,label{color:#b6bdc6;font-size:14px}
p{line-height:1.65;margin:10px 0}
.on,button:hover,span{color:var(--blue);background:#73dcee12;border-color:#73dcee55}
span{cursor:default;font-size:13px}
.save{background:var(--blue);color:#12252b;font-weight:650}
label{display:block;margin:4px 0}
select,input:not([type=checkbox],[type=file]),textarea{display:block;width:100%;margin-top:6px;padding:10px;box-sizing:border-box;background:#16161a;color:#f4f5f6;border:1px solid var(--rule);border-radius:8px;font:inherit}
textarea{resize:vertical;line-height:1.65}
input[type=checkbox]{accent-color:var(--blue);vertical-align:middle;margin-right:5px}
details{border-top:1px solid var(--rule);padding:15px 0}
summary{cursor:pointer}pre{white-space:pre-wrap;overflow-wrap:anywhere;padding:14px;background:#0003;line-height:1.65}
[role=alert]{color:#ffa29f}[role=status]{color:var(--blue)}
:disabled{opacity:.6}
@media(max-width:950px){.work,.grid{grid-template-columns:1fr}nav{max-height:200px}}
</style>

<style scoped>
.workflow{padding:22px;margin:16px 0}
.workflow .tools label{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
.workflow .tools select{margin:0;width:auto;max-width:100%}
.workflow summary small{margin-left:10px;color:var(--blue)}
.workflow details{padding:15px 0;border-top:1px solid var(--lg-line)}
.workflow summary{cursor:pointer;font-weight:600}
.workflow pre{white-space:pre-wrap;line-height:1.85;overflow-wrap:anywhere;font:inherit;max-height:none}
</style>

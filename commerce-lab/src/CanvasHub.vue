<script setup>
import {confirmAction} from '../../src/client/services/decision'
import {ref,computed,onMounted,defineAsyncComponent,watch} from 'vue'
import {galleryRequest} from './studio.js'
const GalleryBrowser=defineAsyncComponent(()=>import('../../src/client/pages/gallery/GalleryBrowser.vue'))
import {X,Heart,Plus,ArrowRight,Search,Workflow,BookOpen,ArrowLeft} from 'lucide-vue-next'
import {isJob} from '../fusion.mjs'
import {order,expand} from '../workflows.mjs'
import {nodeTitle,diagram,inputs} from './blueprints'
const props=defineProps(['call','initial','inside','draft','currentName','useTemplate'])
const emit=defineEmits(['close','insert','suite'])
const kind=ref(props.initial==='personal'?'flow':props.initial||'skill'),query=ref(''),filter=ref('全部'),cat=ref('全部分类'),sort=ref('精选'),focus=ref(null),busy=ref(false),error=ref('')
const official=ref(props.initial==='flow'&&!props.draft)
const isOfficial=computed(()=>kind.value==='flow'&&official.value&&!form.value&&!focus.value)
const applying=ref(false),root=ref()
const db=ref({items:[],likes:[]}),form=ref(props.draft||null)
watch([kind,official,focus,form],()=>root.value?.scrollTo(0,0))
const records=computed(()=>db.value.items.filter(s=>s.kind===kind.value))
const categories=computed(()=>['全部分类',...new Set(records.value.map(s=>s.category))])
const liked=s=>db.value.likes.includes(s.id)
const rows=computed(()=>records.value.filter(s=>(cat.value==='全部分类'||s.category===cat.value)&&(filter.value==='全部'?(kind.value==='skill'||!s.builtin):filter.value==='内置示例'?s.builtin:filter.value==='我的收藏'?liked(s):filter.value==='我创建的'?s.mine:s.shared)&&(s.title+s.category+s.nodes.map(n=>[n.label,n.text,n.prompt].join(' ')).join(' ')).toLowerCase().includes(query.value.trim().toLowerCase())).sort((a,b)=>sort.value==='精选'?Number(!!b.featured)-Number(!!a.featured):sort.value==='常用'?b.uses-a.uses:sort.value==='收藏'?b.stars-a.stars:0))
const processNodes=computed(()=>{const src=focus.value.nodes;try{return order(src,src.map(n=>n.id))}catch{return src}})
function editOfficial(s){
 form.value={curate:true,kind:'skill',id:s?.id,title:s?.title||'',category:s?.category||'商品创作',text:s?.nodes[0].text||'',audience:s?.audience||'all',featured:!!s?.featured}
}
function feature(s){safe(async()=>{db.value=await props.call('hub',{action:'curate',id:s.id,featured:!s.featured,audience:'all'})})}
const chart=computed(()=>diagram(focus.value.nodes))
const cover=s=>s.cover?'/api/v1/commerce/api/flow-cover/'+s.id:''
const info=s=>s.kind==='skill'?s.nodes[0]?.text||s.lockedReason||'解锁后查看完整技能步骤':s.nodes.length+' 个节点 · '+s.nodes.filter(n=>isJob(n.type)).length+' 个生成步骤'
async function safe(f){
 if(busy.value)return
 busy.value=true;error.value=''
 try{await f()}catch(e){error.value=e.message}finally{busy.value=false}
}
onMounted(()=>safe(async()=>db.value=await props.call('hub')))
function change(k,showOfficial=false){official.value=showOfficial;kind.value=k;focus.value=null;query.value='';cat.value='全部分类';filter.value='全部'}
async function manage(s,action,value){
 if(action==='remove'&&!await confirmAction('删除画布条目？','已导入的画布将保留。','确认删除','danger'))return
 if(action==='share'&&!await confirmAction(value?'共享画布？':'撤回共享？',value?'其他有画布权限的账号将可见全部文字、提示词、技能、节点连接和选定的封面。请确认有权分享且未包含私人内容。':'确认撤回共享？已经复制的内容会保留。',value?'确认共享':'撤回共享','warning'))return
 safe(async()=>{db.value=await props.call('hub',{action,id:s.id,value,confirm:true})})
}
function save(){safe(async()=>{
 const v=form.value
 if(v.curate){db.value=await props.call('hub',{...v,action:'curate'});form.value=null;change('skill');return}
 db.value=await props.call('hub',{action:'save',source:v.source,kind:v.kind,title:v.title,category:v.category,text:v.text,board:v.board,revision:v.revision,cover:v.cover})
 form.value=null;change(v.kind);filter.value='我创建的'
})}
const unlockLabel=s=>s.lockedReason||'免费解锁'
function apply(s,fresh=false,stages=false){safe(async()=>{
 if(s.lockedReason)return
 if(s.needsUnlock){
  if(!await confirmAction('免费解锁技能？','解锁可重复使用，不会触发模型调用。运行模型时由供应商计费。','确认解锁','warning'))return
  await props.call('hub',{action:'unlock',id:s.unlockId,price:0,revision:s.revision})
  db.value=await props.call('hub')
  focus.value=db.value.items.find(i=>i.id===s.id)
  return
 }
 const nodes=(await props.call('hub',{action:'use',id:s.id})).nodes
 const steps=stages?expand({shots:['遵循制作方法完成商品主视觉。'],inspect:true},'',[{label:'商品原图',file:''}],nodes[0].text):nodes
 emit('insert',{nodes:steps,fresh,title:s.title,kind:stages?'flow':s.kind,source:!s.builtin&&s.kind==='flow'?s.id:null})
})}
</script>
<template>
<div class="hub" ref="root" :class="{official:isOfficial}">
 <div class="bar lead">
  <div class="row"><button v-if="focus||form" @click="focus=null;form=null"><ArrowLeft/>返回</button>
   <template v-else>
    <button :class="{chosen:isOfficial}" @click="change('flow',true)">探索画廊</button>
    <button :class="{chosen:kind==='flow'&&!official}" @click="change('flow')">我的工作流</button>
    <button :class="{chosen:kind==='skill'}" @click="change('skill')">技能市场</button>
    <button v-if="!inside" @click="emit('suite')">商品套装库</button></template>
  </div>
  <div class="row"><a v-if="isOfficial" class="openGallery" href="/app/commerce/gallery" target="_blank" rel="noopener">独立打开 ↗</a><button v-if="db.level==='editor'&&!form&&!focus&&kind==='skill'" @click="editOfficial()">维护本机 Skill</button><button v-if="!form&&!focus&&kind==='skill'" @click="form={kind:'skill',title:'',category:'自定义',text:''}"><Plus/>新建 Skill</button>
   <button v-if="inside" :disabled="applying" @click="emit('close')" aria-label="关闭面板"><X/></button></div>
 </div>
 <p v-if="error&&!isOfficial" class="ink">{{error}}</p>
 <GalleryBrowser v-if="isOfficial" embedded can-edit :request="galleryRequest" :current-name="currentName" :use-template="useTemplate" @working="applying=$event"/>
 <div v-else-if="form" class="stack form">
  <h2>{{form.kind==='skill'?'保存为可复用的 Skill':'保存到我的工作流'}}</h2>
  <input placeholder="名称" maxlength="48" v-model="form.title"><input placeholder="分类" maxlength="24" v-model="form.category">
  <div class="row" v-if="form.curate"><select v-model="form.audience"><option value="all">所有工作区</option><option value="editor">仅管理员 · 下架</option></select><label><input type="checkbox" v-model="form.featured">精选推荐</label></div>
  <textarea v-if="form.kind==='skill'" v-model="form.text" placeholder="填写工作方法、保留特征和画面要求。连接到生成节点后生效。" maxlength="8000"/>
  <template v-else>
   <small>保存布局、连线和全部文字。素材留空，模型和成品不随工作流复制。可选一张图片用于封面。</small>
   <div class="row covers"><button @click="form.cover=''" :class="{chosen:!form.cover}">只用节点图</button><button v-for="f in form.files" @click="form.cover=f" :class="{chosen:form.cover===f}"><img loading="lazy" decoding="async" :src="'/api/v1/commerce/file/'+f"></button></div>
  </template>
  <button class="primary" @click="save" :disabled="busy">{{form.curate?'保存本机技能与可见范围':'保存 · 仅自己可见'}}</button>
 </div>
 <template v-else-if="focus">
  <h2>{{focus.title}}</h2><p>{{focus.category}} · 只读预览 · 套用后可自由修改，不自动提交</p>
  <div v-if="focus.lockedReason||focus.needsUnlock" class="row"><button class="primary" :disabled="busy||!!focus.lockedReason" @click="apply(focus)">{{unlockLabel(focus)}}</button></div>
  <div v-else class="detail">
   <svg v-if="focus.kind==='flow'" :viewBox="chart.box">
    <line v-for="[a,b] in chart.edges" :x1="a.x+230" :y1="a.y+75" :x2="b.x" :y2="b.y+75" stroke="#9584d3" stroke-width="6"/>
    <g v-for="n in chart.items" :transform="'translate('+n.x+' '+n.y+')'"><rect width="270" height="150" rx="20" fill="white" stroke="#d8d6e7" stroke-width="3"/>
     <text x="22" y="56" fill="#8261c3" font-size="26">{{n.type}}</text><text x="22" y="109" font-size="29">{{nodeTitle(n).slice(0,8)}}</text>
    </g>
   </svg>
   <div class="instructions"><div v-for="(n,i) in processNodes"><b>{{i+1}} · {{nodeTitle(n)}}</b><small v-if="inputs(n).length">接收节点 {{inputs(n).map(id=>processNodes.findIndex(k=>k.id===id)+1).join('、')}}</small><p>{{n.text||n.prompt}}</p></div></div>
  </div>
  <div v-if="!focus.lockedReason&&!focus.needsUnlock" class="row"><button v-if="focus.kind==='skill'" @click="apply(focus,false,true)">展开分析 → 规划 → 出图 → 检查</button><button class="primary" @click="apply(focus)" :disabled="busy">加入当前画布</button><button @click="apply(focus,true)" :disabled="busy">复制到新画布</button></div>
 </template>
 <template v-else>
  <h2>{{kind==='skill'?'技能市场':'我的工作流与社区共享'}}</h2>
  <p>{{kind==='skill'?'选用一个 Skill，将它连接到提示词或图像生成节点，可同时控制多组画面。':'管理自己保存的流程和收藏，或复制他人共享的流程。原画布保持不变。'}}</p>
  <div class="bar filters"><div class="row"><button v-for="s in (kind==='flow'?['全部','我创建的','我的收藏','已共享','内置示例']:['全部','我创建的','我的收藏','已共享'])"  @click="filter=s" :class="{chosen:filter===s}">{{s}}</button></div>
   <div class="row"><input v-model="query" placeholder="搜索标题、方法、提示词"><select v-model="cat"><option v-for="s in categories">{{s}}</option></select><select v-model="sort"><option>精选</option><option>最新</option><option>常用</option><option>收藏</option></select></div>
  </div>
  <div class="tiles" :class="{skillCards:kind==='skill'}">
   <article v-for="s in rows" :key="s.id">
    <button class="face" :aria-label="'查看'+s.title" @click="focus=s">
     <img loading="lazy" decoding="async" v-if="cover(s)" :src="cover(s)">
     <template v-else-if="s.kind==='flow'"><Workflow/><span v-for="n in s.nodes.slice(0,5)">{{nodeTitle(n).slice(0,8)}}</span></template>
     <template v-else><BookOpen/>{{s.category}}<small v-if="!s.lockedReason">{{s.needsUnlock?unlockLabel(s):s.mine?'我的技能':'可使用'}}</small></template>
    </button>
    <div v-if="db.level==='editor'&&!s.builtin" class="row"><button class="link" v-if="s.official" @click="editOfficial(s)">编辑本机技能 · {{s.audience}}</button><button v-else-if="s.shared" class="link" @click="feature(s)">{{s.featured?'取消精选':'设为精选'}}</button></div>
    <h3>{{s.title}}</h3><small class="summary">{{info(s)}}</small>
    <small>{{s.featured?'精选 · ':''}}{{s.remix?'二创 · ':''}}{{s.official?'本机':s.builtin?'内置':s.shared?'已共享':'仅自己'}} · {{s.category}}</small>
    <div class="row"><button @click="apply(s)" class="primary" :disabled="busy||!!s.lockedReason">{{s.needsUnlock||s.lockedReason?unlockLabel(s):s.kind==='skill'?'添加 Skill':'套用工作流'}}<ArrowRight/></button><button class="icon" :aria-pressed="liked(s)" aria-label="收藏" @click="manage(s,'like',!liked(s))"><Heart :fill="liked(s)?'#ce2446':'none'"/></button></div>
    <div class="bar"><button class="link" @click="focus=s">{{s.kind==='flow'?'查看创作过程':'查看方法'}}</button><template v-if="s.mine"><button class="link" @click="manage(s,'share',!s.shared)">{{s.shared?'撤回':'共享'}}</button><button class="link" @click="manage(s,'remove')">删除</button></template></div>
   </article>
  </div>
  <p v-if="!rows.length&&!busy">{{kind==='flow'&&filter==='全部'?'这里会显示你保存或他人共享的工作流。可在探索画廊挑选社区模板。':'暂无匹配内容'}}</p><small>{{db.level==='editor'?'系统管理员':'本机用户'}}</small>
 </template>
</div>
</template>
<style scoped>
.hub{padding:0 24px 30px;overflow:auto;min-height:0;background:var(--lg-surface);flex:1}
.hub .lead{position:sticky;top:0;z-index:1;padding:14px 0;margin-bottom:10px;background:color-mix(in srgb,var(--lg-surface) 97%,transparent)}
.hub .filters,.hub .row{flex-wrap:wrap;gap:6px}
.hub .filters{gap:8px;margin:18px 0}
.hub:not(.official) button,.hub:not(.official) input,.hub:not(.official) select,.hub .lead button{padding:7px 11px;font-size:13px}
.hub .link{padding:2px;font-size:12px}
.tiles{display:grid;grid-template-columns:repeat(auto-fill,minmax(222px,1fr));gap:14px}
.tiles article{padding:12px;border:1px solid var(--lg-line);border-radius:16px;background:var(--lg-surface);display:flex;flex-direction:column;gap:10px;overflow:hidden}
.tiles h3{word-break:break-all}
.hub .face{background:linear-gradient(125deg,var(--lg-raised),var(--lg-raised));border:none;color:var(--lg-accent);min-height:76px;flex-wrap:wrap;padding:16px;overflow:hidden}
.face:has(span),.face:has(img){height:170px;padding:10px}
.hub .face:has(img){padding:0}
.face img{width:100%;height:170px;object-fit:cover}
.face span{border-radius:6px;background:var(--lg-surface);padding:6px}
.summary{display:-webkit-box;-webkit-line-clamp:3;-webkit-box-orient:vertical;overflow:hidden;margin-bottom:auto}
.hub .primary{flex:1}
.form{max-width:620px;margin:30px auto}
.form textarea{height:240px}
.covers img{width:54px;height:60px;object-fit:cover}
.detail{display:flex;flex-wrap:wrap;gap:20px;margin:20px 0}
.detail svg{width:58%;max-height:50vh;min-width:260px;flex:2;background:var(--lg-raised);border-radius:15px}
.instructions{flex:1;min-width:220px;overflow:auto;max-height:52vh;background:var(--lg-surface);border-radius:12px;padding:16px}
.hub.official{background:#0e1117;padding:0;overscroll-behavior:contain}
.hub.official .lead{margin:0;padding:14px clamp(14px,2.5vw,42px);background:#11151cf7;z-index:5}
.hub .lead{flex-wrap:wrap;gap:8px;border-bottom:1px solid #ffffff12;z-index:5}
.hub .lead button.chosen{background:#83edff1c;color:#89ebfa;border-color:#83edff35}
.openGallery{font-size:13px;color:#9cdcea;text-decoration:none;margin-right:12px}
.skillCards{grid-template-columns:repeat(auto-fill,minmax(min(100%,260px),1fr));gap:16px;margin-top:24px}
.skillCards article{border-color:#323d45;padding:18px;background:linear-gradient(145deg,#17282f,#171a20 62%);gap:14px}
.hub .skillCards .face{justify-content:flex-start;padding:0;background:transparent;min-height:36px;gap:9px}
.skillCards .face small{margin-left:auto;color:#bad4d8}
.skillCards .summary{font-size:13px;line-height:1.65}
@media(max-width:680px){.hub{padding:0 12px 18px}.hub .lead button{padding:6px 8px}.openGallery{display:none}.hub.official .lead{padding:10px}.hub .lead .row{gap:4px}}
</style>
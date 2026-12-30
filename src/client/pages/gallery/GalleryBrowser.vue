<script setup lang="ts">
import {computed,ref,onMounted,nextTick,watch} from 'vue'
import {vPreview} from './preview'
import {isImage,problems,adaptable,type GalleryDetail,type GalleryItem} from '../../../../shared/gallery'
type Target={id:string;name:string;revision:number;count:number}
const props=defineProps<{
 request:<T>(path:string,body?:unknown)=>Promise<T>
 boardKey?:string
 canEdit:boolean
 embedded?:boolean
 currentName?:string
 useTemplate?:(body:Record<string,unknown>,append:boolean)=>Promise<void>
}>()
const emit=defineEmits(['paid','working'])
const targets=ref<Target[]>(),choice=ref('')
const adapt=ref(false)
const adjustable=computed(()=>{const d=active.value?.doc;return d?d.nodes.filter((_,i)=>problems(d,i)&&adaptable(d,i)).length:0})
const items=ref<GalleryItem[]>([]),active=ref<GalleryDetail>(),notice=ref(''),busy=ref(false),loaded=ref(false)
const tab=ref(0),cat=ref(''),query=ref(''),limit=ref(24),slide=ref(0),media=ref(''),zoom=ref(1)
const dialog=ref<HTMLDialogElement>(),confirmBox=ref<HTMLDialogElement>(),flow=ref<HTMLElement>(),video=ref<HTMLVideoElement>()
const heroList=computed(()=>items.value.filter(t=>t.featured).sort((a,b)=>b.featured-a.featured))
const hero=computed(()=>heroList.value[slide.value])
const categories=computed(()=>[...new Set(['服装鞋包','珠宝首饰','美妆护理','美味食品','数码家电','创意应用',...items.value.map(i=>i.category)])].filter(c=>items.value.some(i=>i.category===c)))
const filtered=computed(()=>items.value.filter(i=>(!cat.value||i.category===cat.value)&&[true,!i.videos,i.videos,i.unlocked,i.liked][tab.value]&&(i.category+' '+i.title+' '+i.description).toLowerCase().includes(query.value.trim().toLowerCase())))
const mediaList=computed(()=>active.value?[...new Set([active.value.cover,...active.value.doc.media.filter(m=>!isImage(m)),...active.value.doc.media])]:[])
const layout=computed(()=>{
 const nodes=active.value?.doc.nodes||[]
 const x=Math.min(...nodes.map(n=>n.x)),y=Math.min(...nodes.map(n=>n.y))
 const pos=nodes.map(n=>({x:n.x-x+25,y:n.y-y+25}))
 return {pos,box:'0 0 '+(Math.max(...pos.map(n=>n.x))+315)+' '+(Math.max(...pos.map(n=>n.y))+190)}
})
const labels={image:'图片',text:'文本',video:'视频',audio:'音频'}

const post=<T,>(body:unknown)=>props.request<T>('/gallery',body)
watch([tab,cat,query],()=>limit.value=24)
async function run(fn:()=>Promise<void>){
 if(busy.value)return
 busy.value=true;notice.value=''
 try{await fn()}catch(e){notice.value=(e as Error).message}finally{busy.value=false}
}
async function load(){
 items.value=await props.request<GalleryItem[]>('/gallery');loaded.value=true
}
async function detail(id:string,board=''){
 const t=await props.request<GalleryDetail>('/gallery?'+(board?'board='+encodeURIComponent(board):'id='+id))
 targets.value=undefined;choice.value='';adapt.value=false;active.value=t;media.value=t.cover;zoom.value=1
 await nextTick()
 if(dialog.value&&!dialog.value.open)dialog.value.showModal()
 if(dialog.value)dialog.value.scrollTop=0
}
function ask(){notice.value='';video.value?.pause();confirmBox.value?.showModal()}
function open(t:GalleryItem,direct=false){
 run(async()=>{await detail(t.id);if(direct&&!active.value?.lockedReason&&!active.value?.unlocked)ask()})
}
function unlock(){
 run(async()=>{
 const t=active.value!
 await post({action:'unlock',id:t.id,price:0,revision:t.revision})
 confirmBox.value?.close()
 const row=items.value.find(i=>i.id===t.id)
 if(row)row.unlocked=1
 await detail(t.id)
 })
}
function chooseTarget(){
 run(async()=>{
  targets.value=await props.request<Target[]>('/gallery?targets=1')
  choice.value=''
 })
}
function copy(append=false){
 run(async()=>{
  const t=active.value!
  const body={action:append?'append':'copy',adapt:adapt.value,id:t.id,revision:t.revision}
  const target=targets.value?.find(b=>b.id===choice.value)
  if(append&&!props.useTemplate&&!target)throw Error('请选择目标画布')
  emit('working',true)
  try{
   if(props.useTemplate){await props.useTemplate(body,append);return}
   const result=await post<{id:string}>({...body,target:target?.id,boardRevision:target?.revision})
   location.assign('/app/commerce/editor?galleryBoard='+encodeURIComponent(result.id))
  }finally{emit('working',false)}
 })
}
function like(t:GalleryItem){run(async()=>{await post({id:t.id,action:'like',value:!t.liked});t.liked=+!t.liked})}
function jump(i:number){
 const el=flow.value?.querySelectorAll('details')[i]
 if(el){el.open=true;el.scrollIntoView({block:'nearest'})}
}
const price=(t:GalleryItem)=>t.lockedReason|| (t.unlocked?'使用模板':'免费解锁')
onMounted(()=>run(async()=>{await load();if(props.boardKey)await detail('',props.boardKey)}))
</script>
<template>
<div class="gallery">
 <section class="hero" v-if="hero">
  <img :key="hero.id" v-preview="[hero.cover,'large']"  alt="" style="object-position:50% 56%">
  <div class="heroText"><div class="eyebrow">✦ 编辑精选 <i/> FEATURED</div><h1>{{hero.title.split(' · ')[0]}}</h1><p>{{hero.description}}</p>
  <div class="heroActions"><button class="galleryPrimary" @click="open(hero)">查看模板　↗</button><button class="circle" :aria-pressed="!!hero.liked" aria-label="收藏精选" @click="like(hero)">{{hero.liked?'♥':'♡'}}</button></div></div>
  <div class="slide" v-if="heroList.length>1"><b>{{String(slide+1).padStart(2,'0')}}　/　{{String(heroList.length).padStart(2,'0')}}</b><span><i :style="{width:100/heroList.length+'%',marginLeft:100*slide/heroList.length+'%'}"/></span>
  <button class="circle" aria-label="上一张" @click="slide=(slide+heroList.length-1)%heroList.length">‹</button><button class="circle" aria-label="下一张" @click="slide=(slide+1)%heroList.length">›</button></div>
 </section>
 <div class="galleryToolbar"><h2>探索画廊</h2><i class="sep"/><div class="galleryTabs"><button v-for="(s,i) in ['全部','图片','视频','已解锁','我的收藏']" :key="s" :class="{sel:i===tab}" @click="tab=i">{{s}}</button></div>
 <div class="fill"/><label class="search"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="10" cy="10" r="7"/><path d="M15 15l6 6"/></svg><input v-model="query" type="search" placeholder="搜索模板或商品"></label>
 <a v-if="!embedded&&canEdit" class="text" href="/app/commerce/editor#workflows">社区与我的工作流 ↗</a></div>
 <div class="cats"><button v-for="c in ['',...categories.slice(0,6)]" :key="c" :class="{sel:c===cat}" @click="cat=c">{{c||'全部分类'}}</button>
 <select v-if="categories.length>6" :class="{sel:categories.indexOf(cat)>=6}" aria-label="更多分类" :value="categories.indexOf(cat)>=6?cat:''" @change="cat=($event.target as HTMLSelectElement).value"><option value="">更多分类</option><option v-for="c in categories.slice(6)" :key="c">{{c}}</option></select>
 <small>{{filtered.length}} 个模板</small></div>
 <div class="notice" v-if="notice">{{notice}}</div>
 <section class="grid">
  <article class="card" v-for="t in filtered.slice(0,limit)" :key="t.id">
   <button class="poster" :aria-label="'查看'+t.title" @click="open(t)"><img loading="lazy" decoding="async" v-preview="[t.cover,'thumb']"  alt=""><span class="chip"><span aria-hidden="true">{{t.videos?'▶':'▧'}}</span>{{t.videos?'视频':'图片'}}</span><span class="tag">{{t.count}} 个节点</span></button>
   <button class="heart" aria-label="收藏模板" :aria-pressed="!!t.liked" @click="like(t)">{{t.liked?'♥':'♡'}}</button>
   <button class="caption" :title="t.title" @click="open(t)">{{t.title}}</button><div class="line"><small>{{t.category}}</small><button class="text" @click="open(t,true)">{{price(t)}} ↗</button></div>
  </article>
  <div v-if="!filtered.length" class="empty">{{loaded?'暂无匹配的模板':'正在读取画廊…'}}</div>
 </section>
 <button class="ghost more" v-if="limit<filtered.length" @click="limit+=24">加载更多</button>
 <dialog class="galleryDialog detail" ref="dialog" @cancel="busy&&$event.preventDefault()" @close="active=undefined;notice=''">
 <template v-if="active">
  <div class="line top"><span>模板详情</span><button class="close" aria-label="关闭详情" :disabled="busy" @click="dialog?.close()">×</button></div>
  <div class="split">
   <div class="viewer"><div class="stage">
    <img v-if="isImage(media)" v-preview="[media,'large']" alt="模板示例">
    <video v-else-if="media.endsWith('.mp4')" ref="video" :key="media" controls muted autoplay playsinline v-preview="[media,'video']" />
    <audio v-else controls :key="media" v-preview="[media,'audio']" />
   </div>
   <div class="thumbs"><button v-for="(m,i) in mediaList" :key="m" :class="{sel:m===media}" :aria-label="'素材'+(i+1)" @click="media=m"><img v-if="isImage(m)" loading="lazy" v-preview="[m,'thumb']" alt=""><template v-else-if="m.endsWith('.mp4')"><img v-preview="[m,'poster']" alt=""><span class="playMark">▶ 视频</span></template><span v-else>{{m.endsWith('mp4')?'▷ 视频':'音频'}} {{i}}</span></button></div>
   <small>{{mediaList.indexOf(media)+1}} / {{mediaList.length}}　·　示例素材</small></div>
   <div class="info"><div class="eyebrow">✦ {{active.category}}</div><h2>{{active.title}}</h2><p>{{active.description}}</p>
    <div class="spec"><div class="line"><p>工作流节点</p>{{active.doc.nodes.length}} 个</div><div class="line"><p>示例图片</p>{{mediaList.filter(isImage).length}} 张</div>
    <div class="line"><p>示例视频</p>{{mediaList.filter(m=>m.endsWith('mp4')).length}} 段</div><div class="line"><p>解锁方式</p>{{active.unlocked?'已永久解锁':price(active)}}</div></div>
    <p v-if="active.adaptedJobs===0" class="notice">仅供参考 · 这份模板缺少可执行的完整参数。可以查看原流程、示例和提示词，这些参考节点不能提交生成。</p>
    <small v-else-if="active.jobs!==undefined">副本含 {{adapt?active.adaptedJobs:active.jobs}} 个生成节点{{!adapt&&active.adaptedJobs!==active.jobs?'，选择适配后为 '+active.adaptedJobs+' 个':''}}</small>
    <details v-if="active.hints?.length" class="notice"><summary>查看 {{active.hints.length}} 条节点适配说明</summary><div v-for="hint in active.hints" :key="hint">{{hint}}</div></details>
    <details v-if="active.issues.length"  class="notice"><summary>{{active.issues.length}} 个节点无法按原参数执行，查看原因</summary>{{active.issues.join('\n')}}</details>
    <small v-if="!active.snapshot">套用后可切换模型。不兼容节点及其下游暂停，独立分支可继续运行。</small>
    <small v-if="active.videos&&!active.snapshot">生成视频前，请在「API 与模型」中配置个人视频模型，并核对参考素材、时长和画幅。</small>
    <label class="adapt"  v-if="adjustable&&active.unlocked&&!active.lockedReason&&!active.snapshot"><input type="checkbox" v-model="adapt"> 适配 {{adjustable}} 个节点至本站规格<br>仅将不支持的图片画幅调整为最接近的可用比例，视频参数保持原样。</label>
    <div class="fill"/><div v-if="notice" class="notice">{{notice}}</div>
    <button v-if="active.lockedReason" disabled class="galleryPrimary">{{active.lockedReason}}</button>
    <template v-else-if="!active.snapshot">
     <button v-if="!active.unlocked" class="galleryPrimary" :disabled="busy" @click="ask">{{price(active)}}</button>
     <template v-else>
      <small v-if="active.issues.length>(adapt?adjustable:0)" class="notice">{{(adapt?active.adaptedJobs:active.jobs)?'可运行独立分支':'复制供查看 · 暂不可运行'}}</small>
      <button v-if="useTemplate" class="galleryPrimary" :disabled="busy" @click="copy(true)">添加到当前画布</button>
      <small v-if="useTemplate" class="targetName">当前画布 · {{currentName}}　原有节点会保留</small>
      <button :class="useTemplate?'ghost':'galleryPrimary'" :disabled="busy" @click="copy()">新建画布使用</button>
      <button v-if="!useTemplate&&!targets" class="ghost" :disabled="busy" @click="chooseTarget">添加到已有画布</button>
      <div v-if="targets?.length" class="targetChoice">
       <select aria-label="目标画布" v-model="choice"><option value="" disabled>请选择目标画布</option><option v-for="b in targets" :key="b.id" :value="b.id">{{b.name}} · {{b.count}} 个节点 · {{b.id.slice(-5)}}</option></select>
       <small>按已保存的版本添加。若在其他窗口打开，请先保存修改，添加后刷新该窗口。</small>
       <button class="ghost" :disabled="busy||!choice" @click="copy(true)">确认添加并打开</button>
      </div>
      <small v-else-if="targets">暂无已有画布，请新建画布使用。</small>
     </template>
    </template>
    <small>{{active.snapshot?'当前画布的原始版本，仅供查看。':'永久保留解锁记录，使用需符合当前权限。复制不启动生成，运行模型可能产生供应商费用。'}}</small>
   </div>
  </div>
  <div class="flow" ref="flow"><div class="line"><b>创作流程</b><div class="flex"><small>{{active.unlocked&&!active.lockedReason?'点击节点查看内容':'解锁后查看节点提示词'}}</small><button class="subtle" @click="zoom=Math.max(1,zoom/1.6)">−</button><button class="subtle" @click="zoom=1">适应</button><button class="subtle" @click="zoom=Math.min(14,zoom*1.6)">＋</button></div></div>
   <div class="graph"><svg :viewBox="layout.box" :style="zoom>1?{width:zoom*100+'%',maxHeight:'none'}:{}">
    <path v-for="([a,b],i) in active.doc.edges" :key="i" stroke="#43849b" stroke-width="5" fill="none" :d="'M'+(layout.pos[a].x+260)+' '+(layout.pos[a].y+65)+' L'+layout.pos[b].x+' '+(layout.pos[b].y+65)"/>
    <g v-for="(p,i) in layout.pos" :key="i" :transform="'translate('+p.x+','+p.y+')'" @click="jump(i)"><rect width="265" height="132" rx="20" fill="#192635" stroke="#436077" stroke-width="4"/><text x="21" y="54" font-size="28" fill="#82eaff">{{i+1}} · {{labels[active.doc.nodes[i].k]}}</text><text x="21" y="102" font-size="28" fill="white">{{active.doc.nodes[i].t.slice(0,8)}}</text></g>
   </svg></div>
   <template v-if="active.unlocked&&!active.lockedReason"><p class="notice" v-for="(n,i) in active.doc.notes" :key="i">{{n.text}}</p>
   <div class="steps"><details v-for="(n,i) in active.doc.nodes" :key="i"><summary>{{i+1}} · {{labels[n.k]}}　{{n.t}}</summary><div class="nodeContent"><button v-if="n.mi>=0" class="text" @click="media=active.doc.media[n.mi];dialog?.scrollTo(0,0)">查看素材 ↑</button><div><small v-if="n.settings?.modelId">原模型 {{n.settings.modelId}}<br></small><small>{{n.settings?.params}}</small><p>{{n.txt||'未填写提示词'}}</p><p v-if="n.content&&n.content!==n.txt&&n.k==='text'">{{n.content}}</p></div></div></details></div></template>
  </div>
 </template></dialog>
 <dialog class="galleryDialog confirm" ref="confirmBox" @close="notice=''"><template v-if="active"><h2>免费解锁模板</h2><p>{{active.title}}</p><p>解锁后可重复使用，本次不会请求模型。</p><p v-if="notice" class="notice">{{notice}}</p><div class="flex"><button class="ghost" @click="confirmBox?.close()">取消</button><button class="galleryPrimary" :disabled="busy" @click="unlock">确认免费解锁</button></div></template></dialog>
</div></template>
<style scoped>
.thumbs button{position:relative}
.thumbs .playMark{position:absolute;inset:auto 0 0;background:#000a;color:white;line-height:1.5}
</style>
<style scoped src="./gallery.css"></style>
<style scoped>
.gallery .adapt{font-size:13px;color:#bbdce6;line-height:1.6;padding:10px 0}.gallery .adapt input{width:16px;height:16px;appearance:auto;accent-color:var(--a);vertical-align:middle}.gallery .circle,.gallery .heart,.gallery .close{font-size:22px}.gallery button[aria-pressed=true]{color:#ff889c}.gallery .search svg{width:16px;height:16px}.gallery .poster .chip,.gallery .poster .tag{width:auto;height:auto}.gallery button:disabled{opacity:.55;cursor:wait}.gallery button.galleryPrimary{min-height:42px;background:linear-gradient(110deg,#9cf5fe,#6bdcff);color:#071923}.gallery .eyebrow{font-size:13px}.gallery .notice{color:#efb981}.gallery .graph g{cursor:pointer}.gallery .thumbs span{font-size:12px}
</style>

<style scoped>
.galleryDialog .viewer .stage{display:block}
.galleryDialog .stage>img:not([src]){visibility:hidden}
.galleryDialog .stage>video,.galleryDialog .stage>img{display:block;margin:auto;width:100%;height:100%;object-fit:contain}
.targetChoice{display:grid;gap:10px;min-width:0}
.gallery .targetChoice select{width:100%;background:#1c232c;border:1px solid #394857;padding:10px;border-radius:9px}
.targetName{overflow-wrap:anywhere}
.gallery .info>.ghost,.gallery .targetChoice .ghost{min-height:40px;border:1px solid #435362;color:#ccedf5;border-radius:10px}
@media(max-width:720px){.gallery .split{grid-template-columns:minmax(0,1fr)}.gallery .info{width:100%;min-width:0}.gallery .galleryToolbar{flex-wrap:wrap}.gallery .hero h1{font-size:22px}.gallery .galleryTabs,.gallery .cats{flex-wrap:wrap}.gallery .flow{padding:16px}}
</style>

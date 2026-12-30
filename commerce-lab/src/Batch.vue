<script setup>
import DeliveryBadge from '../../src/client/components/DeliveryBadge.vue'
import RollingProgress from '../../src/client/components/RollingProgress.vue'
import {checkQuote} from './studio.js'
import PlanPrice from './PlanPrice.vue'
import {ref,computed,watch,onUnmounted} from 'vue'
import {Plus,Trash2,ArrowUp,ArrowDown,ArrowRight,ImagePlus,Layers,ShieldCheck,CheckCircle2} from 'lucide-vue-next'
import {aspects,frameSize,scenes,colors,active,projectIds} from '../core.mjs'
const props=defineProps(['call','projects','history','refresh','bound','draft'])
const emit=defineEmits(['open','settings'])
const batch=props.draft
const review=ref(null),consent=ref(false),busy=ref(false),err=ref(''),view=ref(props.history[0]?.token||'')
const current=computed(()=>props.history.find(h=>h.token===view.value))
const total=computed(()=>batch.rows.reduce((n,r)=>n+r.sources.length,0))
const items=computed(()=>current.value?.summary.map(s=>props.projects.find(p=>p.id===s.id)).filter(Boolean)||[])
function add(){
 batch.rows.push({id:crypto.randomUUID(),sku:'',name:'',protect:'',facts:'',price:'',sources:[]})
}
if(!batch.rows.length){add();add()}
function move(i,d){batch.rows.splice(i+d,0,...batch.rows.splice(i,1))}
async function act(fn){
 if(busy.value)return
 err.value='';busy.value=true
 try{await fn()}catch(e){err.value=e.message}finally{busy.value=false}
}
function upload(row,e){
 const files=[...e.target.files];e.target.value=''
 act(async()=>{
  if(row.sources.length+files.length>9)throw Error('每款最多 9 张')
  for(const f of files){
   if(f.size>8*1024*1024)throw Error('单张图片不能超过 8 MB')
   const data=await new Promise((ok,no)=>{const r=new FileReader();r.onload=()=>ok(r.result);r.onerror=no;r.readAsDataURL(f)})
   row.sources.push((await props.call('upload',{data})).file)
  }
 })
}
function quote(){
 act(async()=>{consent.value=false;review.value=await props.call('batch-quote',batch)})
}
function submit(){
 act(async()=>{
  checkQuote(review.value)
  const res=await props.call('batch-start',{...batch,confirmed:consent.value,accepted:JSON.stringify(review.value),allowCloud:review.value.count})
  await props.refresh()
  view.value=res.token;review.value=null
  batch.token=crypto.randomUUID()
 })
}
let timer
watch(()=>items.value.some(p=>p.running),running=>{
 clearInterval(timer)
 if(running)timer=setInterval(()=>props.refresh().catch(e=>err.value=e.message),1400)
},{immediate:true})
onUnmounted(()=>clearInterval(timer))
function voiceBatch(){
 batch.film=batch.film?null:{length:10,style:0,music:'morning',width:1080,voice:false,aspect:'3:4',captionStyle:'classic'}
}
function choose(token){view.value=token;review.value=null;err.value=''}
</script>
<template>
<main class="library batch">
 <div class="bar heading">
  <div class="row"><button :class="{chosen:!current}" @click="choose('')"><Plus/>编排批次</button>
   <select v-if="history.length" :value="view" @change="choose($event.target.value)">
    <option value="">历史批次 · {{history.length}}</option>
    <option v-for="h in history" :value="h.token">{{new Date(h.started).toLocaleString()}} · {{h.summary.length}} 款</option>
   </select></div>
  <small class="row"><ShieldCheck/>每款独立保存原图、特征与成品版本</small>
 </div>
 <div v-if="err" class="failure" role="alert">{{err}}</div>
 <template v-if="current">
  <div class="bar block"><h2>本批商品 · {{items.length}} 款</h2><span>{{items.filter(p=>p.state==='done').length}} 款完成</span></div>
  <article class="block job" v-for="p in items" :key="p.id">
   <div><b>{{p.config.sku}} · {{p.config.name}}</b><p>{{p.config.identity?.protect}}</p>
    <small v-if="current.summary.find(s=>s.id===p.id)?.reuse">复用已有项目</small>
    <small class="ink">{{Object.values(p.errors)[0]}}</small></div>
   <div class="row photos"><div v-for="(f,i) in p.config.sources" :key="i"><DeliveryBadge canvas mini :image="active(p,'image-'+(i+1))?.file"/><img :src="'/api/v1/commerce/file/'+(active(p,'image-'+(i+1))?.file||f)" :title="p.config.sku+'-'+(i+1)"></div></div>
   <div><span class="badge" :class="{green:p.state==='done'}">{{p.running?'队列处理中':p.state==='done'?'已完成':'请核对'}} · {{Object.keys(p.slots).length}} / {{projectIds(p).length}}</span>
    <RollingProgress label="批量生成进度" compact :paused="!p.running" :value="Object.keys(p.slots).length" :max="projectIds(p).length"/></div>
   <div class="stack"><a v-if="active(p,'movie-1')?.file" class="btn" :href="'/api/v1/commerce/file/'+active(p,'movie-1').file+'?download'">下载宣传片</a><button @click="emit('open',p.id)">打开该款<ArrowRight/></button></div>
  </article>
 </template>
 <div v-else class="columns">
 <div>
  <div class="bar heading"><h2>商品分组 <small>{{batch.rows.length}} 款 · {{total}} 张实拍</small></h2>
   <button :disabled="busy||!!review||batch.rows.length>=12" @click="add"><Plus/>添加款式</button></div>
  <fieldset :disabled="busy||!!review">
  <article class="block" v-for="(r,i) in batch.rows" :key="r.id">
   <div class="bar"><b><span class="num">{{String(i+1).padStart(2,'0')}}</span>{{r.sku||'未命名款式'}}</b>
    <div class="row"><button class="link" title="上移" :disabled="!i" @click="move(i,-1)"><ArrowUp/></button>
     <button class="link" title="下移" :disabled="i===batch.rows.length-1" @click="move(i,1)"><ArrowDown/></button>
     <button class="link" title="删除款式" :disabled="batch.rows.length<=2" @click="batch.rows.splice(i,1)"><Trash2/></button></div></div>
   <div class="fields">
    <label>款号<input v-model="r.sku" maxlength="40" placeholder="如 A-01"></label>
    <label>商品名称<input v-model="r.name" maxlength="60" placeholder="填写该款名称"></label>
    <label>必须保留的特征<input v-model="r.protect" maxlength="160" placeholder="颜色、造型、部件数量等"></label>
   </div>
   <div class="photos row">
    <div v-for="(f,j) in r.sources" :key="f"><img :src="'/api/v1/commerce/file/'+f"><small>{{j+1}}</small><button title="移除图片" @click="r.sources.splice(j,1)">×</button></div>
    <label class="upload" tabindex="0" @keydown.enter.prevent="$event.currentTarget.querySelector('input').click()" v-if="r.sources.length<9"><ImagePlus/>添加实拍<input hidden type="file" multiple accept="image/png,image/jpeg,image/webp" @change="upload(r,$event)"></label>
    <small>{{r.sources.length}} / 9 张<br>按上传顺序逐张制作</small>
   </div>
   <details><summary>规格和活动价（选填）</summary><div class="row"><input v-model="r.facts" class="w" maxlength="160" placeholder="规格与卖点"><input v-model="r.price" placeholder="活动价（元）" maxlength="20"></div></details>
  </article>
  </fieldset>
 </div>
 <section class="block stack setup">
  <h2 class="row"><Layers/>统一制作设置</h2>
  <fieldset class="stack" :disabled="busy||!!review">
   <label>成品组合<select v-model="batch.pack"><option value="images">仅逐张主图</option><option value="movie">主图 + 宣传视频</option><option value="full">主图 + 详情 + 海报 + 文案 + 视频</option></select></label>
   <div class="row"><label>场景<select v-model.number="batch.scene"><option v-for="(s,i) in scenes" :value="i">{{s}}</option></select></label>
   <label>背景配色<select v-model.number="batch.style"><option v-for="(s,i) in colors" :value="i">{{s}}</option></select></label></div>
   <label>制作方式<select v-model="batch.engine"><option value="local">本机排版 · 不调用模型</option><option value="cloud">云端 AI · 高清逐张重绘</option></select></label>
   <label class="row" v-if="batch.engine==='cloud'"><input type="checkbox" v-model="batch.autoCheck">逐张 AI 一致性检查（额外调用）</label>
   <template v-if="batch.pack!=='images'">
    <label class="row"><input type="checkbox" :checked="!!batch.film" @change="voiceBatch">批量制作配乐宣传片</label>
    <div v-if="batch.film" class="stack grey">
     <label>本地脚本<select v-model.number="batch.film.style"><option v-for="(s,i) in ['新品发布','日常种草','细节展示']" :value="i">{{s}}</option></select></label>
     <div class="row"><label>时长<select v-model.number="batch.film.length"><option v-for="n in [6,10,15,20]" :value="n">{{n}} 秒</option></select></label>
     <label>音乐<select v-model="batch.film.music"><option value="off">关闭</option><option value="morning">朝露</option><option value="velvet">丝绒</option><option value="pulse">漫步</option></select></label></div>

     <div class="row"><label>比例<select v-model="batch.film.aspect"><option v-for="s in aspects">{{s}}</option></select></label>
     <label>字幕<select v-model="batch.film.captionStyle"><option value="classic">渐变</option><option value="bold">粗体</option><option value="clean">透明</option></select></label></div>
     <label>画质<select v-model.number="batch.film.width"><option v-for="n in [540,810,1080,1440]" :value="n">{{frameSize(n,batch.film.aspect).join(' × ')}}</option></select></label>
     <small>本地运镜只加配乐。打开单款项目后可选 AI 镜头并保留原声。</small>
    </div>
   </template>
   <small>每张实拍对应一个商品图位。宣传视频默认在本机合成，单款打开后可选 AI 镜头。</small>
  </fieldset>
  <small v-if="!review">提交后按款保存。当前未提交的分组在刷新时清空。</small>
  <button v-if="batch.engine==='cloud'&&!bound" @click="emit('settings')">查看模型绑定</button>
  <template v-if="review">
   <b>计划新增 {{review.count}} 次云端调用</b><p><PlanPrice :plan="review"/></p>
   <div class="bar" v-for="r in review.summary"><span>{{r.sku}} · {{r.images}} 张</span><span>{{r.rerender?'只重做本地视频':r.reuse?'复用原项目':r.count+' 次'}}</span></div>
   <small v-if="review.count">实拍和特征会发给所列模型，重绘后需核对原款。</small>
   <label class="row"><input type="checkbox" v-model="consent">已核对款式归属及图片使用权</label>
   <button class="primary" @click="submit" :disabled="busy||!consent"><CheckCircle2/>{{review.count?'确认付费提交 '+review.count+' 次':'确认制作或复用'}}</button>
   <button @click="review=null" :disabled="busy">返回调整</button>
  </template>
  <button v-else class="primary" @click="quote" :disabled="busy||!total||batch.engine==='cloud'&&!bound">{{busy?'处理中…':'核对批次与调用次数'}}<ArrowRight/></button>
 </section>
 </div>
</main>
</template>
<style scoped>
.batch{background:var(--lg-raised)}.heading{margin-bottom:18px}.heading h2 small{display:inline;margin-left:9px;font-weight:400}
.columns{display:grid;grid-template-columns:minmax(0,1fr) 316px;gap:22px;align-items:start}
.block{margin-bottom:15px;padding:18px 22px;background:var(--lg-surface);border:1px solid var(--line);border-radius:15px;box-shadow:0 3px 12px #30224204}
.num{display:inline-block;color:var(--lg-accent);background:var(--lg-tint);padding:4px 8px;border-radius:7px;margin-right:10px}
.fields{display:grid;grid-template-columns:1fr 1.4fr 2fr;gap:12px;margin:16px 0}
.batch label{font-size:13px;color:var(--lg-secondary);min-width:0;flex:1}
.batch input:not([type=checkbox]):not([type=file]),.batch select{display:block;margin-top:5px;width:100%}
.heading select{margin:0;width:auto}.setup{position:sticky;top:0;max-height:calc(100dvh - 170px);overflow:auto;gap:17px}
.photos{flex-wrap:wrap}.photos div{position:relative}.photos img,.upload{width:68px;height:82px;object-fit:cover;display:block;border-radius:8px}
.photos div small,.photos button{position:absolute;background:#1c142aaf;color:white;padding:1px 5px;font-size:12px;border:none;border-radius:5px}
.photos div small{left:4px;bottom:4px}.photos button{top:4px;right:4px}
.batch .upload{display:flex;align-items:center;justify-content:center;flex-direction:column;gap:5px;border:1px dashed var(--lg-edge);background:var(--lg-raised);cursor:pointer;flex:none;font-size:12px}
summary{cursor:pointer;color:var(--mut);font-size:12px;margin-top:12px}
.job{display:grid;align-items:center;grid-template-columns:1fr 1.65fr 145px auto;gap:20px}.failure{background:var(--lg-tint);color:var(--red);padding:12px;margin-bottom:14px;position:sticky;top:0;z-index:3}
@media(max-width:1030px){.columns,.job{grid-template-columns:1fr}.fields{grid-template-columns:1fr 1fr}.setup{position:static;max-height:none}}
</style>

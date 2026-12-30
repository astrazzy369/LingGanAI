<script setup lang="ts">
import {ref,computed,watch,onBeforeUnmount} from 'vue'
import {useRoute,useRouter,onBeforeRouteLeave,onBeforeRouteUpdate} from 'vue-router'
import RecordLibrary from '../../components/RecordLibrary.vue'
import DisplayPreview from '../../components/DisplayPreview.vue'
import {api} from '../../services/auth'
import {providerStatus} from '../../services/providers'
import {previewUrl} from '../../services/preview'
import {listRecords,imageUrl,getRecord,type BusinessRecord} from '../../services/business'
import {useAuthStore} from '../../stores/auth'
import {confirmAction} from '../../services/decision'
import {emptyBrand,planScope,makeOutline,productSummary,type Brief,type Entry,type PlanQuote,type PlanView,type Brand,type Period,type Variant} from '../../../../shared/content-plans'
import type {MemberModule} from '../../../../shared/module-access'

const auth=useAuthStore(),route=useRoute(),router=useRouter()
const base='/content-plans',path='/app/products'
let mounted=true
onBeforeUnmount(()=>{mounted=false})
function currentPlan(){
 const active=plan.value,identity=auth.identityEpoch,quoteKey=quote.value?.key
 return ()=>mounted&&route.path===path&&plan.value===active&&auth.identityEpoch===identity&&allowedPlan.value&&quote.value?.key===quoteKey
}
function recordKey(value:unknown){
 if(value==null)return ''
 if(typeof value!=='string'||!/^[A-Za-z0-9_-]{1,100}$/.test(value))throw Error('当前计划或商品链接无效，请从列表重新选择。')
 return value
}
const tab=computed(()=>route.query.plan||route.query.product||route.query.view==='plans'?'plans':route.query.view==='brands'?'brands':'products')
const can=(key:MemberModule)=>auth.user?.role==='admin'||!!auth.user?.modules?.includes(key)
const post=<T,>(p:string,body:unknown)=>api<T>(base+p,{method:'POST',body,csrf:auth.csrfToken})
const busy=ref(false),message=ref(''),error=ref(''),brands=ref<Brand[]>([]),brand=ref(emptyBrand()),brandBase=ref(''),library=ref<InstanceType<typeof RecordLibrary>>()
const fields={audience:'目标受众',tone:'文案语气',style:'视觉风格',facts:'固定事实',avoid:'禁用说法与元素'}
const products=ref<BusinessRecord[]>([]),search=ref(''),productId=ref(''),sku=ref(''),period=ref<Period>(7),count=ref(7)
const start=ref(new Date(Date.now()+28800000).toISOString().slice(0,10)),audience=ref(''),goal=ref(''),budget=ref<number>(),quote=ref<PlanQuote>(),priceError=ref('')
const product=computed(()=>products.value.find(p=>p.id===productId.value))
const variants=computed<Variant[]>(()=>product.value?.data.variants||[])
const variant=computed(()=>variants.value.find(v=>v.sku===sku.value))
const linked=computed(()=>brands.value.find(b=>b.id===product.value?.data.brandId))
const summary=computed(()=>product.value?productSummary(product.value.name,product.value.data,variant.value,linked.value):'')
const assets=computed<string[]>(()=>variant.value?.assetIds||product.value?.data.assetIds||[])
const history=ref<Pick<PlanView,'id'|'period'|'product'|'budget'>[]>([]),plan=ref<PlanView>(),draft=ref<Brief[]>([]),requestKey=ref(''),selected=ref(0)
const editor=ref<Brief>(),original=ref(''),entry=computed(()=>plan.value?.entries[selected.value])
const dirty=computed(()=>tab.value==='brands'?JSON.stringify(brand.value)!==brandBase.value:tab.value==='plans'?(draft.value.length>0||!!editor.value&&original.value!==JSON.stringify(editor.value)):!!library.value?.formDirty)
const discard=()=>!dirty.value||confirmAction('放弃未保存的内容？','已保存的计划和任务不会受到影响。','放弃修改','warning','继续编辑')
const canLeave=()=>!busy.value&&!library.value?.busy&&!library.value?.uploading&&discard()
onBeforeRouteLeave(canLeave)
onBeforeRouteUpdate(canLeave)
const total=computed(()=>(plan.value?.entries||[]).reduce((s,e)=>({held:s.held+e.held,paid:s.paid+e.paid,allocated:s.allocated+e.copyCap+e.imageCap*e.shots.length}),{held:0,paid:0,allocated:0}))
const estimate=computed(()=>quote.value?draft.value.reduce((n,e)=>n+quote.value!.copy+quote.value!.image*e.shots.length,0):null)
const available=computed(()=>Math.max(0,(plan.value?.budget||0)-total.value.allocated))
const perEntry=computed(()=>quote.value&&entry.value?quote.value.copy+entry.value.shots.length*quote.value.image:0)
const allowedPlan=computed(()=>can('planCreate')&&can(planScope(plan.value?.period||period.value))&&can('fullNote'))
const customCap=ref(false)
watch(estimate,n=>{if(!customCap.value&&draft.value.length)budget.value=n===null?undefined:Math.max(1,n)})
async function run(fn:()=>Promise<void>){
 if(busy.value)return
 busy.value=true;error.value=message.value=''
 try{await fn()}catch(e){error.value=e instanceof Error?e.message:'操作未完成，请刷新查看记录'}finally{busy.value=false}
}
function setBrand(b:Brand){brandBase.value=JSON.stringify(b);brand.value=JSON.parse(brandBase.value)}
async function loadBrands(){brands.value=can('brandBook')?(await api<{items:Brand[]}>(base+'/brands')).items:[]}
async function saveBrand(){
 if(!can('brandBook')||!brand.value.id&&brands.value.length&&!can('multiBrand'))return auth.denied()
 await run(async()=>{const {id}=await post<{id:string}>('/brands',brand.value);await loadBrands();setBrand(brands.value.find(b=>b.id===id)!);message.value='品牌资料已保存，已有计划继续使用原版本。'})
}
async function loadProducts(id=''){
 const list=(await listRecords('products',{q:search.value})).items
 if(id&&!list.some(p=>p.id===id))list.unshift(await getRecord('products',id))
 products.value=list;productId.value=id||list[0]?.id||'';choose()
}
function choose(){sku.value=variants.value[0]?.sku||'';audience.value=linked.value?.details.audience||''}
async function prices(){
 priceError.value='';quote.value=undefined
 if(!can('planCreate'))return
 try{
  const {mappings}=await providerStatus()
  if(!['text','image_edit'].every(p=>mappings.some(m=>m.purpose===p&&m.usable))){
   priceError.value='请先在「API 与模型」中绑定可用的文案与图片编辑模型。'
   return
  }
  quote.value=await api<PlanQuote>(base+'/quote')
 }catch(e){priceError.value=(e as Error).message}
}
function select(i:number){
 selected.value=i
 const e=entry.value
 if(e){editor.value={day:e.day,title:e.title,outline:e.outline,shots:[...e.shots]};original.value=JSON.stringify(editor.value)}
}
async function detail(id:string){plan.value=await api<PlanView>(base+'/'+id);select(Math.min(selected.value,plan.value.entries.length-1))}
async function refresh(){await run(async()=>{await Promise.all([detail(plan.value!.id),prices()])})}
async function load(){
 draft.value=[];editor.value=undefined;plan.value=undefined;selected.value=0;search.value=''
 if(tab.value==='products'){message.value=error.value='';return}
 await run(async()=>{
  if(tab.value==='brands'){setBrand(emptyBrand());await loadBrands();return}
  const id=recordKey(route.query.plan)
  await Promise.all([prices(),id?detail(id):loadBrands(),api<{items:typeof history.value}>(base).then(r=>{history.value=r.items})])
  if(!id)await loadProducts(recordKey(route.query.product))
 })
}
watch(()=>route.fullPath,load,{immediate:true})
async function preview(){
 if(!product.value||!start.value||!Number.isInteger(count.value)||count.value<1||count.value>period.value)return
 if(!allowedPlan.value||variant.value&&!can('productVariants')||product.value.data.brandId&&!can('brandBook'))return auth.denied()
 if(!/^20\d\d-\d\d-\d\d$/.test(start.value)){error.value='请选择 2000 至 2099 年的日期。';return}
 customCap.value=false
 draft.value=makeOutline(variant.value?.name||product.value.name,start.value,period.value,count.value,[audience.value,goal.value].filter(Boolean).join(' · '))
 budget.value=estimate.value===null?undefined:Math.max(estimate.value,1);requestKey.value=Array.from(crypto.getRandomValues(new Uint8Array(16)),v=>v.toString(16).padStart(2,'0')).join('')
}
async function savePlan(){
 if(!allowedPlan.value)return auth.denied()
 const p=product.value!
 let id=''
 await run(async()=>{
  const saved=await post<{id:string}>('',{productId:p.id,productVersion:p.version,brandVersion:linked.value?.version,sku:sku.value,audience:audience.value,goal:goal.value,period:period.value,budget:budget.value,entries:draft.value,key:requestKey.value})
  id=saved.id;draft.value=[]
 })
 if(id)await router.replace({path,query:{plan:id}})
}
const pending=computed(()=>plan.value?.entries.filter(e=>!e.batchId&&!e.taskId).slice(0,7)??[])
const batchCap=computed(()=>quote.value?pending.value.reduce((sum,e)=>sum+quote.value!.copy+e.shots.length*quote.value!.image,0):0)
async function startSeries(){
 if(!allowedPlan.value)return auth.denied()
 const p=plan.value,q=quote.value,rows=[...pending.value],valid=currentPlan()
 if(!q||!p||busy.value||dirty.value||!rows.length||batchCap.value>available.value)return
 const consent=await confirmAction('按日期提交 '+rows.length+' 篇文案与封面？',
  rows.map(e=>e.day.slice(5)+' · '+e.title).join('\n')+'\n本轮最多 '+rows.length*(q.image+q.copy)+' 次调用，含后续配图的整篇预算为 '+batchCap.value+' 次调用。每篇余图仍需单独确认。遇到队列已满或调用次数变化会停止，不会自动重试。','确认提交','warning','返回')
 if(!consent||busy.value||dirty.value||!valid())return
 await run(async()=>{
  let done=0
  try{
   for(const e of rows){
    if(!valid())break
    await post('/'+p.id+'/'+e.id+'/cover',{version:e.version,quote:q.key,confirm:'cover'})
    message.value='已确认提交 '+(++done)+' / '+rows.length+' 篇'
   }
  }finally{if(valid())await detail(p.id)}
 })
}
async function act(action:'edit'|'cover'|'complete'){
 const p=plan.value!,e=entry.value!,q=quote.value,valid=currentPlan()
 if(!allowedPlan.value)return auth.denied()
 if(action!=='edit'){
  if(!q||dirty.value||busy.value||action==='cover'&&perEntry.value>available.value)return
  const cover=action==='cover',sum=cover?q.copy+q.image:q.image*e.remaining
  if(!await confirmAction(cover?'确认生成文案和首图？':'已检查首图，继续生成？',e.day+' · '+e.title+'\n'+(cover?'文案和封面各一次，其余图片需再次确认。':'仅补齐 '+e.remaining+' 张配图，复用文案和封面。')+'本次最多 '+sum+' 次调用，按实际结算。','确认生成','warning','返回'))return
 }
 await run(async()=>{
  if(!valid()||entry.value!==e||action!=='edit'&&dirty.value)return
  await post('/'+p.id+'/'+e.id+'/'+action,{version:e.version,...(action==='edit'?{entry:editor.value}:{confirm:action,quote:q!.key})})
  if(!valid())return
  await detail(p.id)
  message.value=action==='edit'?'本篇已保存':'已提交，请在任务队列查看进度。'
 })
}
function state(e:Entry){
 if(!e.batchId)return e.taskId?'待确认提交':'待编辑'
 if(e.state==='done')return e.remaining?'待审首图':'已完成'
 return ({failed:'失败',paused:'已暂停',stopped:'已停止',running:'处理中',queued:'排队中'} as Record<string,string>)[e.state||'']||'查看任务'
}
async function switchBrand(b:Brand){
 if(!can('brandBook')||!b.id&&brands.value.length&&!can('multiBrand'))return auth.denied()
 if(await discard())setBrand(b)
}
async function switchEntry(i:number){if(i!==selected.value&&await discard())select(i)}
async function backToProduct(){if(await discard())draft.value=[]}
</script>
<template>
<div class="products-studio">
<nav aria-label="产品档案分区"><RouterLink :class="{on:tab==='products'}" :to="path">产品档案</RouterLink><RouterLink :class="{on:tab==='brands'}" :to="{path,query:{view:'brands'}}">品牌资料</RouterLink><RouterLink :class="{on:tab==='plans'}" :to="{path,query:{view:'plans'}}">内容计划</RouterLink></nav>
<RecordLibrary v-if="tab==='products'" ref="library" resource="products" title="产品档案" description="按商品整理主图、规格、款式与卖点，选择一款就能安排一周内容。"/>
<div v-else class="planner">
<header><div><h1>{{tab==='brands'?'品牌资料':plan?.product||'一个商品，一周内容'}}</h1><p>{{tab==='brands'?'管理品牌的受众、风格和不可改写的事实。':plan?'各篇独立提交，封面确认前不会制作其余配图。':'先排选题和分镜，再决定哪些值得生成。保存计划不会调用模型。'}}</p></div>
<button v-if="plan" class="secondary-button" :disabled="busy||dirty" @click="refresh">刷新任务与报价</button></header>
<div v-if="error||priceError&&tab==='plans'" class="notice" role="alert">{{error||priceError}}</div>
<p v-if="message" role="status">{{message}}</p>
<div class="split">
<aside v-if="tab==='brands'">
<button class="secondary-button" @click="switchBrand(emptyBrand())">＋ 新建品牌</button>
<button v-for="b in brands" :key="b.id" :class="{on:b.id===brand.id}" @click="switchBrand(b)">{{b.name}} · v{{b.version}}</button></aside>
<form v-if="tab==='brands'" @submit.prevent="saveBrand"><fieldset :disabled="busy">
<label>品牌名称<input v-model.trim="brand.name" maxlength="50" required placeholder="填写品牌名称"></label>
<label v-for="(v,k) in fields" :key="k">{{v}}<textarea v-model="brand.details[k]" rows="2" maxlength="300"/></label>
<button class="primary-button">{{can('brandBook')&&(brand.id||!brands.length||can('multiBrand'))?'保存品牌':'当前账号无权限'}}</button></fieldset></form>
<aside v-if="tab==='plans'">
<RouterLink class="secondary-button" :to="{path,query:{view:'plans'}}">＋ 新计划</RouterLink>
<h3>最近计划</h3><p v-if="!history.length">保存后可随时回来制作。</p>
<RouterLink v-for="p in history" :key="p.id" :class="{on:p.id===plan?.id}" :to="{path,query:{plan:p.id}}">{{p.product}}<small>{{p.period}} 天 · 预算 {{p.budget}} 次</small></RouterLink>
</aside>
<div v-if="tab==='plans'">
<p v-if="quote">预计调用次数　文案 {{quote.copy}} 次 / 篇　图片 {{quote.image}} 次 / 张，实际费用按供应商账单结算。</p>
<p v-if="!allowedPlan" class="notice">当前账号无权限，请选择已开放的计划周期。</p>
<template v-if="!plan">
<form v-if="!draft.length" @submit.prevent="preview"><fieldset :disabled="busy">
<div class="row"><input v-model="search" placeholder="按商品名搜索" aria-label="按商品名搜索" @keydown.enter.prevent="run(()=>loadProducts())"><button type="button" class="secondary-button" @click="run(()=>loadProducts())">搜索</button></div>
<label>选择商品<select v-model="productId" required @change="choose"><option v-for="p in products" :key="p.id" :value="p.id">{{p.name}}</option></select></label>
<p v-if="!products.length&&!busy">暂未找到商品，请先在产品档案内保存商品与参考图。</p>
<label v-if="variants.length">主推款式<select v-model="sku"><option v-for="v in variants" :key="v.sku" :value="v.sku">{{v.name}} · {{v.sku}}</option></select></label>
<div class="row"><DisplayPreview v-for="a in assets" :key="a" :src="previewUrl(imageUrl(a))" alt="本款参考图" class="sample"/></div>
<details v-if="product"><summary>核对商品和品牌事实 · {{assets.length}} 张图</summary><p>{{summary}}</p></details>
<label>目标受众<input v-model.trim="audience" maxlength="140" placeholder="例如通勤上班族"></label>
<label>本期重点<input v-model.trim="goal" maxlength="160" placeholder="希望重点表达的商品特点"></label>
<div class="row"><label>周期<select v-model.number="period" @change="count=period"><option :value="1">单篇</option><option :value="7">一周</option><option :value="30">30 天</option></select></label>
<label>从哪天开始<input v-model="start" type="date" min="2000-01-01" max="2099-12-31" required></label>
<label>篇数<input v-model.number="count" type="number" min="1" :max="period" required></label></div>
<button class="primary-button" :disabled="!product">{{!allowedPlan?'当前账号无权限':period===7?'生成一周选题 · 免费':'预览选题 · 免费'}}</button>
</fieldset></form>
<form v-else @submit.prevent="savePlan"><fieldset :disabled="busy">
<header><h2>{{product?.name}} · {{draft.length}} 篇</h2><button type="button" class="secondary-button" @click="backToProduct">重新安排</button></header>
<details v-for="(d,i) in draft" :key="i" :open="i===0"><summary>{{d.day}}　{{d.title}}</summary>
<label>标题<input v-model.trim="d.title" required maxlength="96"></label>
<label>内容方向<textarea v-model.trim="d.outline" rows="3" required maxlength="800"/></label>
<div v-for="(_,n) in d.shots" :key="n" class="row"><input v-model.trim="d.shots[n]" :aria-label="'分镜'+(n+1)" maxlength="180" required><button type="button" :disabled="d.shots.length===1" @click="d.shots.splice(n,1)">移除</button></div>
<button type="button" class="secondary-button" :disabled="d.shots.length>=5" @click="d.shots.push('')">＋ 分镜</button>
</details>
<p v-if="estimate!=null">全部制作按当前模型最多 {{estimate}} 次调用。每篇开始前按整篇上限占用计划预算，保存时不会调用模型。</p>
<label>计划调用上限（次，保存后固定）<input v-model.number="budget" type="number" min="1" max="1000000" required @input="customCap=true" placeholder="请手动填写预算上限"></label>
<small v-if="estimate!=null&&budget&&budget<estimate" class="notice">预算低于全部制作的上限。开始每篇时会核对剩余预算，超出时将暂停提交。</small>
<p v-if="!assets.length||assets.length>5">请先为所选款式设置 1 至 5 张参考图。</p>
<button class="primary-button" :disabled="!assets.length||assets.length>5">{{can(planScope(period))?'保存计划 · 暂不生成':'当前账号无权限'}}</button>
</fieldset></form></template>
<template v-else>
<div class="plan-totals"><span>预算 {{plan.budget}}</span><span>已安排 {{total.allocated}}</span><span>可安排 {{available}}</span><span>执行中 {{total.held}}</span><span>已完成 {{total.paid}} 次</span></div>
<details><summary>计划创建时的商品资料 · v{{plan.productVersion}}</summary><p>{{plan.snapshot.facts}}</p></details>
<details v-if="pending.length>1&&allowedPlan"><summary>按日期批量制作 · {{pending.length}} 篇未提交</summary>
<p>只提交各篇文案与封面，每次最多 7 篇。已有任务自动跳过，补齐配图前仍需逐篇核对。</p>
<p v-if="quote">本轮最多 {{pending.length*(quote.copy+quote.image)}} 次调用，含余图需安排 {{batchCap}} 次调用。{{batchCap>available?'计划预算不足，可逐篇提交。':''}}</p>
<button class="secondary-button" type="button" :disabled="busy||dirty||!quote||batchCap>available" @click="startSeries">核对并批量提交</button>
</details>
<div class="strip"><button v-for="(d,i) in plan.entries" :key="d.id" :class="{on:i===selected}" :disabled="busy" @click="switchEntry(i)">{{d.day.slice(5)}}<small>{{state(d)}}</small></button></div>
<form v-if="editor&&entry" @submit.prevent="act('edit')"><fieldset :disabled="busy||!!entry.taskId">
<label>标题<input v-model.trim="editor.title" required maxlength="96"></label>
<label>内容方向<textarea v-model.trim="editor.outline" rows="3" required maxlength="800"/></label>
<div v-for="(_,n) in editor.shots" :key="n" class="row"><label>{{n?'配图 '+n:'封面'}}<input v-model.trim="editor.shots[n]" required maxlength="180"></label><button type="button" v-if="!entry.taskId" :disabled="editor.shots.length===1" @click="editor.shots.splice(n,1)">移除</button></div>
<div class="row" v-if="!entry.taskId"><button type="button" class="secondary-button" :disabled="editor.shots.length>=5" @click="editor.shots.push('')">＋ 分镜</button><button class="secondary-button" :disabled="!dirty">保存本篇修改</button></div>
</fieldset></form>
<div v-if="entry" class="actions">
<DisplayPreview v-if="entry.cover" :src="previewUrl(imageUrl(entry.cover))" alt="待确认的首图" class="cover"/>
<p>本篇已完成 {{entry.paid}} 次调用，执行中 {{entry.held}} 次调用。{{dirty?'请先保存修改。':''}}</p>
<template v-if="!entry.batchId">
 <p v-if="quote&&!dirty" :class="{notice:perEntry>available}">整篇需安排 {{perEntry}} 次调用。{{perEntry>available?'剩余预算不足，请减少分镜或新建计划。':'本次只生成文案和封面。'}}</p>
 <button class="primary-button" :disabled="busy||dirty||!quote||perEntry>available" @click="act('cover')">生成文案与封面 {{quote?'· 最多 '+(quote.copy+quote.image)+' 次':''}}</button>
</template>
<button v-else-if="entry.state==='done'&&entry.remaining" class="primary-button" :disabled="busy||!entry.cover||!quote" @click="act('complete')">确认首图，补齐 {{entry.remaining}} 张 {{quote?'· 最多 '+quote.image*entry.remaining+' 次':''}}</button>
<p v-else>{{state(entry)}} · 刷新任务查看最新进度</p>
<RouterLink v-if="entry.workId" :to="{path:'/app/works',query:{work:entry.workId}}">打开作品选片与定稿 →</RouterLink>
</div></template>
</div></div></div></div>
</template>
<style scoped>
.products-studio{height:100%;min-height:0;display:flex;flex-direction:column;overflow:auto}
.products-studio nav,.row,.plan-totals,.strip,.planner header{display:flex;flex-wrap:wrap;gap:12px;align-items:center}
.products-studio nav{padding:12px 24px;border-bottom:1px solid #8884}
.products-studio nav a,.planner aside a,.planner aside button,.strip button{padding:10px 16px;color:inherit;text-decoration:none;border-radius:12px;text-align:left;overflow-wrap:anywhere}
.products-studio .on{background:#76dfef20;color:#8ae6f6}
.planner{width:min(1160px,100%);margin:0 auto;padding:26px;box-sizing:border-box}
.planner header{justify-content:space-between;margin-bottom:16px}
.planner p,.planner small{color:#b3b9c7;white-space:pre-wrap;overflow-wrap:anywhere;line-height:1.7}
.split{display:grid;grid-template-columns:minmax(170px,240px) minmax(0,1fr);gap:20px}
.planner aside,.planner form,.actions{border:1px solid #8884;border-radius:18px;background:#19191d;padding:20px;min-width:0}
.planner aside,.planner fieldset,.planner label,.actions{display:flex;flex-direction:column;gap:12px}
.planner aside{max-height:65vh;overflow:auto;padding:12px;align-self:start}
.planner :is(h1,h2,p,summary){overflow-wrap:anywhere}
.planner details p{white-space:pre-line;line-height:1.65}
.planner textarea{resize:vertical;line-height:1.6}
.planner :is(aside,.strip,.row) button:not(.primary-button){background:#222329;border:1px solid #8885;border-radius:10px;padding:10px 14px}
.planner :is(aside,.strip) button.on{background:#76dfef20;border-color:#76dfef77;color:#8ae6f6}
.planner s{color:#a2a7b2;font-size:13px}
.planner fieldset{border:none;margin:0;padding:0;min-width:0}
.planner label,.row>input{flex:1;min-width:95px;font-size:14px}
.planner :is(input,textarea,select){font:inherit;border:1px solid #8885;background:#24252b;color:inherit;border-radius:10px;padding:12px;width:100%;box-sizing:border-box}
.planner button{cursor:pointer;color:inherit}
.planner button.primary-button{background:#80e2ef;color:#102325;padding:12px 20px;font-weight:600;border-radius:12px}
.planner button:disabled{opacity:.55;cursor:default}
.planner details{border-bottom:1px solid #8884;padding:12px 0}
.planner summary{cursor:pointer;overflow-wrap:anywhere}
.planner details>*+*{margin-top:12px}
.planner small{display:block}
.sample{width:80px;height:80px;object-fit:cover;border-radius:10px}
.cover{width:min(100%,370px);max-height:440px;object-fit:contain;align-self:center}
.strip{flex-wrap:nowrap;overflow:auto;padding:16px 0}
.strip button{flex:none;border:1px solid #8885}
.plan-totals{font-variant-numeric:tabular-nums;justify-content:space-between;color:#8ae6f6;padding:14px;border:1px solid #80e2ef33;border-radius:12px;background:#80e2ef09}
.notice{color:#ffb09d;padding:12px}
.actions{margin-top:16px}
.actions a{color:#85dce9}
@media(max-width:780px){.split{display:flex;flex-direction:column}.planner aside{flex-direction:row;max-width:100%;box-sizing:border-box}.planner aside>*{flex:none;max-width:190px}.planner{padding:12px}.products-studio nav{gap:4px;padding:6px}.products-studio nav a{padding:10px}}
</style>

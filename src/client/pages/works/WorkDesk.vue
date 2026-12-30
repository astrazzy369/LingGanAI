<script setup lang="ts">
import {computed,nextTick,onBeforeUnmount,onMounted,ref,shallowRef,watch} from 'vue'
import {api,ApiError} from '../../services/auth'
import {getRecord,imageUrl} from '../../services/business'
import {previewUrl} from '../../services/preview'
import {useAuthStore} from '../../stores/auth'
import DisplayPreview from '../../components/DisplayPreview.vue'
import {chinaDay,qualityIssues,fonts,type DeliveryDraft,type Publication} from '../../../../shared/work-delivery'
import type {GalleryWork} from '../../../../shared/work-gallery'
import {drawLabels,exportPackage} from './work-export'
const props=defineProps<{work:GalleryWork;startCalendar?:boolean}>()
const work=shallowRef(props.work)
const emit=defineEmits<{saved:[boolean]}>()
const auth=useAuthStore()
const canEdit=computed(()=>auth.user?.role==='admin'||auth.user?.modules?.includes('workEdit'))
const canPlan=computed(()=>auth.user?.role==='admin'||auth.user?.modules?.includes('workCalendar'))
const page=ref('review'),draft=ref<DeliveryDraft>(),error=ref(''),message=ref(''),busy=ref(false)
const baseline=ref(''),agendaBase=ref(''),index=ref(0),layerIndex=ref(0)
const loading=ref(true),canvas=ref<HTMLCanvasElement>(),compare=ref(''),tool=ref<'move'|'mark'>('move')
const unavailable=ref(false),progress=ref(''),controller=new AbortController()
const active=computed(()=>draft.value?.shots[index.value]),label=computed(()=>active.value?.layers[layerIndex.value])
const publication=computed(()=>draft.value?.publication)
const cover=computed(()=>draft.value?.shots.find(s=>s.keep)?.id)
const selected=computed(()=>draft.value?.shots.filter(s=>s.keep)??[])
const duplicates=computed(()=>{
 const current=draft.value
 if(!current?.identicalSources?.length)return []
 return current.identicalSources.map(group=>current.shots.flatMap((s,i)=>s.keep&&group.includes(s.id)?[i+1]:[]))
  .filter(numbers=>numbers.length>1).map(numbers=>numbers.join('、'))
})
const ready=computed(()=>!!draft.value&&canEdit.value&&!draft.value.stale&&draft.value.finalized&&!dirty.value)
const changed=computed(()=>!!draft.value&&baseline.value!==JSON.stringify(draft.value.shots))
const agendaChanged=computed(()=>!!draft.value?.publication&&agendaBase.value!==JSON.stringify(draft.value.publication))
const dirty=computed(()=>changed.value||agendaChanged.value)
const topics=computed(()=>work.value.data.topics as string[]??[])
const metrics={likes:'点赞数',saves:'收藏数',inquiries:'咨询数',sales:'成交单数'}
const hasImages=computed(()=>!!draft.value?.shots.length)
function tab(section:string){
 if(section==='review'&&!canEdit.value||section==='calendar'&&!canPlan.value){auth.denied();return}
 page.value=section
}
function snapshot(){
 baseline.value=JSON.stringify(draft.value?.shots)
 agendaBase.value=JSON.stringify(draft.value?.publication)
}
function fail(e:unknown){if(!controller.signal.aborted)error.value=e instanceof Error?e.message:'操作失败，请稍后重试'}
// A plan may finish its remaining shots while the cover editor is open.
// Merge only a strict addition of assets into the same private edit revision.
// A competing manual save or deleted/replaced asset must never be overwritten.
async function reconcileUpdate(e:unknown){
 const d=draft.value
 if(!d||!(e instanceof ApiError)||e.code!=='VERSION_CONFLICT'||controller.signal.aborted)return fail(e)
 try{
  const latest=await api<DeliveryDraft>('/work-delivery?work='+encodeURIComponent(work.value.id),{signal:controller.signal})
  if(latest.revision!==d.revision||latest.workVersion<=d.workVersion||latest.shots.length<=d.shots.length||
    d.shots.some(s=>!latest.shots.some(n=>n.id===s.id)))return fail(e)
  const updated=await getRecord('works',work.value.id)
  if(controller.signal.aborted||updated.version!==latest.workVersion)return fail(e)
  const added=latest.shots.filter(s=>!d.shots.some(old=>old.id===s.id))
  work.value={...work.value,...updated}
  d.shots.push(...added);d.identicalSources=latest.identicalSources
  d.workVersion=latest.workVersion;d.finalized=false;d.stale=true
  emit('saved',false)
  error.value='作品新增 '+added.length+' 张图片，已保留当前选片和文字。此次未保存或导出，请核对后重新定稿。'
 }catch{fail(e)}
}
async function open(){
 loading.value=true;error.value=''
 try{
  const data=await api<DeliveryDraft>('/work-delivery?work='+encodeURIComponent(props.work.id),{signal:controller.signal})
  if(data.workVersion!==props.work.version)throw new Error('作品已有更新，请关闭窗口后重新打开。')
  draft.value=data;snapshot()
  if(!canEdit.value||props.startCalendar&&canPlan.value)page.value='calendar'
 }catch(e){fail(e)}finally{loading.value=false}
}
function pick(n:number){
 index.value=n;layerIndex.value=0;tool.value='move';unavailable.value=false
}
function move(delta:number){
 const d=draft.value;if(!d)return
 const from=index.value,to=from+delta
 if(to<0||to>=d.shots.length)return
 d.shots.splice(to,0,d.shots.splice(from,1)[0]);index.value=to
}
function addLayer(){
 const shot=active.value;if(!shot||shot.layers.length>=8)return
 shot.layers.push({text:'商品亮点',font:'黑体',size:7,x:50,y:Math.min(90,15+shot.layers.length*10),bold:true,color:'#ffffff',outline:true,shadow:false})
 layerIndex.value=shot.layers.length-1;tool.value='move'
}
function raise(){
 const layers=active.value?.layers;if(!layers?.length)return
 layers.push(layers.splice(layerIndex.value,1)[0]);layerIndex.value=layers.length-1
}
function remove(){
 active.value?.layers.splice(layerIndex.value,1)
 layerIndex.value=Math.max(0,layerIndex.value-1)
}
function place(event:PointerEvent){
 const shot=active.value,el=canvas.value;if(!shot||!el||busy.value)return
 if(event.type==='pointerdown')el.setPointerCapture(event.pointerId)
 else if(!el.hasPointerCapture(event.pointerId))return
 const box=el.getBoundingClientRect()
 const coord=(x:number)=>Math.max(0,Math.min(100,Math.round(x*100)))
 const position={x:coord((event.clientX-box.left)/box.width),y:coord((event.clientY-box.top)/box.height)}
 if(tool.value==='mark')shot.marker=position
 else if(label.value)Object.assign(label.value,position)
}
function paint(){
 const el=canvas.value,ctx=el?.getContext('2d')
 if(!ctx||!el)return
 ctx.clearRect(0,0,el.width,el.height)
 drawLabels(ctx,active.value?.layers??[])
}
function loaded(event:Event){
 const img=event.target as HTMLImageElement
 if(!canvas.value)return
 const scale=900/Math.max(img.naturalWidth,img.naturalHeight)
 canvas.value.width=Math.round(img.naturalWidth*scale);canvas.value.height=Math.round(img.naturalHeight*scale)
 unavailable.value=false;paint()
}
watch(()=>active.value?.layers,paint,{deep:true,flush:'post'})
watch(()=>active.value?.id,()=>{unavailable.value=false})
watch(dirty,()=>message.value='')
function alreadyFinal(){return !!draft.value?.finalized&&!changed.value&&!draft.value.stale}
async function save(finalize:boolean){
 const d=draft.value
 if(!d||busy.value)return
 if(d.shots.some(s=>s.layers.some(l=>!l.text.trim()))){error.value='请补齐或移除空白文字图层';return}
 const review=!!canEdit.value&&(changed.value||page.value==='review'||finalize!==alreadyFinal())
 if(review&&finalize&&hasImages.value&&!selected.value.length){error.value='至少采用一张图片后再定稿';return}
 busy.value=true;error.value='';message.value=''
 try{
  const body={work:work.value.id,workVersion:work.value.version,revision:d.revision,
   ...(review?{shots:d.shots,finalized:finalize}:{}),...(agendaChanged.value?{publication:d.publication}:{})}
  const {revision}=await api<{revision:number}>('/work-delivery',{method:'POST',csrf:auth.csrfToken,body,signal:controller.signal})
  if(controller.signal.aborted)return
  d.revision=revision
  if(review){d.finalized=finalize;d.stale=false}
  snapshot();emit('saved',d.finalized);await nextTick()
  message.value=review?(finalize?'定稿已保存，可下载素材包。':'已保存选片草稿。'):'发布记录已保存。'
 }catch(e){await reconcileUpdate(e)}finally{busy.value=false}
}
async function download(){
 if(!ready.value||busy.value||!draft.value)return
 busy.value=true;message.value='';error.value=''
 try{
  await exportPackage(work.value,draft.value,controller.signal,v=>progress.value=v)
  message.value='已发起 ZIP 下载，请在浏览器中确认。'
 }catch(e){await reconcileUpdate(e)}finally{busy.value=false;progress.value=''}
}
function metric(name:keyof Publication['metrics'],event:Event){
 if(publication.value){
  const el=event.target as HTMLInputElement
  publication.value.metrics[name]=el.value===''?null:Number(el.value)
 }
}
onMounted(open)
onBeforeUnmount(()=>controller.abort())
defineExpose({dirty,busy})
</script>
<template>
<div class="finishing">
 <p v-if="loading">正在读取定稿…</p>
 <template v-if="draft">
 <div class="subhead">
  <strong>{{work.name}}</strong>
  <span>{{alreadyFinal()?'✓ 已定稿':dirty?'有未保存修改':'草稿'}}</span>
 </div>
 <nav>
  <button type="button" :aria-pressed="page==='review'" @click="tab('review')">{{hasImages?'选片与排字':'作品定稿'}}</button>
  <button type="button" :aria-pressed="page==='calendar'" @click="tab('calendar')">排期与效果回填</button>
 </nav>
 <p v-if="draft.stale" class="alert">作品已更新，保留相同图片的排版。请检查顺序、文案与素材后重新定稿。</p>
 <fieldset :disabled="busy">
 <template v-if="page==='review'">
  <p v-for="group in duplicates" :key="group" class="alert">第 {{group}} 张采用了相同的原图。可对比排字后再决定是否保留。</p>
 <template v-if="active">
  <div class="strip">
   <button v-for="(s,i) in draft.shots" :key="s.id" :aria-pressed="i===index" :class="{muted:!s.keep}" @click="pick(i)">
    <DisplayPreview :src="previewUrl(imageUrl(s.id))" loading="lazy" :alt="'图 '+(i+1)"/>
    <span>{{s.keep?s.id===cover?'封面':i+1:'舍弃'}}</span>
   </button>
  </div>
  <div class="stage">
   <div>
    <div class="tools">
     <label><input type="checkbox" v-model="active.keep"/> 采用此图</label>
     <button :disabled="index===0" @click="move(-1)">← 前移</button>
     <button :disabled="index+1===draft.shots.length" @click="move(1)">后移 →</button>
     <select v-model="compare" aria-label="对比图片">
      <option value="">单图预览</option><option value="original">对比排字前</option>
      <option v-for="(s,i) in draft.shots" :key="s.id" :value="s.id">对比第 {{i+1}} 张</option>
     </select>
    </div>
    <div class="compare">
     <div v-if="compare" class="art"><DisplayPreview :key="compare" decoding="async" :src="previewUrl(imageUrl(compare==='original'?active.id:compare))" alt="对照原图"/></div>
     <div class="art" :key="active.id">
      <DisplayPreview :src="previewUrl(imageUrl(active.id))" :alt="'正在编辑第 '+(index+1)+' 张'" @load="loaded" @error="unavailable=true"/>
      <canvas ref="canvas" :class="{movable:tool==='mark'||label}" @pointerdown="place" @pointermove="place"></canvas>
      <i v-if="active.marker" :style="{left:active.marker.x+'%',top:active.marker.y+'%'}"></i>
      <span v-if="unavailable">预览暂不可用，请重新打开或核对文件期限</span>
     </div>
    </div>
    <p>{{tool==='mark'?'点击图片标记问题位置。标记不会印在成图上。':label?'按住图片移动所选文字，拖动滑块也可定位。':'首张采用图为封面。选中图片后可移动顺序。'}}</p>
   </div>
   <aside>
    <div class="r"><b>文字图层</b><button :disabled="active.layers.length>=8" @click="addLayer">＋ 添加文字</button></div>
    <div class="layers" v-if="active.layers.length">
     <button v-for="(l,i) in active.layers" :key="i" :aria-pressed="layerIndex===i&&tool==='move'" @click="layerIndex=i;tool='move'">{{i+1}} · {{l.text.slice(0,6)}}</button>
    </div>
    <template v-if="label">
     <textarea aria-label="图层文字" v-model="label.text" rows="2" maxlength="120"></textarea>
     <div class="r"><select aria-label="字体" v-model="label.font"><option v-for="f in fonts" :key="f">{{f}}</option></select><input v-model="label.color" type="color" aria-label="文字颜色"/>
     <label><input type="checkbox" v-model="label.bold"/> 加粗</label></div>
     <div class="r"><label><input type="checkbox" v-model="label.outline"/> 描边</label><label><input type="checkbox" v-model="label.shadow"/> 阴影</label></div>
     <label>字号 {{label.size}}% <input v-model.number="label.size" type="range" min="2" max="18" step=".5"/></label>
     <label>横向 {{label.x}}% <input v-model.number="label.x" type="range" min="0" max="100"/></label>
     <label>纵向 {{label.y}}% <input v-model.number="label.y" type="range" min="0" max="100"/></label>
     <div class="r"><button @click="raise">置顶图层</button><button @click="remove">移除文字</button></div>
    </template>
    <p v-else>可添加价格、卖点和标题，每张最多 8 层。支持换行，超出画面时自动适配。</p>
    <hr/>
    <label>质量反馈 <select v-model="active.issue"><option value="">未标记</option><option v-for="issue in qualityIssues" :key="issue">{{issue}}</option></select></label>
    <div class="r"><button :aria-pressed="tool==='mark'" @click="tool=tool==='mark'?'move':'mark'">标注位置</button><button v-if="active.marker" @click="active.marker=null;tool='move'">清除标记</button></div>
   </aside>
  </div>
  <p>已采用 {{selected.length}} / {{draft.shots.length}} 张。素材包使用已选静态图片，带文字的图片以原尺寸导出 PNG。编辑副本可能不含原文件的位置等信息，原文件、扫码和 Live 下载保持原样。</p>
 </template>
 <div v-if="work.data.title||work.data.body||topics.length||!hasImages" class="copy">
  <b>{{work.data.title||work.name}}</b>
  <p>{{work.data.body}}</p><span v-for="tag in topics" :key="tag">#{{tag}}　</span>
 </div>
 <div class="actions">
  <button :disabled="!changed&&!draft.stale" @click="save(false)">保存草稿</button>
  <button class="primary" :disabled="ready" @click="save(true)">确认定稿</button>
  <button v-if="work.kind!=='live'" :disabled="!ready" @click="download">下载定稿 ZIP</button>
  <button v-if="alreadyFinal()" @click="save(false)">撤回定稿</button>
 </div>
 <p>{{work.kind==='live'?'Live 文件请继续通过作品卡的手机扫码或下载入口领取。':'定稿包包含标题、正文、话题和选中的静态图。文件有效期保持不变。'}} 此操作不调用模型。</p>
 </template>
 <div v-if="page==='calendar'&&publication" class="publication">
  <p>按北京时间记录安排。发布后手动回填链接和数据，空白表示还没有统计。这里不会自动发布。</p>
  <div class="pair">
  <label>计划日期<input v-model="publication.planDay" type="date"/></label>
  <label>实际发布日期<input v-model="publication.publishedDay" type="date" :max="chinaDay()"/></label>
  </div>
  <label>发布链接<input v-model.trim="publication.link" type="url" placeholder="https://" maxlength="1500"/></label>
  <div class="pair">
   <label v-for="(name,key) in metrics" :key="key">{{name}}<input :value="publication.metrics[key]" type="number" min="0" max="1000000000" step="1" placeholder="未记录" @input="metric(key,$event)"/></label>
  </div>
  <p v-if="changed">选片或文字也有修改，本次会一并保存为草稿。</p>
  <div class="actions"><button :disabled="!agendaChanged" class="primary" @click="save(alreadyFinal())">保存发布记录</button></div>
 </div>
 </fieldset></template>
 <p role="alert" v-if="error" class="alert">{{error}}</p><p v-if="progress||message" role="status" class="ok">{{progress||message}}</p>
</div>
</template>
<style scoped>
.finishing{font-size:13px;color:var(--lg-text)}
.subhead,.r,.tools,.actions,nav,.layers{display:flex;flex-wrap:wrap;align-items:center;gap:8px}
.subhead,.r{justify-content:space-between}.subhead strong{overflow-wrap:anywhere}
.subhead span,.ok{color:var(--lg-accent)}
nav{margin:13px 0;border-bottom:1px solid var(--lg-line);padding-bottom:12px}
button,input,textarea,select{font:inherit;color:var(--lg-text);padding:7px 10px;border:1px solid var(--lg-line);background:var(--lg-field);border-radius:8px;box-sizing:border-box;max-width:100%}
button:not(:disabled),select{cursor:pointer}
button:hover:not(:disabled),button[aria-pressed=true]{border-color:var(--lg-accent);color:var(--lg-accent);background:var(--lg-tint)}
button:disabled{opacity:.48}.muted{opacity:.54}
button.primary{background:var(--lg-action);color:var(--lg-inverse)}
fieldset{border:0;margin:0;padding:0;min-width:0}
.strip{display:flex;gap:9px;max-width:100%;overflow-x:auto;padding-bottom:9px}
.strip button{flex:none;position:relative;width:65px;height:80px;padding:2px;border-width:2px;border-radius:10px}
.strip button img{width:100%;height:100%;object-fit:cover;border-radius:7px}
.strip button span{position:absolute;bottom:4px;left:4px;font-size:11px;background:#16181bd9;padding:2px 5px;border-radius:4px;color:white}
.stage{display:grid;grid-template-columns:minmax(0,1fr) 260px;gap:17px;align-items:start}
.tools{margin:4px 0 10px}.tools select{margin-left:auto}
.compare{display:grid;grid-auto-flow:column;grid-auto-columns:minmax(0,1fr);align-items:center;gap:9px;min-height:265px;background:var(--lg-field);border-radius:10px;padding:10px}
.art{position:relative;width:fit-content;max-width:100%;margin:auto}.art>img{display:block;max-width:100%;max-height:50vh;height:auto;width:auto}
.art canvas{position:absolute;inset:0;width:100%;height:100%}.art canvas.movable{cursor:crosshair;touch-action:none}
.art i{pointer-events:none;position:absolute;width:24px;height:24px;border-radius:50%;border:3px solid #ff8366;outline:1px solid white;transform:translate(-50%,-50%)}
aside,.copy{min-width:0;background:var(--lg-raised);border:1px solid var(--lg-line);border-radius:12px;padding:12px}
aside{display:grid;gap:9px}aside hr{border:0;border-top:1px solid var(--lg-line);width:100%;margin:3px 0}label{display:flex;align-items:center;gap:4px}
textarea{width:100%;resize:vertical}input[type="color"]{padding:2px;height:28px;width:32px}
input[type="range"]{flex:1;min-width:0;padding:0;accent-color:var(--lg-accent)}
input[type=checkbox]{width:16px;height:16px;accent-color:var(--lg-accent)}
.copy{white-space:pre-wrap;word-break:break-word;max-height:180px;overflow:auto}
p{font-size:12px;line-height:1.7;color:var(--lg-secondary);margin:8px 0}
.layers button{font-size:12px;max-width:100%;overflow-wrap:anywhere}
.alert{color:var(--lg-danger)}.actions{margin:15px 0 6px}
.publication{max-width:630px;margin:auto;padding:10px 0}
.publication label{display:grid;gap:7px;margin:10px 0}
.publication input{width:100%;min-width:0}
.pair{display:grid;gap:10px;grid-template-columns:repeat(2,minmax(0,1fr))}
@media(max-width:760px){.stage{grid-template-columns:minmax(0,1fr)}.compare{min-height:170px;padding:3px}.tools select{margin-left:0}.pair{gap:6px}.art img{max-height:43vh}.layers button{padding:6px}}
</style>

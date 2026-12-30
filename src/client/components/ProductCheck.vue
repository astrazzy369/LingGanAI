<script setup lang="ts">
import RollingProgress from './RollingProgress.vue'
import DeliveryBadge from './DeliveryBadge.vue'
import GenerationWash from './GenerationWash.vue'
import type {WashChoice} from '../../shared/photo-wash'
const wash=ref<WashChoice>()
import {confirmAction} from '../services/decision'
import PointPrice from './PointPrice.vue'
import {queuedEdit} from '../services/studio-jobs'
import type {previewSession} from "../services/preview-session"
import {ref,watch,onMounted,onBeforeUnmount,computed} from 'vue'
import {api} from '../services/auth'
import {useAuthStore} from '../stores/auth'
import {imageUrl} from '../services/business'
import {modelConflict} from '../services/image-model-support'
import {providerStatus,mappingLabel,type Mapping} from '../services/providers'
import {editEndpoint,type NoteEdit} from '../services/full-note-edits'
import type {Origin,Inspection} from '../../shared/product-vision'
import ProductVisionCall from './ProductVisionCall.vue'
const props=defineProps<{session:ReturnType<typeof previewSession>;assetId:string;info?:{index:number;inspect:boolean;asset?:import('../services/business').Asset|null;createdAt?:number};count?:number;position?:number;locked?:boolean}>()
const dimensions=ref('')
const comparing=computed(()=>props.info?.inspect!==false)
const decoded=ref(false)
const retry=ref(0)
function thumbnail(canvas:unknown){
 if(!(canvas instanceof HTMLCanvasElement))return
 const card=document.querySelector('[data-preview-asset="'+CSS.escape(props.assetId)+'"]')
 const img=card?.querySelector('img')
 if(!img?.naturalWidth||!img.naturalHeight)return
 const scale=Math.min(1,640/Math.max(img.naturalWidth,img.naturalHeight))
 canvas.width=Math.round(img.naturalWidth*scale)
 canvas.height=Math.round(img.naturalHeight*scale)
 canvas.getContext('2d')?.drawImage(img,0,0,canvas.width,canvas.height)
 canvas.hidden=false
}
function details(e:Event){
 const img=e.currentTarget as HTMLImageElement
 if(img.getAttribute('src')!==generatedSrc.value)return
 decoded.value=true
 dimensions.value=img.naturalWidth+' × '+img.naturalHeight+' px'
}
async function move(delta:number){
 if(busy.value||!props.count||props.count<2)return
 if(candidate.value&&!applied.value&&!await confirmAction('切换图片？','当前候选尚未采用，可在作品画布的编辑历史查看。','继续切换'))return
 if(valid()&&!busy.value)emit('move',delta)
}
function navigate(e:KeyboardEvent){
 if((e.target as HTMLElement).closest('input,textarea,select,[contenteditable]')||e.altKey||e.ctrlKey||e.metaKey)return
 if(e.key==='ArrowLeft'||e.key==='ArrowRight'){e.preventDefault();void move(e.key==='ArrowLeft'?-1:1)}
}
const emit=defineEmits<{close:[];checked:[string];move:[number]}>()
const auth=useAuthStore(),epoch=auth.identityEpoch,controller=new AbortController()
const dialog=ref<HTMLDialogElement>(),origin=ref<Origin>(),report=ref<Inspection>(),busy=ref(false),error=ref(''),models=ref<Mapping[]>([]),index=ref(0)
const edit=ref<NoteEdit>(),applied=ref(false),ready=ref(false)
function pictureSource(id:()=>string|undefined){
 const src=ref<string>()
 watch([id,retry],([value],_,cleanup)=>{
  src.value=undefined
  if(!value||!valid())return
  const handle=props.session.acquire(imageUrl(value))
  let live=true
  cleanup(()=>{live=false;handle.release()})
  if(handle.url)src.value=handle.url
  else handle.pending.then(url=>{if(live&&valid())src.value=url},()=>{
   if(live&&valid())error.value='图片加载失败，请切换后重试'
  })
 },{immediate:true})
 return src
}
const candidate=computed(()=>edit.value?.status==='succeeded'?String(edit.value.run?.result?.assetId??''):'')
const verdict={match:'可见特征一致',different:'发现商品差异',uncertain:'建议人工核对'}
const valid=()=>auth.identityEpoch===epoch&&!controller.signal.aborted
const generatedSrc=pictureSource(()=>props.assetId)
const referenceSrc=pictureSource(()=>origin.value?.referenceId)
const message=(e:unknown)=>e instanceof Error?e.message:'请求未确认，请查看作品编辑历史'
onMounted(()=>dialog.value?.showModal())
const origins=new Map<string,Origin>()
watch([()=>props.assetId,comparing,retry],async([id,compare],_,cleanup)=>{
 dimensions.value=''
 decoded.value=false
 error.value=''
 origin.value=undefined
 report.value=undefined
 edit.value=undefined
 wash.value=undefined
 applied.value=ready.value=false
 models.value=[]
 index.value=0
 if(dialog.value)dialog.value.scrollTop=0
 if(!compare)return
 const request=new AbortController()
 cleanup(()=>request.abort())
 const fresh=()=>valid()&&!request.signal.aborted&&props.assetId===id
 try{
  const value=origins.get(id)??await api<Origin>('/image-analyses/product?assetId='+encodeURIComponent(id),{signal:request.signal})
  if(!fresh())return
  origins.set(id,value)
  origin.value=value
  if(value.work){
   const state=await providerStatus(request.signal,undefined,'repair:product')
   if(fresh())models.value=(state.choices??state.mappings).filter(m=>m.usable&&m.purpose==='image_edit')
  }
 }catch(e){if(fresh())error.value=message(e)}
},{immediate:true})
onBeforeUnmount(()=>{controller.abort();dialog.value?.close()})
function inspect(r:Inspection){
 report.value=r
 emit('checked',verdict[r.verdict])
}
const upgradeConflict=(m:Mapping)=>modelConflict(m,{images:2})
async function repair(){
 const work=origin.value?.work,m=models.value[index.value]
 if(!work||!m||upgradeConflict(m)||busy.value||!valid()||edit.value)return
 if(!await confirmAction('重新生成这张图片？','将使用 '+mappingLabel(m,models.value)+' 对作品第 '+(work.slot+1)+' 张进行一次付费重做，输入为成品和商品原图。仅生成候选，原作品暂不改变。'+(wash.value?'候选将按 '+wash.value.model+' 洗图。':'')+'新请求由供应商计费。','确认重做','warning'))return
 busy.value=true;error.value=''
 try{
  const endpoint=editEndpoint(work.kind)
  const body={target:'image',repairAssetId:props.assetId,slot:work.slot,workId:work.id,expectedRevision:work.revision,
   credentialVersion:m.credentialVersion,modelId:m.modelId,mappingVersion:m.version,
   instructions:'仅修复与商品依据不符的轮廓、部件数量、结构和材质纹理，保持原有构图，不增添原商品没有的装饰。'}
  const hash=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify(body)))
  const idempotencyKey='product_'+Array.from(new Uint8Array(hash),n=>n.toString(16).padStart(2,'0')).join('')
  if(!valid())return
  const request=await api<NoteEdit>(endpoint,{method:'POST',csrf:auth.csrfToken,body:{...body,idempotencyKey}})
  if(!valid())return
  edit.value=request
  if(request.status==='pending')edit.value=await queuedEdit<NoteEdit>(endpoint+'/'+request.id,valid,wash.value)
  if(edit.value.status!=='succeeded')error.value=edit.value.run?.errorMessage||'未取得成功候选。请在作品画布查看编辑历史，系统不会自动重试。'
 }catch(e){error.value=message(e)+' 请在画布核对修改记录。'}
 finally{busy.value=false}
}
async function apply(){
 const work=origin.value?.work
 if(!work||!edit.value||!candidate.value||busy.value||!valid()||!ready.value||!await confirmAction('采用这张候选图？','只替换作品第 '+(work.slot+1)+' 张静态图。原生成批次保持不变，该图原有的 Live 关联不会自动转移。','确认采用'))return
 busy.value=true;error.value=''
 try{
  await api(editEndpoint(work.kind)+'/'+edit.value.id+'/apply',{method:'POST',csrf:auth.csrfToken,body:{}})
  origins.clear();applied.value=true;emit('checked','作品已更新')
 }catch(e){error.value=message(e)}
 finally{busy.value=false}
}
</script>
<template>
<Teleport to="body">
 <dialog ref="dialog" class="inspection" :class="{comparing}" :aria-label="comparing?'商品一致性检查':'图片预览'"  @keydown="navigate" @cancel.prevent="!busy&&emit('close')">
  <header><strong>{{comparing?'商品检查与重做':'图片预览'}}</strong>
   <div v-if="count&&count>1" class="arrows">
    <button type="button" aria-label="上一张图片" title="上一张（←）" :disabled="busy" @click="move(-1)"><svg viewBox="0 0 24 24"><path d="m15 5-7 7 7 7"/></svg></button>
    <span>{{(position??0)+1}} / {{count}}</span>
    <button type="button" aria-label="下一张图片" title="下一张（→）" :disabled="busy" @click="move(1)"><svg viewBox="0 0 24 24"><path d="m9 5 7 7-7 7"/></svg></button>
   </div>
   <button class="dismiss" :disabled="busy" aria-label="关闭" @click="emit('close')">×</button></header>
  <div v-if="info" class="facts">
   <b>图片 {{info.index+1}}</b><span v-if="dimensions">{{dimensions}}</span>
   <span v-if="info.asset">{{info.asset.contentType?.split('/')[1]?.toUpperCase()}} · {{(info.asset.size/1048576).toFixed(2)}} MB</span>
   <span v-if="info.createdAt">{{new Date(info.createdAt).toLocaleString('zh-CN')}}</span>
   <a :href="'/api/v1/assets/'+encodeURIComponent(assetId)+'/download'">下载图片 ↓</a>
  </div>
  <template v-if="comparing" :key="assetId">
   <p class="source">{{origin?(origin.subject.item||origin.subject.category)+' · 按本次实际使用的商品图对照，结果仅供人工核对。':error?'商品资料暂不可用':'正在读取商品资料…'}}</p>
   <div class="compare">
    <figure><div class="stage">
     <img v-if="referenceSrc" :src="referenceSrc" alt="指定商品原图">
     <span v-else>{{error?'原图暂不可用':'正在加载原图…'}}</span>
    </div><figcaption>商品依据</figcaption></figure>
    <figure><div class="stage"><DeliveryBadge :image="assetId"/>
     <canvas v-if="!decoded" :ref="thumbnail" hidden aria-hidden="true"/>
     <img v-if="generatedSrc" :src="generatedSrc" alt="生成图" @load="details">
    </div><figcaption>本轮生成</figcaption></figure>
    <figure v-if="candidate"><DeliveryBadge :image="candidate"/><img :src="imageUrl(candidate)" alt="重做候选" @load="ready=true" @error="ready=false"><figcaption>{{applied?'作品已采用':'单张候选'}}</figcaption></figure>
   </div>
   <section class="inspection-actions" :aria-busy="!origin&&!error">
   <template v-if="origin">
   <ProductVisionCall v-if="!edit&&!locked" :asset-id="assetId" operation="check" @busy="busy=$event" @result="inspect"/>
   <div v-if="report" class="verdict" role="status"><strong>{{verdict[report.verdict]}} · 模型置信度 {{Math.round(report.confidence*100)}}%</strong>
    <ul><li v-for="(finding,i) in report.findings" :key="i">{{finding}}</li></ul>
   </div>
   <template v-if="origin.work">
    <footer v-if="!edit">
     <button v-if="models.length&&!auth.canOpen('/app/tools/photo-wash')" type="button" class="secondary-button" @click="auth.denied()">自动洗图</button>
   <GenerationWash v-if="models.length&&auth.canOpen('/app/tools/photo-wash')" v-model="wash" :disabled="busy" />
   <select v-if="models.length" v-model="index" aria-label="单张重做模型" :disabled="busy"><option v-for="(m,i) in models" :value="i" :key="i" :disabled="!!upgradeConflict(m)">{{mappingLabel(m,models)}}{{upgradeConflict(m)?' · '+upgradeConflict(m):''}}</option></select>
     <small v-else>重做需要绑定图片编辑模型</small>
     <button :disabled="busy||locked||!models.length||!!upgradeConflict(models[index])" @click="repair">仅重做这张<PointPrice :price="models[index]"/></button>
    </footer>
    <footer v-else>
     <strong v-if="applied">已替换作品中的单张图片</strong>
     <button v-else-if="candidate" class="use" :disabled="busy||!ready" @click="apply">采用候选并更新作品</button>
     <template v-else-if="busy"><span>正在生成候选，请勿重复提交…</span><RollingProgress compact label="单张重做进度"/></template>
    </footer>
    <p>原批次保留初始结果。修改、下载最新版本请进入
     <RouterLink v-if="!busy" :to="{path:origin.work.kind==='image'?'/app/images':'/app/full-note',query:{work:origin.work.id}}" @click="emit('close')">作品画布 →</RouterLink>
    </p>
   </template>
   <p v-else>请先将这张图保存到作品。若已替换或移除，请到「我的作品」查看最新版本。</p>
  </template>
   <div v-else class="actions-loading" role="status">正在读取商品检查和重做设置…</div>
   </section>
  </template>
  <div v-else class="solo-wrap stage" :key="'view-'+assetId">
   <canvas v-if="!decoded" :ref="thumbnail" hidden aria-hidden="true"/>
   <img v-if="generatedSrc" class="solo" :src="generatedSrc" alt="本轮生成图片" @load="details">
   <span v-if="!decoded&&!error" class="pending" role="status">高清图加载中…</span>
  </div>
  <p v-if="error" role="alert">{{error}} <button v-if="!edit&&!busy&&(!origin||!generatedSrc||!referenceSrc)" @click="retry++">重新加载</button></p>
 </dialog>
</Teleport>
</template>
<style scoped>
.inspection{box-sizing:border-box;width:min(850px,95vw);margin:auto;max-height:92dvh;border:0;border-radius:14px;color:var(--lg-text);background:var(--lg-surface);padding:20px;font-size:14px;overflow:auto}
.inspection::backdrop{background:#17172b77}header,footer{display:flex;align-items:center;gap:8px;flex-wrap:wrap;justify-content:space-between}header{font-size:16px}
p,small{color:var(--lg-secondary);line-height:1.6}p[role=alert]{color:var(--lg-accent)}
.compare{display:flex;gap:10px;margin:12px 0 20px}.solo-wrap,figure{position:relative}figure{margin:0;flex:1;min-width:0;text-align:center}img{width:100%;height:clamp(135px,34vh,370px);background:var(--lg-raised);border-radius:8px;object-fit:contain}figcaption{padding-top:6px;color:var(--lg-secondary)}
.verdict{background:var(--lg-raised);padding:12px 16px;margin-top:14px;line-height:1.65;border-radius:9px}.verdict strong{color:var(--lg-accent)}ul{padding-left:18px;margin:6px 0 0}
footer{margin-top:18px;padding-top:14px;border-top:1px solid var(--lg-line)}select,button{font-size:13px;border:1px solid var(--lg-line);border-radius:7px;background:var(--lg-field);padding:8px;cursor:pointer;max-width:100%}select{flex:1;min-width:0}button:disabled{opacity:.5}.use{background:var(--lg-accent-fill);color:#fff}a{color:var(--lg-accent)}
.inspection header{display:grid;grid-template-columns:1fr auto 1fr;gap:4px}
.arrows,.facts{display:flex;align-items:center;gap:10px;font-size:12px;font-variant-numeric:tabular-nums}
.arrows button,.dismiss{width:34px;height:34px;padding:6px;display:grid;place-items:center;border-radius:50%}
.arrows button:hover,.dismiss:hover{background:var(--lg-raised);color:var(--lg-accent)}
.dismiss{grid-column:3;justify-self:end;font-size:21px;line-height:1}
.arrows svg{fill:none;stroke:currentColor;stroke-width:2;width:18px}
.facts{flex-wrap:wrap;margin:16px 0 12px;color:var(--lg-secondary)}
.facts b{color:var(--lg-text)}.facts a{margin-left:auto}
.solo{height:min(64vh,760px)}
.inspection{width:min(1060px,96vw)}
.compare img{height:clamp(175px,47vh,570px)}
@media(max-width:510px){.inspection{padding:12px}.inspection header{grid-template-columns:1fr auto auto;font-size:14px}.arrows{gap:4px}.compare img{height:28vh}}

.inspection{height:min(90dvh,930px);overflow-y:auto;scrollbar-gutter:stable}
.inspection[open]{display:flex;flex-direction:column}
.inspection>header,.facts,.compare,.source{flex-shrink:0}
.facts,.source{white-space:nowrap;overflow:hidden;text-overflow:ellipsis;flex-wrap:nowrap}
.facts a{flex:none}
.stage{position:relative;display:grid;place-items:center;min-height:0;background:var(--lg-raised);border-radius:8px;overflow:hidden}
.solo-wrap{flex:1;min-height:120px}
.stage img,.stage canvas{position:absolute;inset:0;width:100%;height:100%;object-fit:contain;background:transparent}
.stage canvas:not([hidden]){display:block}
.compare .stage{height:clamp(175px,47vh,570px)}
.inspection-actions{min-height:176px;flex-shrink:0}.actions-loading{height:150px;border-top:1px solid var(--lg-line);margin-top:16px;color:var(--lg-secondary);display:flex;align-items:center}
.pending{position:absolute;bottom:12px;padding:5px 10px;background:#111b;color:white;border-radius:14px;font-size:12px}
@media(max-width:600px){.compare .stage{height:28vh}.facts span:nth-last-child(-n+3){display:none}.inspection header strong{font-size:13px}}
</style>

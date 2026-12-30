<script setup lang="ts">
import DisplayPreview from './DisplayPreview.vue'
import {confirmAction} from '../services/decision'
import {previewUrl} from '../services/preview'
import {computed,ref,onMounted,onBeforeUnmount,watch} from 'vue'
import {imageUrl,uploadImage} from '../services/business'
import {useAuthStore} from '../stores/auth'
import {strengths,availableHands,type ProductChoice} from '../../shared/product-creation'
import {detailSource,shotEdit,motionLabel,shotsError,type ShotSettings,type Rect,type Edit,type Shot} from '../../shared/shot-settings'
import ProductMask from './ProductMask.vue'
import ShotControls from './ShotControls.vue'
const props=defineProps<{settings:ShotSettings;choice:ProductChoice;ids:string[];own:string;actions:string[];scene:boolean}>()
const emit=defineEmits<{close:[];apply:[ShotSettings]}>()
const auth=useAuthStore(),epoch=auth.identityEpoch
const upload=ref<HTMLInputElement>()
const modal=ref<HTMLDialogElement>(),photo=ref<HTMLImageElement>(),index=ref(0),busy=ref(false),message=ref(''),boxing=ref(false)
const draft=ref<ShotSettings>(JSON.parse(JSON.stringify(props.settings)))
const protecting=ref(false)
const pending=ref<Record<string,{rect:Rect;file?:File;segmented?:true}>>({})
function protectedDetail(rect:Rect,file:File){
 pending.value[source.value]={rect,file,segmented:true}
 protecting.value=false;message.value=''
}
const id=computed(()=>props.ids[index.value]),source=computed(()=>detailSource(props.choice,id.value,props.own))
const display=computed(()=>boxing.value?source.value:id.value)
const current=computed(()=>shotEdit(props.choice,draft.value,id.value))
const issue=computed(()=>shotsError(draft.value,props.choice,props.ids,props.own,props.scene))
const extra=computed(()=>props.ids.filter(k=>hasDetail(detailSource(props.choice,k,props.own))).length)
const get=(key:string)=>draft.value.shots.find(s=>s.id===key)
const hasDetail=(key:string)=>!!(pending.value[key]||get(key)?.detail)
const sourceName=computed(()=>props.choice.mode==='standard'?'标准商品图':props.choice.mode==='own'?'我的商品图':'本张原图')
function update(key:string,patch:Partial<Shot>){
 const row={...get(key),id:key,...patch}
 draft.value.shots=draft.value.shots.filter(s=>s.id!==key)
 if(row.edit||row.detail)draft.value.shots.push(row)
}
function edit(patch:Partial<Edit>){update(id.value,{edit:{...current.value,...patch}})}
async function applyAll(){
 const count=props.ids.filter(k=>k!==id.value&&get(k)?.edit).length
 if(!await confirmAction('应用到已选图片？','将本张动作、幅度和精细设置应用到已选的 '+props.ids.length+' 张图，覆盖其他 '+count+' 张的独立设置。每张的商品与特写保持不变。','批量应用','warning'))return
 const e=current.value
 for(const key of props.ids)update(key,{edit:e})
}
const full={x:0,y:0,w:1,h:1}
const box=ref<Rect>()
const start=ref<{x:number;y:number}>()
let active=true
function point(e:PointerEvent){
 const r=photo.value!.getBoundingClientRect()
 const clamp=(n:number)=>Math.min(1,Math.max(0,n))
 return {x:clamp((e.clientX-r.left)/r.width),y:clamp((e.clientY-r.top)/r.height)}
}
function down(e:PointerEvent){
 if(!boxing.value||!photo.value?.naturalWidth||!e.isPrimary)return
 photo.value.setPointerCapture(e.pointerId);start.value=point(e);box.value=undefined
}
function move(e:PointerEvent){
 if(!start.value||!e.isPrimary)return
 const {x,y}=point(e)
 box.value={x:Math.min(start.value.x,x),y:Math.min(start.value.y,y),w:Math.abs(x-start.value.x),h:Math.abs(y-start.value.y)}
}
function openBox(){
 box.value=pending.value[source.value]?.rect??get(source.value)?.detail?.rect
 boxing.value=true
}
function stage(rect:Rect,file?:File){
 pending.value[source.value]={rect,file}
 boxing.value=false;message.value=''
}
function clear(){
 delete pending.value[source.value];update(source.value,{detail:undefined});boxing.value=false
}
function chooseFile(e:Event){
 const input=e.target as HTMLInputElement,file=input.files?.[0]
 input.value=''
 if(!file)return
 if(file.size>8*1024*1024){message.value='特写图片不能超过 8 MB';return}
 stage(full,file)
}
async function crop(key:string,r:Rect){
 const img=new Image()
 img.src=imageUrl(key);await img.decode()
 const w=r.w*img.naturalWidth,h=r.h*img.naturalHeight,scale=Math.min(1,1600/Math.max(w,h))
 if(w<8||h<8)throw Error('选择区域太小，请扩大商品框选范围')
 const canvas=document.createElement('canvas')
 canvas.width=Math.round(w*scale);canvas.height=Math.round(h*scale)
 const ctx=canvas.getContext('2d')!
 ctx.fillStyle='white';ctx.fillRect(0,0,canvas.width,canvas.height)
 ctx.drawImage(img,r.x*img.naturalWidth,r.y*img.naturalHeight,w,h,0,0,canvas.width,canvas.height)
 const blob=await new Promise<Blob|null>(resolve=>canvas.toBlob(resolve,'image/jpeg',0.96))
 if(!blob)throw Error('生成特写失败，请重试')
 return new File([blob],'商品局部特写.jpg',{type:blob.type})
}
async function save(){
 if(issue.value||busy.value||boxing.value)return
 if(draft.value.shots.length+Object.keys(pending.value).filter(k=>!get(k)).length>11){message.value='保留的逐张设置过多，请先恢复不再使用的图片设置';return}
 busy.value=true;message.value=''
 try{
  for(const [key,{rect,file,segmented}] of Object.entries(pending.value)){
   const image=file??await crop(key,rect)
   if(!active||epoch!==auth.identityEpoch)return
   const asset=await uploadImage(image,'reference_original',auth.csrfToken)
   update(key,{detail:{assetId:asset.id,rect,...(segmented?{segmented}:{})}})
   delete pending.value[key]
  }
  if(active&&epoch===auth.identityEpoch)emit('apply',draft.value)
 }catch(e){message.value=e instanceof Error?e.message:'无法保存商品特写'}
 finally{busy.value=false}
}
watch(index,()=>{boxing.value=false;message.value='';start.value=undefined})
onMounted(()=>modal.value?.showModal())
onBeforeUnmount(()=>{active=false;modal.value?.close()})
</script>
<template>
<Teleport to="body">
<dialog ref="modal" class="shot-modal" aria-label="逐张设置" @cancel.prevent="!busy&&emit('close')">
 <header><strong>逐张设置　{{index+1}} / {{ids.length}}</strong><button type="button" :disabled="busy" aria-label="关闭逐张设置" @click="emit('close')">×</button></header>
 <fieldset :disabled="busy">
  <nav aria-label="已选原图">
   <button v-for="(key,i) in ids" :key="key" :aria-label="'查看原图 '+(i+1)" :aria-pressed="index===i" @click="index=i" :disabled="boxing">
    <DisplayPreview decoding="async" loading="lazy" :src="previewUrl(imageUrl(key))" alt=""/>{{i+1}}{{get(key)?.edit||hasDetail(detailSource(choice,key,own))?' · 已调':''}}
   </button>
  </nav>
  <section>
   <div class="photo">
    <div class="frame">
     <img ref="photo" :src="imageUrl(display)" :alt="boxing?sourceName:'原图预览'" :draggable="false" :class="{boxing}" @pointerdown="down" @pointermove="move" @pointerup="move($event);start=undefined" @pointercancel="start=undefined">
     <div v-if="boxing&&box" class="rect" :style="{left:box.x*100+'%',top:box.y*100+'%',width:box.w*100+'%',height:box.h*100+'%'}"></div>
    </div>
   </div>
   <div v-if="boxing" class="row">
    <small>在{{sourceName}}上拖动框选</small><button @click="boxing=false">取消框选</button>
    <button class="shot-confirm" :disabled="!box||box.w<.01||box.h<.01" @click="box&&stage(box)">使用框选</button>
   </div>
   <div v-else class="row"><button :disabled="index===0" @click="index--">上一张</button><span>{{motionLabel(choice,current,index)}} · {{current.strength}}</span><button :disabled="index===ids.length-1" @click="index++">下一张</button></div>
  </section>
  <aside>
   <strong>{{get(id)?.edit?'本张独立设置':'跟随整组设置'}}</strong>
   <label>快捷动作<select :value="current.action" @change="edit({action:($event.target as HTMLSelectElement).value,hand:'自动分配'})"><option v-for="a in actions" :key="a">{{a}}</option></select></label>
   <label v-if="current.action==='手部动作'">手部动作<select :value="current.hand" @change="edit({hand:($event.target as HTMLSelectElement).value})"><option v-for="a in availableHands(choice)" :key="a">{{a}}</option></select></label>
   <label>变化幅度<select :value="current.strength" @change="edit({strength:($event.target as HTMLSelectElement).value})"><option v-for="s in strengths" :key="s">{{s}}</option></select></label>
   <ShotControls :value="current.controls" :scene="scene" @change="edit({controls:$event})"/>
   <div class="row"><button @click="update(id,{edit:undefined})">恢复本张默认</button><button @click="applyAll">应用到全部</button></div>
   <template v-if="source">
    <strong>商品特写 · {{sourceName}}</strong>
    <small>{{choice.mode==='each'?'仅用于本张，完整原图会保留。':'此特写将用于全部已选图。'}}AI 保护、框选和上传共用一个特写位。</small>
    <button class="mask-button" :disabled="boxing" @click="protecting=true">AI 定位与商品保护</button>
    <ProductMask v-if="protecting" :asset-id="source" :subject="{category:choice.category,item:choice.item}" @close="protecting=false" @use="protectedDetail"/>
    <div class="row"><button :disabled="boxing" @click="openBox">框选商品</button><button @click="upload?.click()">补充特写</button>
    <input ref="upload" hidden type="file" accept="image/jpeg,image/png,image/webp" aria-label="上传特写" @change="chooseFile"></div>
    <div v-if="hasDetail(source)" class="row">
     <small v-if="pending[source]">{{pending[source].file?.name||'已框选 · 确认后裁切'}}</small>
     <img v-else class="detail" :src="imageUrl(get(source)!.detail!.assetId)" alt="已保存的特写">
     <small v-if="!pending[source]&&get(source)?.detail?.segmented">已启用保护</small>
     <button @click="clear">移除特写</button>
    </div>
   </template>
  </aside>
 </fieldset>
 <footer><small :class="{alert:issue||message}" role="status">{{message||issue||(extra?'共增加 '+extra+' 次特写输入，可能增加模型输入费用。':'原图和勾选顺序保持不变')}}</small>
  <button :disabled="busy" @click="emit('close')">取消</button><button class="shot-confirm" :disabled="busy||!!issue||boxing" @click="save">{{busy?'保存特写中…':'确认设置'}}</button>
 </footer>
</dialog>
</Teleport>
</template>
<style scoped>
.shot-modal{width:min(1080px,94vw);max-height:94dvh;box-sizing:border-box;margin:auto;border:0;border-radius:16px;padding:0;background:var(--lg-surface);color:var(--lg-text);font-size:14px;box-shadow:0 16px 60px #1c1e3124}
.mask-button{color:var(--lg-accent);background:var(--lg-field);border-color:var(--lg-edge);font-weight:600}
.shot-modal::backdrop{background:#16192966}
header,footer,.row,aside label{display:flex;gap:8px;align-items:center;justify-content:space-between}
header,footer{padding:14px 20px;border-bottom:1px solid var(--lg-line);font-size:16px}footer{border-top:1px solid var(--lg-line);flex-wrap:wrap}footer small{margin-right:auto;flex:1 1 130px}
fieldset{margin:0;border:0;display:grid;grid-template-columns:86px minmax(0,1fr) 288px;gap:18px;min-width:0;padding:18px;max-height:calc(94dvh - 152px);overflow:auto}
aside,section,nav{min-width:0;display:flex;flex-direction:column;gap:12px}nav,aside{overflow:auto;scrollbar-width:thin}aside{padding-right:4px}.row{flex-wrap:wrap}nav button{padding:3px}nav img{width:100%;aspect-ratio:1;object-fit:cover;border-radius:5px;display:block;margin-bottom:3px}
.photo{display:grid;place-items:center;min-height:0;flex:1;background:var(--lg-raised);border-radius:10px;padding:8px}
.frame{position:relative;overflow:hidden;max-width:100%}.frame img{display:block;max-width:100%;max-height:min(58dvh,580px);user-select:none}
.boxing{cursor:crosshair;touch-action:none}.rect{position:absolute;border:2px solid var(--lg-line);outline:2px solid var(--lg-accent);box-shadow:0 0 0 999px #0006;pointer-events:none;box-sizing:border-box}
button,select{border:1px solid var(--lg-line);border-radius:7px;color:inherit;background:var(--lg-field);font-size:13px;padding:8px;cursor:pointer}button{flex-shrink:0}select{width:65%}
button:disabled{opacity:.48;cursor:default}button:hover:not(:disabled),button[aria-pressed=true]{color:var(--lg-accent);border-color:var(--lg-accent)}button.shot-confirm,button.shot-confirm:hover{background:var(--lg-ice);color:var(--lg-inverse);border-color:var(--lg-ice);padding-inline:16px;font-weight:600}button.shot-confirm:enabled:hover{background:var(--lg-ice)}
small{color:var(--lg-muted);font-size:12px;line-height:1.6;overflow-wrap:anywhere}.alert{color:var(--lg-accent)}.detail{height:54px;max-width:70%}
@media(max-width:820px){fieldset{display:flex;flex-direction:column}nav{flex-direction:row}nav button{width:64px}nav,aside,section{flex-shrink:0}.frame img{max-height:35dvh}}
</style>

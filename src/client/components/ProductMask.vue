<script setup lang="ts">
import {ref,onMounted,onBeforeUnmount} from 'vue'
import {bounds,threshold,validOutline,type Location} from '../../shared/product-vision'
import type {Subject,Rect} from '../../shared/shot-settings'
import {imageUrl} from '../services/business'
import ProductVisionCall from './ProductVisionCall.vue'
const props=defineProps<{assetId:string;subject:Subject}>()
const emit=defineEmits<{close:[];use:[Rect,File]}>()
const dialog=ref<HTMLDialogElement>(),canvas=ref<HTMLCanvasElement>(),result=ref<Location>(),busy=ref(false),error=ref(''),tool=ref<'add'|'remove'>('add'),size=ref(12)
const ready=ref(false),manual=ref(false)
const photo=new Image(),mask=document.createElement('canvas')
let last:[number,number]|undefined
onMounted(()=>{dialog.value?.showModal();photo.src=imageUrl(props.assetId)})
onBeforeUnmount(()=>dialog.value?.close())
function render(){
 const ctx=canvas.value!.getContext('2d')!
 ctx.clearRect(0,0,mask.width,mask.height)
 ctx.drawImage(photo,0,0,mask.width,mask.height)
 ctx.fillStyle='rgba(15,18,32,.65)';ctx.fillRect(0,0,mask.width,mask.height)
 ctx.drawImage(mask,0,0)
}
function reset(){
 if(!result.value||!canvas.value||!photo.naturalWidth)return
 const scale=Math.min(1,1400/Math.max(photo.naturalWidth,photo.naturalHeight))
 canvas.value.width=mask.width=Math.round(photo.naturalWidth*scale)
 canvas.value.height=mask.height=Math.round(photo.naturalHeight*scale)
 const ctx=mask.getContext('2d')!
 if(validOutline(result.value.outline)){
  ctx.save();ctx.beginPath()
  for(const [x,y] of result.value.outline)ctx.lineTo(x*mask.width/1000,y*mask.height/1000)
  ctx.closePath();ctx.clip();ctx.drawImage(photo,0,0,mask.width,mask.height);ctx.restore()
 }
 render()
}
async function found(location:Location,byHand=false){
 manual.value=byHand;ready.value=false;tool.value='add'
 error.value='';result.value=location
 try{await photo.decode();reset();ready.value=true}catch{error.value='原图读取失败，请检查有效期'}
}
function stroke(e:PointerEvent,start=false){
 if(!ready.value||!e.isPrimary||!canvas.value||(!start&&!last)||!mask.width)return
 const box=canvas.value.getBoundingClientRect(),scale=mask.width/box.width
 const x=(e.clientX-box.left)*scale,y=(e.clientY-box.top)*scale
 if(start){canvas.value.setPointerCapture(e.pointerId);last=[x,y]}
 const ctx=mask.getContext('2d')!,r=size.value*scale/2
 const [a,b]=last!,n=Math.ceil(Math.hypot(a-x,b-y)/Math.max(1,r/2))||1
 ctx.save();ctx.beginPath()
 for(let i=1;i<=n;i++){
  const cx=a+(x-a)*i/n,cy=b+(y-b)*i/n
  ctx.moveTo(cx+r,cy);ctx.arc(cx,cy,r,0,2*Math.PI)
 }
 ctx.clip()
 if(tool.value==='remove')ctx.clearRect(0,0,mask.width,mask.height)
 else ctx.drawImage(photo,0,0,mask.width,mask.height)
 ctx.restore();last=[x,y];render()
}
async function use(){
 if(!canvas.value||!result.value||busy.value)return
 const w=mask.width,h=mask.height,data=mask.getContext('2d')!.getImageData(0,0,w,h).data
 let left=w,top=h,right=0,bottom=0,pixels=0
 for(let y=0;y<h;y++)for(let x=0;x<w;x++)if(data[(y*w+x)*4+3]>16){
  left=Math.min(left,x);top=Math.min(top,y);right=Math.max(right,x+1);bottom=Math.max(bottom,y+1);pixels++
 }
 if(pixels<64){error.value='保护区域过小，请先用画笔补全';return}
 const rect=bounds([[left*1000/w,top*1000/h],[right*1000/w,bottom*1000/h]])
 const cut=document.createElement('canvas')
 cut.width=Math.round(w*rect.w);cut.height=Math.round(h*rect.h)
 cut.getContext('2d')!.drawImage(mask,-Math.floor(rect.x*w),-Math.floor(rect.y*h))
 busy.value=true
 const blob=await new Promise<Blob|null>(resolve=>cut.toBlob(resolve,'image/png'))
 busy.value=false
 if(!blob||blob.size>8*1024*1024){error.value='保护图导出失败或大于 8 MB，请缩小区域';return}
 emit('use',rect,new File([blob],'商品保护区域.png',{type:'image/png'}))
}
</script>
<template>
 <dialog ref="dialog" aria-label="商品定位与保护" @cancel.prevent="!busy&&emit('close')">
  <header><strong>商品定位与保护</strong><button :disabled="busy" @click="emit('close')">关闭</button></header>
  <p>{{subject.item||subject.category}} · 分割后请检查细节，尤其是细链和遮挡处。保护区域将作为额外参考，不能保证像素完全一致。</p>
  <ProductVisionCall :asset-id="assetId" :subject="subject" operation="locate" @busy="busy=$event" @result="found"/>
  <button v-if="!result" :disabled="busy" type="button" style="margin-top:10px" @click="found({confidence:0,outline:[],note:''},true)">手动涂选（不调用识图模型）</button>
  <p v-else-if="manual" role="status">请用画笔涂出需要保留的商品。</p>
  <p v-else role="status"><b v-if="result.confidence<threshold||!result.outline.length">定位不确定，请手动校正。 </b>{{result.note}} · 模型置信度 {{Math.round(result.confidence*100)}}%</p>
  <div class="board">
   <img v-if="!result" :src="imageUrl(assetId)" alt="待定位商品">
   <canvas v-show="result" ref="canvas" aria-label="明亮部分为商品保护区域" @pointerdown="stroke($event,true)" @pointermove="stroke($event)" @lostpointercapture="last=undefined"/>
  </div>
  <template v-if="result">
   <p>明亮部分为保护区域。拖动画笔修正轮廓，暗部不会进入保护图。</p>
   <footer>
    <button :aria-pressed="tool==='add'" @click="tool='add'">补回</button><button :aria-pressed="tool==='remove'" @click="tool='remove'">擦除</button>
    <label>笔刷 <input type="range" min="2" max="60" aria-label="笔刷大小" v-model.number="size"> {{size}}</label>
    <button @click="reset">重置</button>
    <button class="apply" :disabled="busy||!ready" @click="use">采用保护区域</button>
   </footer>
  </template>
  <p v-if="error" role="alert">{{error}}</p>
 </dialog>
</template>
<style scoped>
dialog{width:min(740px,94vw);max-height:93dvh;box-sizing:border-box;overflow:auto;border:0;border-radius:14px;color:var(--lg-text);padding:18px;margin:auto}
dialog::backdrop{background:#12152288}header,footer{display:flex;align-items:center;gap:8px;flex-wrap:wrap}header{justify-content:space-between}
p{font-size:13px;color:var(--lg-secondary);line-height:1.6}b,[role=alert]{color:var(--lg-accent)}
button{padding:7px 12px;border:1px solid var(--lg-line);border-radius:6px;background:var(--lg-field);cursor:pointer}
button[aria-pressed=true],button.apply{background:var(--lg-action);color:var(--lg-inverse);border-color:var(--lg-action)}button.apply{margin-left:auto}button:disabled{opacity:.5}
.board{margin-top:12px;display:grid;place-items:center;min-width:0;background:var(--lg-raised);border-radius:8px;overflow:hidden}
canvas,img{display:block;max-width:100%;max-height:50dvh}canvas{touch-action:none;cursor:crosshair}label{font-size:12px;display:flex;align-items:center}
</style>

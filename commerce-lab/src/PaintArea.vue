<script setup>
import {ref,onMounted} from 'vue'
const props=defineProps(['file','strokes'])
const emit=defineEmits(['finish'])
const brush=ref(8),marks=ref(JSON.parse(JSON.stringify(props.strokes))),paper=ref()
const img=new Image()
let active=null
function redraw(){
 const c=paper.value,g=c.getContext('2d')
 g.drawImage(img,0,0,c.width,c.height)
 g.strokeStyle='#f33064a8';g.lineCap='round';g.lineJoin='round'
 for(const {points,r} of marks.value){
  g.lineWidth=r*c.width;g.beginPath()
  g.moveTo(points[0][0]*c.width,points[0][1]*c.height)
  for(const [x,y] of points)g.lineTo(x*c.width+.01,y*c.height+.01)
  g.stroke()
 }
}
function begin(e){
 if(active||marks.value.length>=200||!img.naturalWidth)return
 paper.value.setPointerCapture(e.pointerId)
 active={points:[],r:brush.value/100}
 marks.value.push(active);move(e)
}
function move(e){
 if(!active)return
 const box=paper.value.getBoundingClientRect()
 const unit=x=>Math.round(1000*Math.max(0,Math.min(1,x)))/1000
 if(active.points.length<500)active.points.push([unit((e.clientX-box.left)/box.width),unit((e.clientY-box.top)/box.height)])
 redraw()
}
onMounted(()=>{
 img.onload=()=>{
  const c=paper.value
  if(!c)return
  c.width=800;c.height=Math.round(c.width*img.height/img.width);redraw()
 }
 img.src='/api/v1/commerce/file/'+props.file
})
</script>
<template>
<p>在画面上涂抹要修改的位置。红色区域外保留底图，换图后请重新检查范围。</p>
<canvas ref="paper" @pointerdown="begin" @pointermove="move" @lostpointercapture="active=null"/>
<div class="row"><span>画笔</span><input aria-label="画笔" type="range" min="1" max="28" v-model.number="brush"><button @click="marks.pop();redraw()">撤销</button><button @click="marks=[];redraw()">清空</button><button class="primary" :disabled="!marks.length||JSON.stringify(marks).length>200000" @click="emit('finish',marks)">应用选区</button></div>
<small v-if="JSON.stringify(marks).length>200000">笔触太多，请撤销部分笔触</small>
</template>
<style scoped>
canvas{display:block;touch-action:none;max-width:100%;max-height:52vh;margin:14px auto;border-radius:12px;cursor:crosshair}
.row{flex-wrap:wrap}
input{max-width:130px}
</style>
<script setup lang="ts">
import {computed} from 'vue'
const props=defineProps<{before:string;after:string;restore?:boolean}>()
const emit=defineEmits<{restore:[text:string]}>()
type Change={from:string;to:string}
const changes=computed(()=>{
 const a=props.before.split('\n'),b=props.after.split('\n')
 const lines:Change[]=[]
 if(a.length*b.length>500000)return [{from:props.before,to:props.after}]
 const d=Array.from({length:a.length+1},()=>new Uint32Array(b.length+1))
 for(let i=a.length-1;i>=0;i--)for(let j=b.length-1;j>=0;j--)
  d[i][j]=a[i]===b[j]?1+d[i+1][j+1]:Math.max(d[i+1][j],d[i][j+1])
 let i=0,j=0
 while(i<a.length||j<b.length){
  if(i<a.length&&j<b.length&&a[i]===b[j]){i++;j++;continue}
  const removed:string[]=[],added:string[]=[]
  while((i<a.length||j<b.length)&&!(i<a.length&&j<b.length&&a[i]===b[j])){
   if(j>=b.length||i<a.length&&d[i+1][j]>=d[i][j+1])removed.push(a[i++])
   else added.push(b[j++])
  }
  if(removed.length||added.length)lines.push({from:removed.join('\n'),to:added.join('\n')})
 }
 return lines
})
const lost=computed(()=>[...new Set(props.before.match(/吊牌|文字|商标|Logo|件数|数量|结构|吊环|链节|主石|爪位|金属色|切面|绗缝|轮组|遮挡|材质|纹理|原色|版型|支撑|曝光|景别|原图|卖点|价格|场景|话题|锁定|250|shots|tags|title|body/gi)??[])].filter(v=>!props.after.includes(v)))
</script>
<template>
<div class="rule-diff">
 <div v-if="lost.length" class="warn">请核对消失的保护词或字段（按原字匹配）　{{lost.join('、')}}</div>
 <p v-if="before===after">前后原文完全一致</p>
 <div v-for="(c,i) in changes" :key="i">
 <strong v-if="c.from&&c.to">修改</strong>
 <div v-if="c.from" class="del">− {{c.from}}</div>
 <div v-if="c.to" class="add">＋ {{c.to}}</div>
 <button v-if="restore&&c.from" @click="emit('restore',c.from)">将旧段落带回编辑区</button>
 </div>
</div>
</template>
<style scoped>
.rule-diff{font-size:14px;line-height:1.7;overflow-wrap:anywhere}.rule-diff>div{margin:9px 0}.del,.add,.warn{white-space:pre-wrap;padding:9px 13px;border-radius:6px}.del{color:#ffb4ab;background:#f56d6714}.add{color:#92ecca;background:#21e19c13}.warn,strong{color:#ffcf81}.warn{background:#fab54414}button{border:1px solid #ffffff30;background:#ffffff09;color:inherit;padding:6px 10px;border-radius:7px;cursor:pointer;margin-top:6px}
</style>
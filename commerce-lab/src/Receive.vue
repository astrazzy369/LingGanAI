<script setup>
import {ref,computed,onMounted} from 'vue'
import {kind,asText} from '../core.mjs'
const data=ref(),error=ref(''),tab=ref(''),done=ref(''),selection=ref([]),enlarge=ref(''),notice=ref('')
const path='/api/v1/commerce/gift/'+location.pathname.split('/').at(-1)
const labels={image:'静态图',note:'文案',live:'Live 样片',movie:'视频'}
const g=item=>['detail','poster'].includes(kind(item.id))?'image':kind(item.id)
const groups=computed(()=>Object.keys(labels).filter(key=>data.value.items.some(i=>g(i)===key)))
const items=computed(()=>data.value.items.filter(i=>g(i)===tab.value))
onMounted(async()=>{
 try{
  const r=await fetch(path)
  if(!r.ok)throw Error('链接已失效或已撤销')
  data.value=await r.json();tab.value=groups.value[0]
  selection.value=data.value.items.filter(i=>g(i)==='image').map(i=>i.file)
 }catch(e){error.value=e.message}
})
async function copy(s,n){
 try{await navigator.clipboard.writeText(s);done.value=n;setTimeout(()=>done.value='',1600)}
 catch{notice.value='当前环境无法直接复制，请长按上方文字选择复制。'}
}
async function save(){
 try{
  if(!navigator.share||!navigator.canShare)throw Error()
  const files=[]
  for(const f of selection.value){
   const res=await fetch(path+'/'+f)
   if(!res.ok)throw Error()
   files.push(new File([await res.blob()],(files.length+1)+'.jpg',{type:'image/jpeg'}))
  }
  if(!navigator.canShare({files}))throw Error()
  await navigator.share({files})
 }catch(e){notice.value=e.name==='AbortError'?'已取消分享':'当前浏览器不能批量分享，请点开图片长按保存或逐张下载。'}
}
</script>
<template><main class="receive">
 <h3>灵感AI</h3><p v-if="error">{{error}}</p>
 <template v-if="data">
 <h1>{{data.name}}</h1><p>有效至 {{new Date(data.expires).toLocaleString()}}</p>
 <div class="row group"><button v-for="key in groups" :class="{chosen:tab===key}" @click="tab=key;notice=''">{{labels[key]}}</button></div>
 <p v-if="tab==='live'">独立试制版 · 静音 MP4 运镜样片，未接入 iPhone 实况合成。</p>
 <div :class="{mobileGrid:tab==='image'}">
 <article v-for="item in items">
  <template v-if="item.note">
   <section v-for="([title,t],i) in [['标题和正文',item.note.title+'\n\n'+item.note.body],['推荐话题',item.note.tags],['所有内容',asText(item.note)]]">
    <h3>{{title}}</h3><p v-if="i<2" class="grey" @click="copy(t,title)">{{t}}</p>
    <button class="w" :class="{primary:i===2}" @click="copy(t,title)"><b class="success" v-if="done===title">✓ 已复制</b><span v-else>复制{{title}}</span></button>
   </section>
  </template>
  <template v-else>
   <video v-if="item.file.endsWith('mp4')" playsinline controls :muted="g(item)==='live'" :poster="item.cover?path+'/'+item.cover:undefined" :src="path+'/'+item.file"></video>
   <div class="asset" v-else>
    <img :src="path+'/'+item.file" @click="enlarge=item.file">
    <button class="tick" :class="{on:selection.includes(item.file)}" @click="selection=selection.includes(item.file)?selection.filter(f=>f!==item.file):[...selection,item.file]">{{selection.includes(item.file)?selection.indexOf(item.file)+1:''}}</button>
   </div>
   <a class="btn w" :href="path+'/'+item.file+'?download'">下载{{item.title}}</a>
  </template>
 </article>
 </div>
 <button v-if="tab==='image'" class="w primary bottom" :disabled="!selection.length" @click="save">系统分享保存 · {{selection.length}} 张</button>
 <p>{{notice}}</p>
 </template>
 <div v-if="enlarge" class="mask" @click="enlarge=''"><img class="large" :src="path+'/'+enlarge"></div>
</main></template>
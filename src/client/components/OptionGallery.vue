<script setup lang="ts">
import {ref} from 'vue'
import {api} from '../services/auth'
import ImageOptions from './ImageOptions.vue'
type Group={id:string;canvas:number;at:number;current:string;available:string[]}
const modal=ref<HTMLDialogElement>(),groups=ref<Group[]>([]),busy=ref(false),more=ref(false),page=ref(0),error=ref('')
async function load(n=0){
 if(busy.value)return
 if(!modal.value?.open)modal.value?.showModal()
 busy.value=true;error.value=''
 try{
  const result=await api<{items:Group[];more:boolean}>('/works/candidates?page='+n)
  groups.value=result.items;more.value=result.more;page.value=n
  modal.value?.scrollTo(0,0)
 }catch(e){error.value=(e as Error).message}finally{busy.value=false}
}
</script>
<template>
 <button class="gallery-secondary" @click="load()">候选图库</button>
 <dialog class="library" ref="modal" aria-label="候选图库" @click.self="modal?.close()">
  <header><strong>候选图库</strong><button @click="modal?.close()" aria-label="关闭图库">×</button></header>
  <p>仅自己可见 · 按生成图片期限保存。点缩略图可放大、下载，画布列出模型原始输出。</p>
  <p v-if="busy">正在读取…</p><p v-else-if="error">{{error}}</p><p v-else-if="!groups.length">暂无可用候选图。一次返回多张有效图片时会自动收录。</p>
  <article v-for="g in groups" :key="g.id">
   <h4>{{g.canvas?'电商画布':'图片创作'}} · {{g.available.length}} 张　<small>{{new Date(g.at).toLocaleString()}}</small></h4>
   <ImageOptions gallery :ids="g.available" :current="g.current"/>
  </article>
  <footer v-if="page||more"><button :disabled="!page||busy" @click="load(page-1)">上一页</button> {{page+1}} <button :disabled="!more||busy" @click="load(page+1)">下一页</button></footer>
 </dialog>
</template>
<style scoped>
.library{width:min(720px,95vw);max-height:84dvh;padding:24px;border-radius:18px;background:#191a1e;color:#f5f6fa;margin:auto;border:1px solid #35363b}
.library::backdrop{background:#08090cba}
.library header,.library footer{display:flex;align-items:center;justify-content:space-between;font-size:18px}
.library small,.library p{color:#acb0bb;font-weight:400;font-size:13px}
.library article{border-top:1px solid #36383e;padding:14px 0}
.library h4{margin:0 0 10px}
.library header button,.library footer button{border:0;background:#2b2d32;color:inherit;border-radius:8px;padding:6px 12px;cursor:pointer}
</style>

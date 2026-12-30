<script setup lang="ts">
import {computed,nextTick,ref} from 'vue'
import {noticeKinds,validAction,type Publication} from '../services/announcements'
const props=defineProps<{items:Publication[];automatic?:boolean;preview?:boolean}>()
const emit=defineEmits<{close:[suppress:boolean]}>()
const box=ref<HTMLDialogElement>(),index=ref(0),today=ref(false)
const item=computed(()=>props.items[index.value])
const name=computed(()=>item.value?.category==='update'?'更新日志':'公告')
function go(n:number){
 if(!props.items.length)return
 index.value=(n+props.items.length)%props.items.length
}
async function open(start=0){
 today.value=false;go(start)
 await nextTick()
 if(item.value&&!box.value?.open)box.value?.showModal()
}
function close(){box.value?.close()}
defineExpose({open,close})
</script>
<template>
 <Teleport to="body">
  <dialog ref="box" class="publication" :aria-label="preview?'发布预览':item?.title" @close="emit('close',today)" @keydown.left.prevent="go(index-1)" @keydown.right.prevent="go(index+1)">
   <template v-if="item">
    <button class="dismiss" type="button" :aria-label="'关闭'+name" @click="close">×</button>
    <div class="reading" :key="index">
     <img v-if="item.image"  :src="item.image" :alt="item.title" @error="($event.target as HTMLImageElement).hidden=true">
     <div class="copy">
      <div class="tag">{{preview?'预览 · ':''}}{{noticeKinds[item.category]}}<span v-if="item.release">　{{item.release}}</span></div>
      <h2>{{item.title}}</h2><p>{{item.body}}</p>
      <div v-if="item.links?.length" class="links">
       <a v-for="(a,i) in item.links" :key="i" :href="validAction(a.url)?a.url:undefined" :target="!preview&&a.url.startsWith('/')?'_self':'_blank'" rel="noopener noreferrer" @click="close">{{a.label}} ↗</a>
      </div>
      <div v-if="item.buttons?.length" class="actions">
       <a v-for="(a,i) in item.buttons" :key="i" :href="validAction(a.url)?a.url:undefined" :target="!preview&&a.url.startsWith('/')?'_self':'_blank'" rel="noopener noreferrer" @click="close">{{a.label}} <span>→</span></a>
      </div>
     </div>
    </div>
    <footer>
     <label v-if="automatic"><input type="checkbox" v-model="today">今天不再显示这些弹窗</label>
     <nav v-if="items.length>1" aria-label="切换内容">
      <button aria-label="上一条" @click="go(index-1)">‹</button>
      <button v-for="(_,i) in items" :key="i" :aria-label="'第 '+(i+1)+' 条'" class="dot" :aria-current="i===index?'true':undefined" @click="go(i)"></button>
      <button aria-label="下一条" @click="go(index+1)">›</button>
     </nav>
     <button class="done" @click="close">关闭</button>
    </footer>
   </template>
  </dialog>
 </Teleport>
</template>
<style scoped>
.publication{padding:0;color:#f6f6f8;border:1px solid #ffffff20;border-radius:20px;margin:auto;width:min(694px,93vw);max-height:90dvh;background:#101113;box-shadow:0 28px 110px #0009;overflow:hidden}
.publication[open]{display:flex;flex-direction:column}
.publication::backdrop{background:#04060abe;backdrop-filter:blur(6px)}
.reading{min-height:0;overflow-y:auto;overscroll-behavior:contain;scrollbar-width:thin}
.reading img{width:100%;max-height:44dvh;object-fit:contain;background:#0a0c0f;vertical-align:middle}
.copy{padding:22px 30px 26px;overflow-wrap:anywhere}
.tag{font-size:12px;font-weight:650;color:#e9bd77;letter-spacing:.06em}
.copy h2{color:#fff;font-size:clamp(21px,2vw,27px);line-height:1.42;margin:8px 32px 12px 0}
.copy p{font-size:15px;line-height:1.85;white-space:pre-wrap;color:#c3c4c7;margin:0}
.links,.actions,footer,footer label,nav{display:flex;flex-wrap:wrap;align-items:center;gap:10px 16px}
.links{margin-top:14px}.links a{color:#efb963;text-decoration:underline;text-underline-offset:4px}
.actions{margin-top:20px;gap:10px}
.publication button{border:none;cursor:pointer;color:inherit;background:transparent;font:inherit}
.actions a,.publication .done{display:inline-flex;align-items:center;justify-content:center;gap:10px;padding:10px 17px;border-radius:24px;background:#e2ae61;color:#19130b;font-size:15px;font-weight:600;text-decoration:none}
.actions a:hover,.publication .done:hover{background:#ffd18c}
.publication .dismiss{position:absolute;top:14px;right:15px;border:1px solid #ffffff55;width:34px;height:34px;color:#fff;background:#15171baf;line-height:1;font-size:25px;border-radius:50%;z-index:1}
footer{padding:15px 24px;justify-content:flex-end;border-top:1px solid #ffffff17}
footer label{margin-right:auto;gap:7px;font-size:13px;color:#c0c1c5;cursor:pointer}input{accent-color:#e2ae61;width:16px;height:16px;margin:0}
nav{gap:2px;max-width:100%;flex-wrap:nowrap;overflow:auto}
nav button{padding:2px 7px;font-size:22px!important}
nav .dot{padding:10px 2px}
.dot:after{content:'';display:block;width:7px;height:7px;border-radius:6px;background:#54565b}
.dot[aria-current=true]:after{width:21px;background:#e2ae61}
.publication .done{padding:8px 16px}
@media(max-width:560px){.copy{padding:20px}footer{padding:12px 16px}footer label{width:100%}}
</style>
<script setup lang="ts">
import DisplayPreview from './DisplayPreview.vue'
import DeliveryBadge from './DeliveryBadge.vue'
import {confirmAction} from '../services/decision'
import {previewUrl} from '../services/preview'
import {onBeforeUnmount,ref,watch} from 'vue'
import {api} from '../services/auth'
import {imageUrl} from '../services/business'
import {useAuthStore} from '../stores/auth'
type Version={id:string;createdAt:number;kind:'single'|'batch'|'edit';workId:string|null;images:(string|null)[]}
const props=defineProps<{taskId:string;fullNote?:boolean;current?:string;kind:'single'|'batch'|'canvas';workId?:string;slot?:number;used?:string[];disabled?:boolean}>()
const emit=defineEmits<{choose:[id:string];replace:[assetId:string]}>()
const auth=useAuthStore(),dialog=ref<HTMLDialogElement>(),list=ref<Version[]>([]),busy=ref(false),error=ref(''),next=ref<number|null>(null)
let controller:AbortController|undefined
function close(){controller?.abort();dialog.value?.close();list.value=[];error.value='';busy.value=false;next.value=null}
watch(()=>[props.taskId,props.workId,auth.identityEpoch,auth.user?.id],close)
onBeforeUnmount(close)
async function open(offset=0){
 if(busy.value||props.disabled)return
 if(!dialog.value?.open)dialog.value?.showModal()
 const c=new AbortController();controller=c;busy.value=true;error.value=''
 try{
  const params=new URLSearchParams({taskId:props.taskId,offset:String(offset)})
  if(props.workId)params.set('workId',props.workId)
  const data=await api<{items:Version[];nextOffset:number|null}>((props.fullNote?'/full-notes':'/image-batches')+'/versions?'+params,{signal:c.signal})
  if(c.signal.aborted)return
  list.value=offset?[...list.value,...data.items]:data.items;next.value=data.nextOffset
 }catch(e){if(!c.signal.aborted)error.value=e instanceof Error?e.message:'版本读取失败'}finally{if(!c.signal.aborted)busy.value=false}
}
function restore(id:string){if(props.disabled)return;close();emit('choose',id)}
async function replace(id:string|null){
 if(!id||props.disabled||props.used?.includes(id))return
 if(!await confirmAction('替换图片版本？','用此版本替换第 '+((props.slot??0)+1)+' 张图片并保存？其他图片和文案不变。','替换并保存'))return
 close();emit('replace',id)
}
</script>
<template>
 <div class="version-entry">
  <button class="secondary-button versions-open" type="button" :disabled="disabled" @click="open()">
   <svg aria-hidden="true" viewBox="0 0 24 24"><path d="M3 4v6h6M3 10a9 9 0 1 1 1 7m8-10v5l4 2"/></svg>图片版本库
  </button>
 </div>
 <Teleport to="body">
  <dialog ref="dialog" class="picture-versions" aria-label="图片版本库" @cancel.prevent="close">
   <header><h2>图片版本库</h2><button type="button" aria-label="关闭版本库" @click="close">×</button></header>
   <p>{{kind==='canvas'?'选择一张历史图片，替换当前第 '+((slot??0)+1)+' 张。':'切换本任务的生成结果，原笔记和创作设置保持不变。'}} 不调用模型，不消耗额度。</p>
   <section v-for="v in list" :key="v.id" :class="{current:v.id===current}">
    <div class="version-line"><strong>{{new Date(v.createdAt).toLocaleString('zh-CN',{hour12:false})}}</strong><span>{{v.kind==='edit'?'局部重做':v.images.length+' 张'}}</span>
     <b v-if="v.id===current">当前版本</b>
     <button v-else-if="kind===v.kind" type="button" class="secondary-button" :disabled="disabled||!v.images.some(Boolean)" @click="restore(v.id)">恢复此版</button>
     <RouterLink v-else-if="kind!=='canvas'&&v.workId" :to="{path:fullNote?'/app/full-note':'/app/images',query:{work:v.workId}}" @click="close">打开此版作品</RouterLink>
    </div>
    <div class="version-images">
     <template v-for="(id,n) in v.images" :key="n">
      <button v-if="id&&kind==='canvas'" type="button" :disabled="used?.includes(id)||disabled" @click="replace(id)"><DeliveryBadge :image="id" mini/><DisplayPreview decoding="async" :src="previewUrl(imageUrl(id))" loading="lazy" :alt="'图片 '+(n+1)"/><span>{{used?.includes(id)?'使用中':'恢复此图'}}</span></button>
      <div v-else-if="id" style="position:relative"><DeliveryBadge :image="id" mini/><DisplayPreview decoding="async" :src="previewUrl(imageUrl(id))" loading="lazy" :alt="'图片 '+(n+1)"/></div>
      <span v-else>已过期</span>
     </template>
    </div>
   </section>
   <p v-if="busy" role="status">正在读取版本…</p><p v-else-if="error" role="alert">{{error}}</p><p v-else-if="!list.length">当前任务还没有成功生成的图片。</p>
   <button v-if="next!==null" class="secondary-button" type="button" :disabled="busy" @click="open(next)">加载更早版本</button>
  </dialog>
 </Teleport>
</template>
<style scoped>
.version-entry{display:flex;justify-content:flex-end;margin:0 0 10px}.version-entry .versions-open{display:inline-flex;align-items:center;gap:6px;color:var(--lg-accent);border-color:var(--lg-accent);background:var(--lg-surface);font-weight:600;padding:7px 12px}.versions-open svg{width:17px;height:17px;stroke:currentColor;fill:none;stroke-width:1.7;stroke-linecap:round;stroke-linejoin:round}
.picture-versions{width:min(670px,94vw);max-height:82vh;border:none;border-radius:18px;padding:0 22px 22px;color:var(--lg-text);box-shadow:0 24px 70px #14111d33;box-sizing:border-box}.picture-versions::backdrop{background:#12131d70}.picture-versions header,.version-line{display:flex;align-items:center;gap:10px;flex-wrap:wrap}.picture-versions header{position:sticky;top:0;background:var(--lg-surface);padding:16px 0 10px;justify-content:space-between;z-index:1}.picture-versions h2{font-size:18px;margin:0}.picture-versions header button{background:var(--lg-field);border:none;border-radius:50%;width:32px;height:32px;font-size:21px;cursor:pointer}.picture-versions p{font-size:13px;color:var(--lg-secondary);margin:6px 0 16px}.picture-versions section{margin-bottom:12px;padding:14px;border:1px solid var(--lg-line);border-radius:12px}.picture-versions .current{border-color:var(--lg-accent);background:var(--lg-surface)}.version-line{font-size:13px;margin-bottom:12px}.version-line span{color:var(--lg-muted)}.version-line :last-child{margin-left:auto;color:var(--lg-accent)}.version-images{display:grid;grid-template-columns:repeat(auto-fill,minmax(86px,1fr));gap:9px}.version-images img,.version-images>span{display:block;width:100%;object-fit:cover;aspect-ratio:3/4;border-radius:7px}.version-images>span{display:grid;place-items:center;background:var(--lg-raised);color:var(--lg-muted);font-size:12px}.version-images button{position:relative;padding:0;background:none;border:0;color:var(--lg-accent);cursor:pointer;font-size:12px}.version-images button:disabled{opacity:.6;cursor:default}.version-images button span:not(.delivery-badge){display:block;margin-top:5px}
</style>

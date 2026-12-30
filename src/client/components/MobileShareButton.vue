<script setup lang="ts">
import {computed,ref,watch} from 'vue'
import DownloadLinks from './DownloadLinks.vue'
import CopyActionIcon from './CopyActionIcon.vue'
import {useAuthStore} from '../stores/auth'

const props=defineProps<{composition?:import('../../shared/note-delivery').Composition;
 assetIds:string[]
 disabled?:boolean
 copyRunId?:string
 copyIndex?:number
 titleList?:boolean
 topics?:string[]
 media?:'images'|'video'|'pair'|'android'
 showCount?:boolean
 buttonLabel?:string
 shortcutVideoJobIds?:string[]
 shortcutVideoJobId?:string
}>()
const emit=defineEmits<{opened:[value:boolean]}>()
const auth=useAuthStore()
const dialog=ref<HTMLDialogElement>()
const current=ref(0),visited=ref<number[]>([])
const mixed=computed(()=>!!props.copyRunId&&props.assetIds.length>0)
const groups=computed(()=>{
 if(mixed.value)return [props.assetIds,props.assetIds]
 const rows:string[][]=[]
 for(let i=0;i<props.assetIds.length;i+=10)rows.push(props.assetIds.slice(i,i+10))
 return rows.length?rows:[[]]
})
const context=computed(()=>JSON.stringify([auth.user?.id,auth.identityEpoch,props.assetIds,props.composition,props.copyRunId,props.copyIndex,props.topics,props.media,props.shortcutVideoJobIds,props.shortcutVideoJobId]))
watch(context,()=>{
 dialog.value?.close()
 current.value=0
 visited.value=[]
},{flush:'sync'})
function choose(index:number){
 current.value=index
 if(!visited.value.includes(index))visited.value.push(index)
}
function open(){
 emit('opened',true)
 choose(current.value)
 dialog.value?.showModal()
}
</script>
<template>
 <button type="button" class="mobile-share" :disabled="disabled||(!assetIds.length&&!copyRunId)||topics?.length===0" @click="open">
  <CopyActionIcon name="phone"/>{{buttonLabel||'手机扫码查看'}}<template v-if="showCount||shortcutVideoJobIds">（{{assetIds.length}} 张）</template>
 </button>
 <Teleport to="body">
  <dialog ref="dialog" @close="emit('opened',false)"  class="mobile-share-dialog" aria-label="手机扫码查看">
   <header><strong>手机扫码查看</strong><button type="button" class="secondary-button" @click="dialog?.close()">关闭</button></header>
   <nav v-if="mixed" aria-label="分享内容">
    <button type="button" :aria-pressed="current===0" @click="choose(0)">整篇图文</button>
    <button type="button" :aria-pressed="current===1" @click="choose(1)">仅图片</button>
   </nav>
   <template v-else-if="groups.length>1">
    <p class="data-help">共 {{assetIds.length}} 张，每组一个二维码。请选择要下载的图片。</p>
    <nav aria-label="图片分组">
     <button v-for="(group,i) in groups" :key="i" type="button" :aria-pressed="i===current" @click="choose(i)">第 {{i*10+1}}{{group.length>1?'–'+(i*10+group.length):''}} 张</button>
    </nav>
   </template>
   <DownloadLinks v-for="i in visited" v-show="i===current" :key="context+i" :asset-ids="groups[i]" :disabled="false"
    :composition="composition" :media="media" :shortcut-video-job-ids="shortcutVideoJobIds" :shortcut-video-job-id="shortcutVideoJobId" :copy-run-id="i===0?copyRunId:undefined" :copy-index="copyIndex" :topics="topics" :title-list="titleList" hide-history auto-create/>
  </dialog>
 </Teleport>
</template>
<style scoped>
button.mobile-share:disabled{opacity:.5;cursor:not-allowed}
.mobile-share-dialog{box-sizing:border-box;width:min(440px,94vw);max-height:90dvh;overflow:auto;padding:20px;border:0;border-radius:16px;margin:auto;color:var(--lg-text)}
.mobile-share-dialog::backdrop{background:#17162566}
header,nav{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
header{justify-content:space-between;margin-bottom:12px}
nav button{background:var(--lg-field);border:1px solid var(--lg-line);border-radius:6px;padding:6px 10px;font-size:12px;cursor:pointer}
nav button[aria-pressed=true]{color:var(--lg-accent);border-color:var(--lg-accent);background:var(--lg-field)}
.mobile-share-dialog :deep(.download-links){margin-top:12px;padding:0;border:0}
.mobile-share-dialog :deep(.download-links h3){font-size:14px;margin:10px 0}
.mobile-share-dialog :deep(.download-link-result){text-align:center;font-size:13px}
.mobile-share-dialog :deep(.data-actions){display:flex;justify-content:center;gap:10px;flex-wrap:wrap}
</style>

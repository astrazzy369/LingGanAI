<script setup lang="ts">
import {computed,ref} from 'vue'
import type {VideoJob} from '../services/videos'
import type {LiveTab} from '../pages/live/live-tab'
import LiveClipEditor from './LiveClipEditor.vue'
const props=defineProps<{job:VideoJob;disabled:boolean;cuts?:LiveTab['cuts']}>()
const emit=defineEmits<{saved:[value:VideoJob];busy:[value:boolean]}>()
const dialog=ref<HTMLDialogElement>(),opened=ref<VideoJob>(),saving=ref(false)
const source=computed(()=>{
 const job=opened.value??props.job,out=job.output
 if(job.editSource)return job.editSource
 if(!out?.cut||!out.originalAssetId)return
 if(out.originalSource)return out.originalSource
 if(out.normalization?.sourceDuration)return {
  assetId:out.originalAssetId,expiresAt:out.expiresAt,
  video:{...out.video,duration:out.normalization.sourceDuration}
 }
})
function saved(job:VideoJob){
 dialog.value?.close()
 emit('saved',job)
}
</script>
<template>
 <button v-if="source&&source.expiresAt>Date.now()" type="button" class="text-button clip-action" :disabled="disabled" @click="opened=job;dialog?.showModal()">{{job.output?'重新剪辑':'剪辑并合成'}}</button>
 <Teleport to="body">
  <dialog ref="dialog" aria-label="剪辑 Live 图" @cancel="saving&&$event.preventDefault()" @close="opened=undefined">
   <button type="button" class="close" :disabled="saving" @click="dialog?.close()">关闭</button>
   <LiveClipEditor v-if="opened&&source" :job-id="opened.id" :cuts="cuts" :previous="opened.output" :source="source" :size="opened.input.size" @saved="saved" @busy="saving=$event;emit('busy',$event)"/>
  </dialog>
 </Teleport>
</template>
<style scoped>
dialog{border:none;border-radius:16px;padding:16px;width:min(700px,94vw);max-height:94dvh;color:var(--lg-text)}
dialog::backdrop{background:#14152b85}
.close{display:block;margin-left:auto;padding:6px 14px;background:var(--lg-raised);border:0;border-radius:7px;cursor:pointer}
.clip-action{font-weight:600}
</style>

<script setup lang="ts">
import {ref,watch,onMounted} from 'vue'
import {useAuthStore} from '../stores/auth'
import {validatedPreview} from '../services/preview-memory'
const props=defineProps<{src?:string,loading?:'lazy'|'eager'}>()
const auth=useAuthStore()
const el=ref<HTMLImageElement>()
const source=ref<string>()
const visible=ref(false)
const ready=ref(false)
onMounted(()=>{
 watch(()=>[props.src,auth.identityEpoch,visible.value] as const,([url,epoch,show],_,cleanup)=>{
  ready.value=false
  source.value=undefined
  if(!url)return
  if(!url.startsWith('/api/v1/')||!url.endsWith('&preview=640')){source.value=url;return}
  if(!auth.user)return
  if(!show&&props.loading==='lazy'&&typeof IntersectionObserver!=='undefined'){
   const observer=new IntersectionObserver(entries=>{if(entries.some(e=>e.isIntersecting))visible.value=true},{rootMargin:'220px'})
   observer.observe(el.value!)
   cleanup(()=>observer.disconnect())
   return
  }
  let active=true,objectUrl=''
  cleanup(()=>{active=false;if(objectUrl)URL.revokeObjectURL(objectUrl)})
  validatedPreview(url,()=>active).then(blob=>{
   if(active&&epoch===auth.identityEpoch)source.value=objectUrl=URL.createObjectURL(blob)
  }).catch(()=>{if(active&&epoch===auth.identityEpoch)el.value?.dispatchEvent(new Event('error'))})
 },{immediate:true})
})
</script>
<template><img ref="el" :style="ready?undefined:{opacity:0}" @load="ready=!!source" @error="ready=false" :src="source" :loading="loading"></template>

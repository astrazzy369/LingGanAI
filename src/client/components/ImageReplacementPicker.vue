<script setup lang="ts">
import ImageVersionLibrary from './ImageVersionLibrary.vue'
import {computed,onBeforeUnmount,onMounted,ref} from 'vue'
import {api} from '../services/auth'
import {useAuthStore} from '../stores/auth'
import {uploadImage,type BusinessRecord} from '../services/business'
import {editEndpoint,type EditableWorkKind} from '../services/full-note-edits'
import {usePrivateImages} from '../composables/usePrivateImages'
const props=defineProps<{versionTarget?:string;work:BusinessRecord;slot:number;kind:EditableWorkKind;disabled:boolean}>(),emit=defineEmits<{busy:[boolean];saved:[BusinessRecord]}>(),auth=useAuthStore()
const {assets,add,load:loadImages}=usePrivateImages(),assetId=ref(''),busy=ref(false),error=ref(''),message=ref(''),controller=new AbortController();let alive=true
const selected=computed(()=>assets.value.find(a=>a.id===assetId.value)),target=computed(()=>props.work.data.assetIds?.[props.slot])
function report(e:unknown){if(e instanceof Error&&e.name==='AbortError')return;error.value=e instanceof Error?e.message:'替换未确认，请先刷新作品核对'}
async function load(){try{await loadImages(controller.signal)}catch(e){report(e)}}
async function upload(event:Event){const input=event.target as HTMLInputElement,file=input.files?.[0];input.value='';if(!file||busy.value||props.disabled)return;busy.value=true;emit('busy',true);error.value='';message.value='';try{const asset=await uploadImage(file,'reference_original',auth.csrfToken);if(alive){add(asset);assetId.value=asset.id;message.value='图片已私有上传，请明确点击替换选中图片'}}catch(e){report(e)}finally{busy.value=false;emit('busy',false)}}
async function replace(){if(selected.value?.available)await restorePicture(assetId.value)}
async function restorePicture(image:string){if(busy.value||props.disabled||!target.value)return;const id=props.work.id,slot=props.slot,revision=props.work.targetRevisions?.images[slot]??1;busy.value=true;emit('busy',true);error.value='';message.value='';try{const saved=await api<BusinessRecord>(editEndpoint(props.kind)+'/works/'+id+'/replace-image',{method:'PATCH',csrf:auth.csrfToken,body:{slot,assetId:image,expectedRevision:revision}});if(alive&&props.work.id===id){emit('saved',saved);message.value='已仅替换选中图片，其他内容保留'}}catch(e){report(e);error.value+='。请刷新作品核对；不会自动再次替换'}finally{busy.value=false;emit('busy',false)}}
onMounted(load);onBeforeUnmount(()=>{alive=false;controller.abort()})
</script>
<template><section aria-label="替换当前图片"><Teleport :to="versionTarget||'body'" :disabled="!versionTarget" defer><ImageVersionLibrary v-if="work.generation?.taskId" :task-id="work.generation.taskId" :work-id="work.id" :full-note="kind==='note'" kind="canvas" :slot="slot" :used="work.data.assetIds" :disabled="disabled||busy" @replace="restorePicture"/></Teleport><h4>替换当前选中图片</h4><p class="data-help">使用自己的有效图片，只替换上方选中位置。先保存排序或删除调整。上传不自动替换，也不改变其他图片或文字。</p><fieldset :disabled="disabled||busy"><label>替换私有图片<select v-model="assetId" aria-label="替换私有图片"><option value="">选择最近有效私有图片，或上传</option><option v-for="asset in assets.filter(a=>!work.data.assetIds.includes(a.id))" :key="asset.id" :value="asset.id">{{asset.filename}}</option></select></label><label>替换图片文件<input type="file" aria-label="替换图片文件" accept="image/jpeg,image/png,image/webp,image/gif,image/avif" @change="upload"></label><button type="button" class="secondary-button" :disabled="!target||!selected?.available" @click="replace">替换选中图片</button></fieldset><p v-if="message" role="status" class="data-success">{{message}}</p><p v-if="error" role="alert" class="data-error">{{error}}</p></section></template>

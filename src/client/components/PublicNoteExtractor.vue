<script setup lang="ts">
import HdTransferHint from './HdTransferHint.vue'
import {computed,onBeforeUnmount,ref,watch} from 'vue'
import {onBeforeRouteLeave} from 'vue-router'
import {api} from '../services/auth'
import {saveRecord,type BusinessRecord} from '../services/business'
import {useAuthStore} from '../stores/auth'
import {noteUrl,type PublicNoteResult} from '../../shared/public-note'
import AssetPicker from './AssetPicker.vue'
import NoteQuality from './NoteQuality.vue'
import {getHdNote,useHdRetry} from '../services/note-link-input'
const hd=ref(true),price=ref<number>()
const props=defineProps<{locked:boolean}>(),emit=defineEmits<{saved:[record:BusinessRecord];guarded:[value:boolean]}>(),auth=useAuthStore()
const share=ref(''),candidate=ref<PublicNoteResult>(),extracting=ref(false),saving=ref(false),uploading=ref(false),error=ref(''),message=ref(''),saved=ref(false)
const {countdown,track}=useHdRetry(share,hd,()=>auth.identityEpoch)
const blank=()=>({title:'',author:'',body:'',topics:'',sourceUrl:'',imageUrls:[] as string[],assetIds:[] as string[]})
const draft=ref(blank()),baseline=ref(JSON.stringify(draft.value)),dirty=computed(()=>JSON.stringify(draft.value)!==baseline.value),locked=computed(()=>props.locked||saving.value||uploading.value)
watch(()=>dirty.value||extracting.value||saving.value||uploading.value,value=>emit('guarded',value),{immediate:true})
let controller:AbortController|undefined,alive=true
const statusLabel:Record<string,string>={success:'已读取公开正文',partial:'部分内容，请核对',blocked:'平台限制访问',unsupported:'链接暂不支持',failed:'未读到公开正文'}
function usable(result:PublicNoteResult){return !!(result.title.trim()||result.body.trim())&&(result.contentSource==='share-text'||result.contentSource==='public-page'&&['success','partial'].includes(result.status))}
async function extract(){
 if(extracting.value||locked.value||countdown.value)return;extracting.value=true;error.value='';message.value='';controller=new AbortController()
 try{
  if(hd.value){
   const result=await getHdNote(share.value,auth.csrfToken,controller.signal,price.value)
   if(!alive)return
   candidate.value=undefined
   message.value=result.cached?'已复用私有高清笔记':'高清图文已保存到我导入的笔记'
   emit('saved',result.record)
   return
  }
  const result=await api<PublicNoteResult>('/notes/extract',{method:'POST',csrf:auth.csrfToken,body:{shareText:share.value,requestImages:false},signal:controller.signal});if(!alive)return
  if(!usable(result)){error.value=[statusLabel[result.status],...result.warnings].join('；');return}
  candidate.value=result;message.value='结果仅供预览，尚未改变待保存表单或任何作品；核对后明确采用'
 }catch(e){if(alive)track(e);if(alive&&!(e instanceof Error&&e.name==='AbortError'))error.value=e instanceof Error?e.message:'提取失败，请手动补充'}finally{if(alive)extracting.value=false}
}
function adopt(){if(!candidate.value||!usable(candidate.value)||locked.value||extracting.value)return;const r=candidate.value,sourceChanged=draft.value.sourceUrl!==r.sourceUrl,clearSavedAttachments=saved.value&&!dirty.value&&sourceChanged,previous=draft.value.assetIds;draft.value={title:r.title,author:r.author,body:r.body,topics:r.topics.join('，'),sourceUrl:r.sourceUrl,imageUrls:[...r.images],assetIds:clearSavedAttachments?[]:[...previous]};saved.value=false;message.value='已采用到待保存素材，请核对后保存；不会改变已有任务或作品'+(clearSavedAttachments&&previous.length?'；来源已切换，未沿用上一份已保存素材的参考图片':sourceChanged&&previous.length?'；保留当前未保存草稿中的上传图片，请核对是否适合新来源':'')}
async function save(){
 if(locked.value||extracting.value||saved.value&&!dirty.value)return;saving.value=true;error.value='';message.value=''
 try{const data=draft.value,sourceUrl=noteUrl(data.sourceUrl.trim()).href;if(!data.title.trim()&&!data.body.trim())throw new Error('请填写参考标题或正文后保存')
  const record=await saveRecord('inspiration-posts',{name:Array.from(data.title.trim()||'小红书参考').slice(0,100).join(''),kind:'xiaohongshu',data:{title:data.title,author:data.author,body:data.body,topics:data.topics.split(/[,，#\n]/).map(t=>t.trim()).filter(Boolean),sourceUrl,imageUrls:data.imageUrls,assetIds:data.assetIds}},auth.csrfToken)
  if(!alive)return;baseline.value=JSON.stringify(draft.value);saved.value=true;message.value='已保存到当前账户素材库，可在下方编辑素材并创建独立创作任务';emit('saved',record)
 }catch(e){if(alive)error.value=e instanceof Error?e.message:'保存失败，输入仍保留，请核对素材库后重试'}finally{if(alive)saving.value=false}
}
function discard(){if(locked.value||extracting.value)return;draft.value=blank();baseline.value=JSON.stringify(draft.value);candidate.value=undefined;share.value='';saved.value=false;error.value='';message.value='已放弃待保存素材，已保存资料保持不变'}
onBeforeRouteLeave(()=>{if(extracting.value||saving.value||uploading.value)return false;if(dirty.value){error.value='素材尚未保存，请先保存或明确放弃待保存素材后离开';return false}return true})
const beforeUnload=(event:BeforeUnloadEvent)=>{if(dirty.value||saving.value||uploading.value){event.preventDefault();event.returnValue=''}}
window.addEventListener('beforeunload',beforeUnload)
onBeforeUnmount(()=>{alive=false;controller?.abort();window.removeEventListener('beforeunload',beforeUnload)})
</script>
<template>
 <section class="public-note-extractor glass-panel" aria-label="公开内容提取">
  <h2>提取小红书公开内容</h2><p class="data-help">粘贴一条公开笔记链接或分享文字。高清模式自动保存为私有笔记。标准模式预览后可手动采用。访问受限时可手动粘贴原文、上传参考图。</p>
  <label>笔记链接或分享文字<textarea v-model="share" aria-label="笔记链接或分享文字" rows="3" :disabled="extracting||locked"/></label>
  <NoteQuality v-model="hd" :disabled="extracting||locked" @price="price=$event"/>
  <button type="button" class="secondary-button" :disabled="extracting||locked||!!countdown||!share.trim()" @click="extract">{{extracting?'正在读取公开页面…':countdown||'提取公开内容'}}</button>
  <HdTransferHint v-if="hd" :share="share" :busy="extracting" :failed="!!error?.includes('高清原图已保存')"/>
 <p v-if="error" class="data-error" role="alert" data-testid="extraction-error">{{error}}</p><p v-if="message" class="data-success" role="status" data-testid="extraction-message">{{message}}</p>
  <article v-if="candidate" class="public-note-result" data-testid="extraction-result"><h3>{{statusLabel[candidate.status]}}</h3><p>{{candidate.contentSource==='share-text'?'仅来自分享文字，未验证平台完整原文':'来自匿名公开页面，请核对准确性'}}</p><p class="data-help">来源：{{candidate.sourceUrl}}</p><h4>{{candidate.title}}</h4><p>{{candidate.author}}</p><p class="public-note-body">{{candidate.body}}</p><p>{{candidate.topics.map(t=>'#'+t).join(' ')}}</p><p v-for="warning in candidate.warnings" :key="warning" class="data-help">{{warning}}</p><p class="data-help">{{candidate.images.length}}条公开图片来源；不在此远程加载或自动作为模型参考。</p><ol v-if="candidate.images.length" class="public-image-sources" aria-label="提取图片来源"><li v-for="(url,index) in candidate.images" :key="url"><a :href="url" target="_blank" rel="noopener noreferrer">查看图片来源 {{Number(index)+1}}</a></li></ol><button type="button" class="secondary-button" :disabled="locked||extracting" @click="adopt">采用提取结果</button></article>
  <form @submit.prevent="save"><h3>待保存素材</h3><fieldset :disabled="locked"><label>待保存来源链接<input v-model="draft.sourceUrl" aria-label="待保存来源链接" placeholder="小红书公开笔记或分享短链"></label><label>待保存参考标题<input v-model="draft.title" aria-label="待保存参考标题"></label><label>待保存作者<input v-model="draft.author" aria-label="待保存作者"></label><label>待保存参考正文<textarea v-model="draft.body" aria-label="待保存参考正文" rows="5"/></label><label>待保存话题<input v-model="draft.topics" aria-label="待保存话题" placeholder="用逗号分隔，最多20项"></label></fieldset><p class="data-help">公开图片来源先随素材保存；保存后在下方资料编辑区逐张导入为私有参考图，也可在此手动上传。参考原图长期保存；参考原文不会当作商品事实。</p><AssetPicker v-model="draft.assetIds" asset-type="reference_original" :disabled="locked" @busy="uploading=$event"/><div class="data-actions"><button class="primary" :disabled="locked||extracting||saved&&!dirty">保存为素材</button><button type="button" class="secondary-button" :disabled="locked||extracting" @click="discard">放弃待保存素材</button></div></form>
 </section>
</template>

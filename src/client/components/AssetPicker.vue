<script setup lang="ts">
import DisplayPreview from './DisplayPreview.vue'
import {previewUrl} from '../services/preview'
import {permanentExpiry} from "../../../shared/asset-retention"
import {computed,onBeforeUnmount,ref,watch} from 'vue'
import {api} from '../services/auth'
import {usePrivateImages} from '../composables/usePrivateImages'
import {imageUrl,uploadImage,type Asset} from '../services/business'
import {useAuthStore} from '../stores/auth'
const props=withDefaults(defineProps<{templateIds?:string[];markedIds?:string[];modelValue:string[];assetType?:string;disabled?:boolean;generatedReadOnly?:boolean;studio?:boolean;maxCount?:number}>(),{maxCount:9,assetType:'reference_original',disabled:false,generatedReadOnly:false,modelValue:()=>[]})
const emit=defineEmits<{ 'update:modelValue':[ids:string[]];busy:[value:boolean] }>()
const auth=useAuthStore(),files=ref<Asset[]>([]),busy=ref(false),message=ref(''),error=ref('')
const library=ref<HTMLDialogElement>(),listing=ref(false),libraryError=ref('')
const {assets,nextOffset,load:loadLibrary,loadMore:loadMoreLibrary,add}=usePrivateImages(),libraryController=new AbortController()
const usable=(asset:Asset)=>asset.available&&asset.expiresAt>Date.now()&&asset.size<=8*1024*1024&&!props.modelValue.includes(asset.id)
async function openLibrary(){
 if(props.disabled||busy.value||props.modelValue.length>=props.maxCount)return
 if(!library.value?.open)library.value?.showModal();await readLibrary()
}
let lastAppend=false,libraryRequest=0
async function readLibrary(append=false){
 if(listing.value)return
 const request=++libraryRequest;lastAppend=append;listing.value=true;libraryError.value=''
 try{await (append?loadMoreLibrary:loadLibrary)(libraryController.signal)}catch(e){if(!libraryController.signal.aborted&&request===libraryRequest)libraryError.value=e instanceof Error?e.message:'素材库读取失败'}finally{if(request===libraryRequest)listing.value=false}
}
function choose(asset:Asset){
 if(props.disabled||busy.value)return
 if(props.modelValue.length>=props.maxCount||!usable(asset)){libraryError.value=`图片已过期、已添加或达到${props.maxCount}张上限，请重新选择`;return}
 emit('update:modelValue',[...props.modelValue,asset.id]);library.value?.close()
}
onBeforeUnmount(()=>{generation++;libraryController.abort()})
const availableIds=computed(()=>[...new Set([...(props.templateIds??[]),...props.modelValue])])
const templateFiles=computed(()=>files.value.filter(file=>props.templateIds?.includes(file.id)))
const extras=computed(()=>files.value.filter(file=>!props.templateIds?.includes(file.id)))
function toggle(id:string){
 const active=props.modelValue.includes(id)
 if(props.disabled||busy.value||(!active&&props.modelValue.length>=props.maxCount))return
 emit('update:modelValue',active?props.modelValue.filter(v=>v!==id):[...props.modelValue,id])
}
const isVideo=computed(()=>files.value.some(f=>f.contentType?.startsWith('video/')))
let generation=0
const unresolved=ref<string[]>([])
const broken=ref<string[]>([])
const revision=ref(0)
const attempts=ref<Record<string,number>>({})
function retryPictures(){
 for(const id of broken.value)attempts.value[id]=(attempts.value[id]??0)+1
 broken.value=[]
 revision.value++
}
function failedImage(id:string){if(!broken.value.includes(id))broken.value.push(id)}
watch(()=>[JSON.stringify(availableIds.value),auth.identityEpoch,revision.value] as const,async(_,prev,cleanup)=>{
 const ids=availableIds.value,g=++generation
 const control=new AbortController()
 cleanup(()=>control.abort())
 const same=prev&&prev[0]===JSON.stringify(ids)&&prev[1]===auth.identityEpoch
 if(!same){files.value=[];broken.value=[]}
 const retry=same?unresolved.value:ids
 const missed:string[]=[]
 const rows=await Promise.all(ids.map(async id=>{
  const existing=files.value.find(f=>f.id===id)
  if(existing&&!retry.includes(id))return existing
  try{return await api<Asset>('/assets/'+encodeURIComponent(id),{signal:control.signal})}
  catch(e){
   if((e as {status?:number})?.status!==404)missed.push(id)
   return {id,filename:'暂不可用',available:false,expiresAt:0} as Asset
  }
 }))
 if(g===generation){unresolved.value=missed;files.value=rows}
},{immediate:true})
async function upload(event:Event){const input=event.target as HTMLInputElement,selected=Array.from(input.files??[]);error.value='';message.value='';if(selected.length+props.modelValue.length>props.maxCount){error.value=`每份资料最多 ${props.maxCount} 张图片`;input.value='';return}busy.value=true;emit('busy',true)
 try{for(const file of selected){const asset=await uploadImage(file,props.assetType,auth.csrfToken);add(asset);emit('update:modelValue',[...props.modelValue,asset.id]);await new Promise(resolve=>setTimeout(resolve,0))}message.value='图片已上传'}catch(e){error.value=e instanceof Error?e.message:'上传失败'}finally{busy.value=false;emit('busy',false);input.value=''}
}
</script>
<template><div class="asset-picker" :class="{'creation-asset-picker':studio}"><div v-if="unresolved.length||broken.length" class="data-help" role="status">部分参考图暂未加载，已保留选择。<button type="button" class="text-button" @click="retryPictures">重新加载图片</button></div><section v-if="templateIds?.length"  class="reference-thumbs">
 <strong>模板参考图 · 已选 {{modelValue.filter(id=>templateIds?.includes(id)).length}} / {{templateIds.length}}</strong>
 <div><button v-for="(file,i) in templateFiles" :key="file.id" type="button" :aria-pressed="modelValue.includes(file.id)" :aria-label="'模板图 '+(i+1)" :disabled="disabled||busy||(!modelValue.includes(file.id)&&(!file.available||modelValue.length>=maxCount))" @click="toggle(file.id)">
  <span v-if="broken.includes(file.id)">加载失败</span><DisplayPreview v-else-if="file.available" :key="file.id+':'+(attempts[file.id]??0)" @error="failedImage(file.id)" decoding="async" loading="lazy" :src="previewUrl(imageUrl(file.id))" alt=""/><span v-else>{{unresolved.includes(file.id)?'读取失败':file.expiresAt>0&&file.expiresAt<=Date.now()?'已过期':'暂不可用'}}</span>
  <small>{{markedIds?.includes(file.id)?'已调 · ':''}}图 {{i+1}}</small><b>{{modelValue.includes(file.id)?modelValue.indexOf(file.id)+1:''}}</b>
 </button></div>
 <p class="data-help">点击取消，再次勾选会排到最后。按角标顺序逐张重绘。</p>
</section><p class="data-help">{{generatedReadOnly&&isVideo?'原始视频以实际期限为准，保存作品不延长期限；原视频引用不可修改。':generatedReadOnly?'生成图片的到期时间见「我的作品」，保存作品不延长文件期限；到期后文字记录仍保留，原图片引用不可修改。':`图片最多 ${maxCount} 张，每张 8MB；上传原图长期保存。`}}</p><label v-if="!generatedReadOnly" class="secondary-button upload-button">{{busy?'正在上传…':studio?'本地上传':'添加图片'}}<input type="file" aria-label="上传图片" accept="image/jpeg,image/png,image/webp,image/gif,image/avif" multiple :disabled="busy||disabled||modelValue.length>=maxCount" @change="upload"></label><button v-if="studio&&!generatedReadOnly" type="button" class="secondary-button" :disabled="busy||disabled||modelValue.length>=maxCount" @click="openLibrary">素材库</button><div class="asset-grid"><figure v-for="file in extras" :key="file.id"><span v-if="broken.includes(file.id)">加载失败</span><DisplayPreview v-else-if="file.available&&!file.contentType?.startsWith('video/')" :key="file.id+':'+(attempts[file.id]??0)" @error="failedImage(file.id)" :src="previewUrl(imageUrl(file.id))" :alt="file.filename"/><video v-else-if="file.available" :src="imageUrl(file.id)" controls preload="none" :aria-label="file.filename"/><div v-else class="asset-expired">{{unresolved.includes(file.id)?'读取失败':file.expiresAt>0&&file.expiresAt<=Date.now()?'已过期':'暂不可用'}}</div><figcaption><b v-if="markedIds?.includes(file.id)">已调 · </b>{{file.filename}}<small v-if="file.available">{{file.expiresAt===permanentExpiry?'长期保存':'保留至 '+new Date(file.expiresAt).toLocaleString('zh-CN')}}</small></figcaption><button v-if="!generatedReadOnly" type="button" class="text-button" :disabled="busy||disabled" @click="emit('update:modelValue',modelValue.filter(id=>id!==file.id))">移除图片</button><a v-if="file.available" :href="'/api/v1/assets/'+file.id+'/download'" class="text-button">下载</a></figure></div><p v-if="message" class="data-success">{{message}}</p><p v-if="error" role="alert" class="data-error">{{error}}</p><dialog ref="library" class="creation-library" aria-label="选择私有素材"><header><h2>素材库</h2><button type="button" class="secondary-button" @click="library?.close()">关闭素材库</button></header><p v-if="listing" role="status">正在读取私有图片…</p><div v-else-if="libraryError"><p role="alert" class="data-error">{{libraryError}}</p><button type="button" class="secondary-button" @click="readLibrary(lastAppend)">重试读取素材</button></div><template v-else><p v-if="!assets.some(usable)" class="data-help">{{nextOffset!==null?'本页暂无可添加的有效图片，可继续加载。':'暂无可添加的有效图片，可先本地上传。'}}</p><div class="creation-library-grid"><button v-for="asset in assets.filter(usable)" :key="asset.id" type="button" :disabled="disabled||busy||modelValue.length>=maxCount" @click="choose(asset)"><DisplayPreview decoding="async" :src="previewUrl(imageUrl(asset.id))" alt="" loading="lazy"/><span>{{asset.filename}}</span></button></div><button v-if="nextOffset!==null" type="button" class="secondary-button" :disabled="listing" @click="readLibrary(true)">加载更多素材</button></template></dialog></div></template>

<style scoped>
.asset-picker>.reference-thumbs{display:block;flex:0 0 100%;min-width:0;width:100%;margin-bottom:12px;text-align:left;font-size:13px}
.asset-picker .reference-thumbs>div{display:grid;width:100%;grid-template-columns:repeat(3,minmax(0,1fr));gap:7px;margin:10px 0}
.asset-picker .reference-thumbs button{display:block;min-width:0;width:100%;position:relative;padding:0;overflow:hidden;aspect-ratio:3/4;border:2px solid transparent;border-radius:9px;background:var(--lg-field);cursor:pointer}
.reference-thumbs img{display:block;width:100%;height:100%;object-fit:cover}
.reference-thumbs b,.reference-thumbs small{position:absolute;color:white;font-size:11px;line-height:18px}
.reference-thumbs b{top:4px;right:4px;border-radius:50%;background:color-mix(in srgb,var(--lg-surface) 60%,transparent);width:19px;height:19px;border:1px solid var(--lg-line);box-sizing:border-box;text-align:center}
.reference-thumbs small{bottom:5px;left:4px;background:#16132199;border-radius:4px;padding:0 4px}
.reference-thumbs button[aria-pressed=true]{border-color:var(--lg-accent)}
.reference-thumbs button[aria-pressed=true] b{background:var(--lg-accent);color:var(--lg-inverse)}
.asset-grid video{display:block;width:100%;max-height:240px;object-fit:contain;background:#16131d}</style>

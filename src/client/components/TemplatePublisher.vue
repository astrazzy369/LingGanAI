<script setup lang="ts">
import {discardChanges} from '../services/decision'
import {computed,onBeforeUnmount,onMounted,ref} from 'vue'
import {useAuthStore} from '../stores/auth'
import {uploadImage} from '../services/business'
import {publishTemplate,type TemplateDetail,type TemplateCategory} from '../services/inspiration-templates'

const props=defineProps<{categories:TemplateCategory[];current?:TemplateDetail;source?:TemplateDetail;assetIds?:string[]}>()
const emit=defineEmits<{close:[];saved:[value:TemplateDetail]}>()
const auth=useAuthStore(),dialog=ref<HTMLDialogElement>(),picker=ref<HTMLInputElement>()
const {current,source}=props
const seed=current??source
const initialCategory=props.categories.find(c=>c.id===seed?.categoryId)?.id??''
const title=ref(seed?.title||seed?.name||''),body=ref(seed?.body||'')
const platform=ref(seed?.platform||'xiaohongshu'),category=ref(initialCategory)
const tags=ref(seed?.tags.join('、')||''),topics=ref(seed?.topics?.join('、')||'')
type Picture={file?:File;url:string;assetId?:string}
const imported:Picture[]=[]
for(const image of source?.images??[]){
 const assetId=props.assetIds?.[image.index]
 if(image.available&&assetId)imported.push({url:image.url,assetId})
}
const files=ref<Picture[]>([...imported])
const picturesChanged=computed(()=>files.value.length!==imported.length||files.value.some((item,i)=>item.url!==imported[i]?.url))
const busy=ref(false),progress=ref(''),error=ref('')
const preview=computed(()=>files.value.length?files.value.map(f=>f.url):current?.images.map(i=>i.url)||[])
const length=(text:string)=>Array.from(text).length
const valid=computed(()=>!!title.value.trim()&&!!category.value&&!!preview.value.length&&(!files.value.length||files.value.length<=9))
let alive=true
onMounted(()=>dialog.value?.showModal())
onBeforeUnmount(()=>{
 alive=false
 for(const f of files.value)if(f.file)URL.revokeObjectURL(f.url)
 dialog.value?.close()
})
async function close(){
 if(busy.value)return
 if((picturesChanged.value||title.value!==(seed?.title||seed?.name||'')||body.value!==(seed?.body||'')||category.value!==initialCategory||platform.value!==(seed?.platform||'xiaohongshu')||tags.value!==(seed?.tags.join('、')||'')||topics.value!==(seed?.topics?.join('、')||''))&&!await discardChanges('本次更改的模板图片和文字还没有保存。'))return
 emit('close')
}
function add(){
 const input=picker.value!
 const picked=Array.from(input.files||[])
 input.value=''
 error.value=''
 if(files.value.length+picked.length>9){error.value='每个模板最多 9 张图片，本次还可添加 '+(9-files.value.length)+' 张';return}
 const seen=new Set(files.value.map(f=>f.file&&f.file.name+':'+f.file.size+':'+f.file.lastModified))
 for(const f of picked){
  if(!['image/jpeg','image/png','image/webp','image/gif','image/avif'].includes(f.type)||f.size>8*1024*1024){error.value='请检查图片格式及大小，每张最多 8 MB';return}
  const key=f.name+':'+f.size+':'+f.lastModified
  if(seen.has(key)){error.value='已选择过「'+f.name+'」，请勿重复添加';return}
  seen.add(key)
 }
 files.value.push(...picked.map(file=>({file,url:URL.createObjectURL(file)})))
}
function remove(index:number){
 const [f]=files.value.splice(index,1)
 if(f?.file)URL.revokeObjectURL(f.url)
 error.value=''
}
function resetFiles(){while(files.value.length)remove(0);files.value=[...imported]}
function move(index:number,delta:number){
 const [item]=files.value.splice(index,1)
 files.value.splice(index+delta,0,item!)
}
function split(text:string){
 const parts=[...new Set(text.split(/[、,，\n]/u).map(t=>t.trim().replace(/^#+/u,'').trim()).filter(Boolean))]
 return parts
}
async function save(){
 if(busy.value||!valid.value)return
 busy.value=true
 error.value=''
 const csrf=auth.csrfToken
 try{
  const input={title:title.value.trim(),body:body.value,categoryId:category.value,platform:platform.value,tags:split(tags.value),topics:split(topics.value)}
  const assetIds:string[]=[]
  for(const [i,item] of files.value.entries()){
   progress.value='上传图片 '+(i+1)+' / '+files.value.length
   if(!item.assetId&&item.file)item.assetId=(await uploadImage(item.file,'reference_original',csrf)).id
   if(!item.assetId)throw Error('图片不可用，请移除后重新添加')
   if(!alive)return
   assetIds.push(item.assetId)
  }
  progress.value='正在发布…'
  const result=await publishTemplate({...input,...(assetIds.length?{assetIds}:{})},csrf,current)
  if(alive)emit('saved',result)
 }catch(e){error.value=e instanceof Error?e.message:'发布未完成，请重试'}
 finally{busy.value=false}
}
</script>
<template>
 <dialog ref="dialog" class="publisher" aria-labelledby="publisher-heading" @cancel.prevent="close">
  <form @submit.prevent="save">
   <header><h2 id="publisher-heading">{{current?'编辑公共模板':source?'上架精选模板':'上传公共模板'}}</h2><button type="button" aria-label="关闭上传" :disabled="busy" @click="close">×</button></header>
   <fieldset :disabled="busy">
    <div v-if="source" class="import-info">
     仅发布下方选定的图文副本，原笔记仍为私有。请核对标题、正文和图片，确认有权公开。
     <p v-if="source.imageCount>imported.length">已带入 {{imported.length}} 张可用图片，缺失或过期图片可重新上传。</p>
     <p v-if="files.length>9" class="over">最多发布 9 张，请移除 {{files.length-9}} 张后再上架。</p>
    </div>
    <div class="media-head"><strong>模板图片 <small>{{preview.length}} / 9</small></strong><button v-if="(current||source)&&picturesChanged" type="button" @click="resetFiles">恢复原图</button></div>
    <div class="previews">
     <figure v-for="(url,i) in preview" :key="url||i">
      <img :src="url" :alt="'模板图 '+(i+1)"><b>{{i===0?'封面':i+1}}</b>
      <div v-if="files.length" class="adjust">
       <button type="button" :aria-label="'前移第'+(i+1)+'张'" :disabled="!i" @click="move(i,-1)">←</button>
       <button type="button" :aria-label="'移除第'+(i+1)+'张'" @click="remove(i)">×</button>
       <button type="button" :aria-label="'后移第'+(i+1)+'张'" :disabled="i===files.length-1" @click="move(i,1)">→</button>
      </div>
     </figure>
     <button v-if="files.length<9" type="button" class="add" :class="{empty:!preview.length}" @click="picker?.click()"><span>＋</span>{{current&&!files.length?'替换整组':'添加图片'}}</button>
    </div>
    <input ref="picker" hidden type="file" multiple accept="image/jpeg,image/png,image/webp,image/gif,image/avif" @change="add">
    <p>上传 1–9 张图片，首张为封面。支持 JPG、PNG、WebP、GIF、AVIF，单张最多 8 MB。</p>
    <div class="pair">
     <label>来源平台<select v-model="platform"><option value="xiaohongshu">小红书</option><option value="instagram">Instagram</option><option value="pinterest">Pinterest</option></select></label>
     <label>风格类目<select v-model="category" required><option disabled value="">选择类目</option><option v-for="c in categories" :key="c.id" :value="c.id">{{c.name}}</option></select></label>
    </div>
    <label><span>模板标题 <small>{{length(title)}} 字</small></span><input v-model="title" required dir="auto" placeholder="支持中文、한국어、English、日本語等"></label>
    <label><span>正文（选填）<small>{{length(body)}} 字</small></span><textarea v-model="body" rows="4" dir="auto" placeholder="输入原文，保留段落和表情"></textarea></label>
    <div class="pair"><label>搜索标签（选填）<input v-model="tags" placeholder="多个标签用逗号分隔"></label><label>话题（选填）<input v-model="topics" placeholder="多个话题用逗号分隔"></label></div>
   </fieldset>
   <footer>
    <p v-if="error" role="alert" class="over">{{error}}</p>
    <p v-else>发布后所有用户都能查看并使用，请确认拥有图文使用权。</p>
    <button type="button" :disabled="busy" @click="close">取消</button>
    <button type="submit" :disabled="busy||!valid">{{busy?progress:current?'保存并更新':'发布到精选模板'}}</button>
   </footer>
  </form>
 </dialog>
</template>
<style scoped>
.import-info{padding:10px 12px;border-radius:8px;background:var(--lg-raised);color:var(--lg-accent);margin-bottom:14px;line-height:1.6;font-size:13px}
.publisher{width:min(720px,94vw);border:none;padding:0;border-radius:18px;color:var(--lg-text);box-shadow:0 22px 86px #19172e36;max-height:92dvh}
.publisher::backdrop{background:#19182766;backdrop-filter:blur(3px)}
form{display:flex;flex-direction:column;max-height:92dvh}
header,footer,.media-head{display:flex;align-items:center;gap:10px}
header,footer{flex:none;padding:16px 24px;justify-content:space-between}
header{border-bottom:1px solid var(--lg-line)}h2{margin:0;font-size:19px}
button{cursor:pointer;font:inherit;background:var(--lg-field);color:inherit;border:none;border-radius:8px}
button:disabled{opacity:.45;cursor:default}
header button{font-size:24px;line-height:1.2;color:var(--lg-muted)}
fieldset{margin:0;min-width:0;min-height:0;flex:1 1 auto;border:none;padding:18px 24px;overflow-y:auto;font-size:14px}
.media-head{justify-content:space-between;margin-bottom:10px}.media-head button{color:var(--lg-accent)}
.previews{display:grid;grid-template-columns:repeat(6,minmax(0,1fr));gap:10px}
figure,.add{margin:0;min-width:0;position:relative;aspect-ratio:1;border-radius:10px;overflow:hidden}
img{width:100%;height:100%;object-fit:cover}b{position:absolute;top:6px;left:6px;border-radius:5px;background:#20202ab8;color:white;padding:2px 6px;font-size:11px}
figure:first-child b{background:var(--lg-accent-fill)}
.adjust{position:absolute;inset:auto 0 0;display:flex;background:#141522ab}
.adjust button{flex:1;color:white;background:none;min-height:28px;padding:0;font-size:17px}
.add{border:1px dashed var(--lg-edge);background:var(--lg-surface);display:grid;place-content:center;gap:4px;color:var(--lg-secondary);font-size:13px}
.add.empty{grid-column:1/-1;aspect-ratio:auto;min-height:108px}
.add:hover{background:var(--lg-raised);border-color:var(--lg-accent);color:var(--lg-accent)}.add span{font-size:24px}
.pair{display:grid;grid-template-columns:1fr 1fr;gap:16px}
label{display:grid;gap:7px;font-weight:600;margin-top:16px;min-width:0}
small,p{color:var(--lg-muted);font-size:12px;line-height:1.6;font-weight:400}
label small{float:right}p{margin:8px 0 0}
input:not([hidden]),textarea,select{width:100%;box-sizing:border-box;padding:10px 12px;border-radius:8px;border:1px solid var(--lg-line);color:inherit;background:var(--lg-field);font:inherit;line-height:1.5;font-weight:400;min-width:0}
textarea{resize:vertical}footer{border-top:1px solid var(--lg-line);flex-wrap:wrap}
footer p{flex:1;min-width:150px;margin:0}
footer button{border:1px solid var(--lg-line);padding:10px 16px;font-size:14px;font-weight:600}
footer button[type=submit]{background:var(--lg-action);border-color:var(--lg-action);color:var(--lg-inverse)}
.over{color:var(--lg-accent)}
@media(max-width:600px){.previews{grid-template-columns:repeat(3,minmax(0,1fr))}.pair{grid-template-columns:1fr;gap:0}footer p{flex-basis:100%}header,footer,fieldset{padding:14px 16px}footer{justify-content:flex-end}}
</style>

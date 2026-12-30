<script setup lang="ts">
import DisplayPreview from '../../components/DisplayPreview.vue'
import {previewUrl} from '../../services/preview'
import {computed,onMounted,onBeforeUnmount,ref,watch} from 'vue'
import {onBeforeRouteLeave} from 'vue-router'
import {api,ApiError} from '../../services/auth'
import {useAuthStore} from '../../stores/auth'
import InspirationCandidates from '../../components/InspirationCandidates.vue'
import AssetPicker from '../../components/AssetPicker.vue'
interface Category{id:string;name:string;sortOrder:number;enabled:boolean;version:number}
interface Entry{id:string;name:string;platform:string;categoryId:string;tags:string[];sourceAssetIds:string[];featured:boolean;sortOrder:number;status:'draft'|'published';version:number;title:string;body:string;topics:string[];sourceUrl:string;images:{index:number;url:string;available:boolean}[]}
interface Form{name:string;platform:string;categoryId:string;tags:string;assetIds:string[];featured:boolean;sortOrder:number;title:string;body:string;topics:string;sourceUrl:string}
const blank=():Form=>({name:'',platform:'xiaohongshu',categoryId:'',tags:'',assetIds:[],featured:false,sortOrder:0,title:'',body:'',topics:'',sourceUrl:''})
const auth=useAuthStore(),owner=auth.user?.id,items=ref<Entry[]>([]),categories=ref<Category[]>([]),editing=ref<Entry>(),form=ref<Form>(),baseline=ref(''),loading=ref(false),busy=ref(false),uploading=ref(false),error=ref(''),message=ref(''),q=ref(''),status=ref(''),nextOffset=ref<number|null>(null),total=ref(0),deleteId=ref('')
const categoryForm=ref({id:'',name:'',sortOrder:0,enabled:true,version:0}),categoryBaseline=ref(JSON.stringify(categoryForm.value))
let alive=true,turn=0,listTurn=0,controller=new AbortController(),listController=new AbortController()
const active=computed(()=>auth.user?.id===owner&&auth.user?.role==='admin')
const dirty=computed(()=>!!form.value&&JSON.stringify(form.value)!==baseline.value)
const categoryDirty=computed(()=>!!categoryBaseline.value&&JSON.stringify(categoryForm.value)!==categoryBaseline.value)
const valid=(epoch:number,at:number)=>alive&&active.value&&auth.identityEpoch===epoch&&turn===at&&!controller.signal.aborted
const split=(text:string)=>text.split(/[,，#\n]/).map(x=>x.trim()).filter(Boolean)
function report(e:unknown){if(e instanceof Error&&e.name==='AbortError')return;error.value=e instanceof ApiError&&e.status===409?'数据版本已变化，当前输入已保留。请取消后重新打开最新模板再核对修改。':e instanceof Error?e.message:'操作失败，请稍后重试'}
async function refresh(append=false){
 if(!active.value)return
 const epoch=auth.identityEpoch,at=turn,serial=++listTurn;listController.abort();const request=new AbortController();listController=request;loading.value=true;error.value=''
 try{const query=new URLSearchParams({q:q.value,status:status.value,limit:'30',offset:String(append?nextOffset.value??0:0)});const [list,groups]=await Promise.all([api<{items:Entry[];nextOffset:number|null;total:number}>('/admin/inspiration-templates?'+query,{signal:request.signal}),api<{items:Category[]}>('/admin/inspiration-templates/categories',{signal:request.signal})]);if(valid(epoch,at)&&serial===listTurn){items.value=append?[...items.value,...list.items]:list.items;nextOffset.value=list.nextOffset;total.value=list.total;categories.value=groups.items}}
 catch(e){if(valid(epoch,at)&&serial===listTurn)report(e)}finally{if(valid(epoch,at)&&serial===listTurn)loading.value=false}
}
function edit(entry?:Entry){if(busy.value||uploading.value)return;if(dirty.value){error.value='请先保存或取消当前模板修改';return}editing.value=entry;form.value=entry?{name:entry.name,platform:entry.platform,categoryId:entry.categoryId,tags:entry.tags.join('，'),assetIds:[],featured:entry.featured,sortOrder:entry.sortOrder,title:entry.title??'',body:entry.body??'',topics:(entry.topics??[]).join('，'),sourceUrl:entry.sourceUrl??''}:blank();baseline.value=JSON.stringify(form.value);error.value='';message.value=''}
function cancel(){if(busy.value||uploading.value)return;form.value=undefined;editing.value=undefined;baseline.value='';error.value=''}
function payload(value:Form,publish:'draft'|'published',entry?:Entry){return {name:value.name.trim(),platform:value.platform,categoryId:value.categoryId,tags:split(value.tags),assetIds:value.assetIds.length?value.assetIds:entry?.sourceAssetIds??[],featured:value.featured,sortOrder:Number(value.sortOrder),status:publish,title:value.title,body:value.body,topics:split(value.topics),sourceUrl:value.sourceUrl,...(entry?{expectedVersion:entry.version}:{})}}
async function save(publish:'draft'|'published'){
 if(!active.value||!form.value||busy.value||uploading.value)return
 const value=JSON.parse(JSON.stringify(form.value)) as Form,entry=editing.value,body=payload(value,publish,entry)
 if(!body.name||!body.categoryId){error.value='请填写模板名称并选择风格分类';return}
 if(!body.assetIds.length){error.value='请先上传至少一张模板图片';return}
 const epoch=auth.identityEpoch,at=turn;busy.value=true;error.value='';message.value=''
 try{await api<Entry>('/admin/inspiration-templates'+(entry?'/'+entry.id:''),{method:entry?'PATCH':'POST',csrf:auth.csrfToken,signal:controller.signal,body});if(!valid(epoch,at))return;form.value=undefined;editing.value=undefined;baseline.value='';message.value=publish==='published'?'模板已发布，普通用户可在灵感模板中使用':'模板已保存为草稿，普通用户暂不可见';await refresh()}
 catch(e){if(valid(epoch,at))report(e)}finally{if(valid(epoch,at))busy.value=false}
}
async function changeStatus(entry:Entry,publish:'draft'|'published'){
 if(!active.value||busy.value||uploading.value||dirty.value){error.value='请先完成当前模板编辑';return}
 edit(entry);await save(publish)
}
async function remove(entry:Entry){
 if(!active.value||busy.value||uploading.value||dirty.value)return
 if(deleteId.value!==entry.id){deleteId.value=entry.id;return}
 const epoch=auth.identityEpoch,at=turn;busy.value=true;error.value=''
 try{await api('/admin/inspiration-templates/'+entry.id,{method:'DELETE',csrf:auth.csrfToken,body:{expectedVersion:entry.version},signal:controller.signal});if(valid(epoch,at)){deleteId.value='';if(editing.value?.id===entry.id){form.value=undefined;editing.value=undefined;baseline.value=''}message.value='模板已移除，已导入用户的私有副本仍保留';await refresh()}}
 catch(e){if(valid(epoch,at))report(e)}finally{if(valid(epoch,at))busy.value=false}
}
function editCategory(category?:Category){if(busy.value)return;if(category&&categoryDirty.value){error.value='分类有未保存修改，请先保存或取消后切换分类';return}categoryForm.value=category?{...category}:{id:'',name:'',sortOrder:0,enabled:true,version:0};categoryBaseline.value=JSON.stringify(categoryForm.value)}
async function saveCategory(){
 if(!active.value||busy.value||!categoryForm.value.name.trim())return
 const value={...categoryForm.value},epoch=auth.identityEpoch,at=turn;busy.value=true;error.value=''
 try{await api('/admin/inspiration-templates/categories'+(value.id?'/'+value.id:''),{method:value.id?'PATCH':'POST',csrf:auth.csrfToken,signal:controller.signal,body:{name:value.name.trim(),sortOrder:Number(value.sortOrder),enabled:value.enabled,...(value.id?{expectedVersion:value.version}:{})}});if(valid(epoch,at)){categoryForm.value={id:'',name:'',sortOrder:0,enabled:true,version:0};categoryBaseline.value=JSON.stringify(categoryForm.value);message.value='分类已保存';await refresh()}}
 catch(e){if(valid(epoch,at))report(e)}finally{if(valid(epoch,at))busy.value=false}
}
function protectUnload(e:BeforeUnloadEvent){if(dirty.value||categoryDirty.value||busy.value||uploading.value){e.preventDefault();e.returnValue=''}}
onBeforeRouteLeave(()=>{if(dirty.value||categoryDirty.value||busy.value||uploading.value){error.value='请先保存或取消修改后离开';return false}return true})
watch(()=>[auth.user?.id,auth.identityEpoch],()=>{turn++;controller.abort();listController.abort();controller=new AbortController();listController=new AbortController();items.value=[];categories.value=[];loading.value=false;busy.value=false;uploading.value=false;error.value='';message.value='';if(!active.value){form.value=undefined;editing.value=undefined;baseline.value='';categoryBaseline.value='';categoryForm.value={id:'',name:'',sortOrder:0,enabled:true,version:0}}else void refresh()},{flush:'sync'})
onMounted(()=>{void refresh();window.addEventListener('beforeunload',protectUnload)})
onBeforeUnmount(()=>{alive=false;turn++;controller.abort();listController.abort();window.removeEventListener('beforeunload',protectUnload)})
</script>
<template>
 <section v-if="active" class="data-page inspiration-admin">
  <header class="data-heading"><div><p class="eyebrow">INSPIRATION LIBRARY</p><h1>灵感模板管理</h1><p>上传公共参考图、维护来源与风格分类。草稿仅管理员可见，发布后可带图进入创作。</p></div><button type="button" class="primary" :disabled="busy||uploading||dirty" @click="edit()">+ 新建模板</button></header>
  <p v-if="error" role="alert" class="data-error">{{error}}</p><p v-if="message" role="status" class="data-success">{{message}}</p>
  <InspirationCandidates :key="auth.identityEpoch" :categories="categories" :disabled="busy||uploading||dirty||categoryDirty" @published="refresh()" @busy="busy=$event"/>
  <div class="admin-template-layout">
   <section class="admin-template-main">
    <form class="data-toolbar" @submit.prevent="refresh()"><input v-model="q" aria-label="搜索公共模板" placeholder="搜索模板名称、标签"><select v-model="status" aria-label="模板发布状态" @change="refresh()"><option value="">全部状态</option><option value="published">已发布</option><option value="draft">草稿 / 已下架</option></select><button class="secondary-button" :disabled="busy||uploading||loading">搜索 / 刷新</button><span class="data-help">共 {{total}} 个模板</span></form>
    <section v-if="form" class="glass-panel admin-template-form" aria-label="编辑公共模板">
     <header class="data-heading"><h2>{{editing?'编辑模板':'新建公共模板'}}</h2><button class="text-button" type="button" :disabled="busy||uploading" @click="cancel">取消编辑</button></header>
     <fieldset :disabled="busy||uploading" class="template-fields">
      <label>模板名称<input v-model="form.name" aria-label="模板名称" maxlength="100" placeholder="例如：暖光烘焙静物构图"></label>
      <div class="template-two"><label>来源平台<select v-model="form.platform" aria-label="模板来源平台"><option value="xiaohongshu">小红书</option><option value="instagram">Instagram</option><option value="pinterest">Pinterest</option></select></label><label>风格分类<select v-model="form.categoryId" aria-label="模板风格分类"><option value="">选择分类</option><option v-for="c in categories.filter(c=>c.enabled||c.id===form?.categoryId)" :key="c.id" :value="c.id">{{c.name}}{{c.enabled?'':'（已停用）'}}</option></select></label></div>
      <label>风格标签<input v-model="form.tags" aria-label="模板风格标签" placeholder="自然光，暖色，静物"></label>
      <div v-if="editing?.images.length&&!form.assetIds.length" class="existing-template-images"><DisplayPreview decoding="async" loading="lazy" v-for="im in editing.images" :key="im.index" :src="previewUrl(im.url)" :alt="'当前模板第'+(im.index+1)+'张图'"/><p class="data-help">不选择新图片时保留当前公共图片，模板图片长期保存。</p></div>
      <label>{{editing?'替换模板图片（可选，选择后整组替换）':'上传模板图片（第一张用作封面）'}}</label><AssetPicker v-model="form.assetIds" :max-count="10" studio :disabled="busy" @busy="uploading=$event"/>
      <div class="template-two"><label>推荐排序<input v-model.number="form.sortOrder" type="number" aria-label="模板推荐排序" min="0" max="100000"></label><label class="template-check"><input v-model="form.featured" type="checkbox" aria-label="首页精选">设为首页精选</label></div>
      <label>来源链接（可选）<input v-model="form.sourceUrl" aria-label="模板来源链接" type="url" placeholder="原帖链接，仅作为来源标注"></label>
      <details><summary>原笔记文案（小红书完整文案可用于整篇创作）</summary><label>原标题<input v-model="form.title" aria-label="模板原笔记标题"></label><label>正文<textarea v-model="form.body" aria-label="模板原笔记正文" rows="6"/></label><label>话题<input v-model="form.topics" aria-label="模板原笔记话题" placeholder="烘焙，早餐，咖啡"></label></details>
     </fieldset>
     <div class="data-actions"><button type="button" class="secondary-button" :disabled="busy||uploading" @click="save('draft')">保存草稿</button><button type="button" class="primary" :disabled="busy||uploading" @click="save('published')">{{busy?'正在保存…':'发布模板'}}</button></div>
    </section>
    <p v-if="loading" role="status" class="data-help">正在读取公共模板…</p>
    <div v-if="items.length" class="admin-template-grid"><article v-for="item in items" :key="item.id" class="glass-panel admin-template-card"><DisplayPreview decoding="async" v-if="item.images?.[0]" :src="previewUrl(item.images[0].url)" :alt="item.name" loading="lazy"/><div><span class="template-status">{{item.status==='published'?'已发布':'草稿'}}{{item.featured?' · 首页精选':''}}</span><h3>{{item.name}}</h3><p>{{categories.find(c=>c.id===item.categoryId)?.name||'未分类'}} · {{item.platform}} · v{{item.version}}</p><div class="data-actions"><button class="secondary-button" :disabled="busy||uploading||dirty" @click="edit(item)">编辑</button><button class="text-button" :disabled="busy||uploading||dirty" @click="changeStatus(item,item.status==='published'?'draft':'published')">{{item.status==='published'?'下架':'发布'}}</button><button class="text-button" :disabled="busy||uploading||dirty" @click="remove(item)">{{deleteId===item.id?'确认移除':'移除'}}</button></div></div></article></div>
    <p v-else-if="!loading" class="admin-empty">还没有公共模板。新建并发布后，用户模板墙和首页会展示真实封面。</p><button v-if="nextOffset!==null" class="secondary-button" :disabled="loading||busy" @click="refresh(true)">加载更多模板</button>
   </section>
   <aside class="glass-panel template-categories"><h2>商品类目管理</h2><p class="data-help">模板和热门标题共用一级类目。点击类目调整展示顺序和启用状态，二级类目规则在提示词引擎中维护。</p><button v-for="c in categories" :key="c.id" type="button" class="category-row" :disabled="busy" @click="editCategory(c)"><span>{{c.name}}</span><small>{{c.enabled?'启用':'停用'}} · {{c.sortOrder}}</small></button><form v-if="categoryForm.id" @submit.prevent="saveCategory"><h3>{{categoryForm.name}}</h3><label>排序<input v-model.number="categoryForm.sortOrder" type="number" aria-label="分类排序" min="0" max="100000" :disabled="busy"></label><label class="template-check"><input v-model="categoryForm.enabled" type="checkbox" :disabled="busy">启用分类</label><div class="data-actions"><button class="secondary-button" :disabled="busy||!categoryForm.name.trim()">保存分类</button><button v-if="categoryForm.id" class="text-button" type="button" :disabled="busy" @click="editCategory()">取消</button></div></form></aside>
  </div>
 </section>
</template>
<style scoped>
.inspiration-admin{max-width:1500px;margin:auto}.admin-template-layout{display:grid;grid-template-columns:minmax(0,1fr) 280px;gap:24px;align-items:start}.admin-template-main{min-width:0}.admin-template-main .data-toolbar{flex-wrap:wrap}.admin-template-main .data-toolbar>input{flex:1;min-width:180px}.admin-template-form{padding:24px;margin:18px 0 26px}.admin-template-form h2{font-size:18px;margin:0}.template-fields{border:0;padding:0;min-width:0;display:grid;gap:16px}.template-fields label,.template-categories label{display:grid;gap:7px;font-size:13px;color:var(--lg-secondary)}.template-fields input,.template-fields select,.template-fields textarea,.template-categories input{box-sizing:border-box;width:100%;border:1px solid var(--lg-line);border-radius:8px;background:var(--lg-field);padding:10px 12px;font:inherit;color:var(--lg-text)}.template-two{display:grid;grid-template-columns:1fr 1fr;gap:16px}.template-check{display:flex!important;align-items:center;gap:8px!important}.template-check input{width:auto!important}.template-fields details{border-top:1px solid var(--lg-line);padding:14px 0}.template-fields details>label{margin-top:12px}.template-fields summary{cursor:pointer;font-size:13px}.existing-template-images{display:flex;gap:9px;flex-wrap:wrap}.existing-template-images img{width:85px;height:105px;object-fit:cover;border-radius:7px}.existing-template-images p{width:100%;margin:0}.admin-template-form>.data-actions{margin-top:20px}.admin-template-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:15px}.admin-template-card{display:flex;overflow:hidden;padding:12px;gap:14px;min-width:0}.admin-template-card>img{width:100px;height:130px;border-radius:8px;object-fit:cover}.admin-template-card>div{min-width:0;flex:1}.admin-template-card h3{font-size:14px;margin:7px 0;overflow-wrap:anywhere}.admin-template-card p{font-size:11px;color:var(--lg-muted);overflow-wrap:anywhere}.template-status{font-size:10px;color:var(--lg-accent);background:var(--lg-tint);border-radius:4px;padding:3px 6px}.admin-template-card .data-actions{gap:6px;flex-wrap:wrap}.admin-template-card button{font-size:11px}.template-categories{padding:22px}.template-categories h2{font-size:17px;margin:0 0 12px}.template-categories h3{font-size:14px;margin:18px 0 13px}.template-categories form{display:grid;gap:12px;border-top:1px solid var(--lg-line);margin-top:16px}.category-row{border:0;background:transparent;border-bottom:1px solid var(--lg-line);padding:10px 0;width:100%;display:flex;justify-content:space-between;gap:10px;text-align:left;font:inherit;font-size:12px;color:var(--lg-secondary);cursor:pointer}.category-row small{font-size:10px;color:var(--lg-muted);white-space:nowrap}.admin-empty{padding:42px 20px;text-align:center;color:var(--lg-muted);border:1px dashed var(--lg-line);border-radius:14px;font-size:13px}@media(max-width:1100px){.admin-template-grid{grid-template-columns:1fr}.admin-template-layout{grid-template-columns:minmax(0,1fr) 240px}}@media(max-width:800px){.admin-template-layout{grid-template-columns:1fr}.template-two{grid-template-columns:1fr}.admin-template-form{padding:18px}}
</style>

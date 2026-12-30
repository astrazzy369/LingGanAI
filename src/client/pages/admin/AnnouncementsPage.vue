<script setup lang="ts">
import {discardChanges} from '../../services/decision'
import {computed,onBeforeUnmount,ref} from 'vue'
import {useRoute} from 'vue-router'
import {api} from '../../services/auth'
import {useAuthStore} from '../../stores/auth'
import {date} from '../../services/admin'
import {noticeKinds,listAnnouncements,validAction,publicVersionPattern,homeChanged,type ManagedNotice,type Feed,type Placement} from '../../services/announcements'
import PublicationDialog from '../../components/PublicationDialog.vue'
const auth=useAuthStore(),items=ref<ManagedNotice[]>([]),offset=ref(0),next=ref<number|null>(null)
const feeds={all:'全部内容',notices:'公告中心',updates:'更新日志',popups:'首页弹窗'}
const feed=ref<Feed>(useRoute().query.feed==='updates'?'updates':'all')
const options={inline:'仅列表',both:'列表和首页弹窗',only:'仅首页弹窗'}
const actions=[{key:'links',name:'超链接',max:8},{key:'buttons',name:'按钮',max:3}] as const
function form(row?:ManagedNotice){
 return {title:row?.title??'',body:row?.body??'',pinned:!!row?.pinned,release:row?.release??'',
  category:row?.category??(feed.value==='updates'?'update':'notice') as ManagedNotice['category'],
  placement:row?.placement??(feed.value==='popups'?'only':'inline') as Placement,
  image:row?.image??'',links:row?.links?.map(a=>({...a}))??[],buttons:row?.buttons?.map(a=>({...a}))??[]}
}
const draft=ref(form()),editing=ref<ManagedNotice>(),busy=ref(false),problem=ref(''),notice=ref('')
const preview=ref<InstanceType<typeof PublicationDialog>>()
const controller=new AbortController()
onBeforeUnmount(()=>controller.abort())
const warning=computed(()=>{
 const d=draft.value
 if(d.category==='update'&&d.release&&!publicVersionPattern.test(d.release))return '更新版本号请使用 V0.1.0 格式'
 if([...d.links,...d.buttons].some(a=>!a.label.trim()||!validAction(a.url)))return '请填写链接或按钮名称，地址可用 /app/images 等站内路径或 HTTPS 网址'
 return ''
})
const disabled=computed(()=>!!warning.value||!draft.value.title.trim()||!draft.value.body.trim())
async function load(start=0){
 busy.value=true;problem.value=''
 try{
  const page=await listAnnouncements<ManagedNotice>(true,start,controller.signal,feed.value)
  items.value=page.items;next.value=page.nextOffset;offset.value=start
 }catch(e){problem.value=(e as Error).message}finally{busy.value=false}
}
async function select(row?:ManagedNotice,tab?:Feed){
 if(JSON.stringify(form(editing.value))!==JSON.stringify(draft.value)&&!await discardChanges('切换后，当前编辑的公告内容将丢失。'))return
 if(tab)feed.value=tab
 draft.value=form(row);editing.value=row;notice.value=problem.value=''
 if(tab)void load()
}
async function picture(e:Event){
 const input=e.target as HTMLInputElement,file=input.files?.[0]
 input.value=''
 if(!file)return
 busy.value=true;problem.value=''
 try{
  if(!['image/png','image/jpeg','image/webp'].includes(file.type)||file.size>3*1024*1024)throw new Error('请选择 3 MB 以内的 JPG、PNG 或 WebP 图片')
  const data=await new Promise<string>((ok,no)=>{const r=new FileReader();r.onload=()=>ok(String(r.result));r.onerror=()=>no(new Error('无法读取图片'));r.readAsDataURL(file)})
  const img=new Image();img.src=data;await img.decode()
  if(img.naturalWidth*img.naturalHeight>24000000)throw new Error('图片不能超过 2400 万像素')
  draft.value.image=data
 }catch(e){problem.value=(e as Error).message}finally{busy.value=false}
}
async function save(published:boolean){
 if(busy.value||disabled.value)return
 const row=editing.value,d=draft.value
 busy.value=true;problem.value=notice.value=''
 try{
  await api('/admin/announcements'+(row?'/'+row.id:''),{method:row?'PATCH':'POST',csrf:auth.csrfToken,signal:controller.signal,
    body:{...d,image:d.image.startsWith('data:')?d.image:d.image?undefined:null,published,...(row?{expectedVersion:row.version}:{})}})
  notice.value=published?'内容已发布到首页':row?.publishedAt?'已下架并保存为草稿':'草稿已保存，仅管理员可见'
  if(published||row?.publishedAt)homeChanged()
  editing.value=undefined;draft.value=form();await load()
 }catch(e){problem.value=(e as Error).message}finally{busy.value=false}
}
void load()
</script>
<template>
 <section class="admin-section glass-panel">
  <h2>首页公告与更新</h2>
  <p>公告与使用指南进入公告中心，更新日志单独展示。可同时弹出，或只发布首页弹窗。</p>
  <div class="options filters"><button v-for="(name,key) in feeds" :key="key" class="secondary-button" :disabled="busy" :aria-pressed="feed===key" @click="select(undefined,key)">{{name}}</button></div>
  <p v-if="problem" class="data-error" role="alert">{{problem}} <button :disabled="busy" @click="load(offset)">重新读取</button></p>
  <p v-if="notice" class="data-success" role="status">{{notice}}</p>
  <div class="columns">
   <form class="editor" @submit.prevent="save(true)">
    <header><h3>{{editing?'编辑':'新建'}}{{draft.placement==='only'?'首页弹窗':noticeKinds[draft.category]}}</h3>
     <button class="secondary-button" type="button" :disabled="busy" @click="select()">＋ 新建</button></header>
    <fieldset :disabled="busy">
     <div class="options">
      <select v-model="draft.category" aria-label="公告类型"><option v-for="(name,key) in noticeKinds" :key="key" :value="key">{{name}}</option></select>
      <select v-model="draft.placement" aria-label="展示方式"><option v-for="(name,key) in options" :key="key" :value="key">{{name}}</option></select>
      <label><input type="checkbox" v-model="draft.pinned"> 置顶</label></div>
     <small v-if="draft.placement!=='inline'">登录用户进入首页时弹出，置顶优先，最多轮播前 20 条。用户可选今天不再显示。</small>
     <label v-if="draft.category==='update'">更新版本号（选填）<input type="text" v-model.trim="draft.release" maxlength="24" placeholder="V0.1.0"></label>
     <label>标题<input type="text" v-model="draft.title" required maxlength="100" placeholder="例如，图片生成已支持整组模板"></label>
     <label>正文<textarea v-model="draft.body" rows="6" maxlength="12000" required placeholder="填写更新内容、操作说明或服务通知，支持换行"></textarea></label>
     <small>{{draft.body.length}} / 12000</small>
     <div class="image-tools">
      <img v-if="draft.image" :src="draft.image" alt="封面预览">
      <div class="options"><label class="secondary-button">{{draft.image?'更换图片':'＋ 添加图片'}}<input type="file" hidden aria-label="上传封面" accept="image/jpeg,image/png,image/webp" @change="picture"></label>
       <button v-if="draft.image" type="button" class="text-button" @click="draft.image=''">移除图片</button>
       <small>建议横图，JPG / PNG / WebP，最大 3 MB</small></div>
     </div>
     <div v-for="a in actions" :key="a.key">
      <div class="options"><button type="button" class="secondary-button" :disabled="draft[a.key].length>=a.max" @click="draft[a.key].push({label:'',url:''})">＋ 添加{{a.name}}</button><small>{{draft[a.key].length}} / {{a.max}}</small></div>
      <div v-for="(item,i) in draft[a.key]" :key="i" class="link-item">
       <input type="text" v-model="item.label" :aria-label="a.name+'名称 '+(i+1)" maxlength="60" placeholder="显示文字">
       <input type="text" v-model.trim="item.url" :aria-label="a.name+'地址 '+(i+1)" maxlength="2048" placeholder="https://… 或 /app/images">
       <button type="button" class="text-button" @click="draft[a.key].splice(i,1)">移除</button>
      </div>
     </div>
     <p v-if="warning" class="data-error">{{warning}}</p>
     <div class="options"><button type="button" class="secondary-button" :disabled="disabled" @click="preview?.open()">预览效果</button>
      <button type="button" class="secondary-button" :disabled="disabled" @click="save(false)">{{editing?.publishedAt?'下架并保存草稿':'保存草稿'}}</button>
      <button type="submit" class="primary" :disabled="disabled">{{editing?.publishedAt?'更新已发布内容':'发布到首页'}}</button>
     </div>
    </fieldset>
   </form>
   <div><header><h3>{{feeds[feed]}}</h3><button class="secondary-button" :disabled="busy" @click="load(offset)">刷新</button></header>
    <p v-if="!items.length">{{busy?'正在读取…':'暂无内容'}}</p>
    <button class="row" v-for="row in items" :key="row.id" :class="{active:editing?.id===row.id}" :disabled="busy" @click="select(row)">
     <strong>{{row.title}}</strong><small>{{row.pinned?'置顶 · ':''}}{{row.release||noticeKinds[row.category]}} · {{options[row.placement||'inline']}} · {{date(row.updatedAt)}}</small>
     <span :class="{online:row.publishedAt}">{{row.publishedAt?'已发布':'草稿'}} ›</span>
    </button>
    <div class="options" v-if="offset||next"><button class="secondary-button" :disabled="busy||!offset" @click="load(offset-20)">上一页</button><button class="secondary-button" :disabled="busy||next===null" @click="load(next!)">下一页</button></div>
   </div>
  </div>
  <PublicationDialog ref="preview" :items="[draft]" preview/>
 </section>
</template>
<style scoped>
.filters{margin-top:18px}.filters [aria-pressed=true]{background:var(--lg-tint);border-color:var(--lg-accent);color:var(--lg-accent)}
.image-tools{padding:14px;border:1px dashed var(--lg-line);border-radius:12px}
.image-tools img{display:block;width:100%;max-height:200px;object-fit:contain;margin-bottom:12px}
.image-tools label{cursor:pointer}
.link-item{display:grid;gap:9px;grid-template-columns:minmax(0,1fr) minmax(0,1.6fr) auto;align-items:center}
.link-item input{min-width:0}
@media(max-width:520px){.link-item{grid-template-columns:1fr;gap:0}}

.columns .primary{min-height:42px;height:auto;width:auto;padding:10px 18px;font-size:14px;font-weight:600;border-radius:10px;background:var(--lg-accent-fill);box-shadow:none}
.columns .primary:disabled{opacity:.5}
.columns input[type=checkbox]{accent-color:var(--lg-accent)}
.columns{display:grid;grid-template-columns:1.15fr 1fr;gap:28px;margin-top:22px}
.columns>*{min-width:0}
header,.options{display:flex;align-items:center;gap:14px;flex-wrap:wrap}
header{justify-content:space-between;margin-bottom:16px}
fieldset{min-width:0;display:grid;gap:14px;padding:0;border:0;margin:0}
select,input[type=text],textarea{padding:11px 12px;box-sizing:border-box;border:1px solid var(--lg-line);border-radius:9px;background:var(--lg-field);font:inherit;color:inherit}
input[type=text],textarea{display:block;margin-top:8px;width:100%;resize:vertical;line-height:1.7}
small{color:var(--lg-muted);font-size:12px}
.row{display:grid;grid-template-columns:1fr auto;align-items:center;gap:7px 14px;padding:16px;width:100%;text-align:left;background:var(--lg-surface);border:1px solid var(--lg-line);border-radius:12px;cursor:pointer;color:var(--lg-text);margin-bottom:10px;overflow-wrap:anywhere}
.row:hover,.row.active{border-color:var(--lg-accent);background:var(--lg-surface)}
.row span{grid-area:1/2/3/3;color:var(--lg-muted);font-size:13px}
.row .online{color:var(--lg-accent)}
@media(max-width:850px){.columns{grid-template-columns:1fr}}
</style>
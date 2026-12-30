<script setup lang="ts">
import {computed,ref,watch} from 'vue'
import {useAdmin} from '../../services/admin'
import {useHotTitles,type ManagedTitle} from '../../services/hot-titles'
import AdminState from './AdminState.vue'
const {items,categories,q,sort,category,page,total,size,loading,issue,path,refresh}=useHotTitles(true)
const {busy,error,message,action,mutate}=useAdmin()
const text=ref(''),target=ref(''),editing=ref<ManagedTitle>()
const lines=computed(()=>text.value.split(/\r?\n/).map(s=>s.trim()).filter(Boolean))
const popular=computed(()=>[...categories.value].sort((a,b)=>(b.people! - a.people!)||(b.favorites! - a.favorites!)))
watch(categories,list=>{if(!target.value)target.value=list.find(c=>c.enabled)?.id??''})
function filterCategory(id:string){
 category.value=category.value===id?'':id
 if(category.value&&!editing.value&&!text.value&&categories.value.find(c=>c.id===id)?.enabled)target.value=id
}
function edit(row?:ManagedTitle){
 editing.value=row;text.value=row?.title??'';target.value=row?.categoryId||category.value||categories.value.find(c=>c.enabled)?.id||''
 error.value=message.value=''
 if(row)document.getElementById('title-write')?.focus()
}
function save(published:boolean,row?:ManagedTitle){
 const item=row??editing.value,titles=row?[row.title]:lines.value,categoryId=row?.categoryId??target.value
 if(busy.value||!categoryId||!titles.length)return
 void action(async()=>{
  const result=await mutate<{saved:number}>(path+(item?'/'+item.id:''),{categoryId,titles,published,expectedVersion:item?.version},item?'PUT':'POST')
  if(!row)edit()
  message.value=(published?'已上架 ':'已下架 ')+result.saved+' 条'+(titles.length>result.saved?'，跳过重复标题 '+(titles.length-result.saved)+' 条':'')
  if(!row){category.value=categoryId;q.value='';page.value=1;sort.value='latest'}
  await refresh()
 },'')
}
const invalid=computed(()=>!target.value||lines.value.length<1||lines.value.length>(editing.value?1:50)||lines.value.some(t=>Array.from(t).length>120))
</script>
<template>
 <div class="data-page titles-admin">
  <header class="data-heading"><div><h1>热门标题管理</h1><p>维护笔记创作中的标题库，按收藏反馈补充选题。</p></div><RouterLink class="secondary-button" to="/admin/inspiration-templates">管理共用类目 →</RouterLink></header>
  <section class="glass-panel admin-section">
   <h2>类目收藏偏好</h2><p class="data-help">按收藏人数排序。同一账号在一个类目只计一人，收藏数按不同标题累计，含已下架标题。</p>
   <div class="signals"><button v-for="c in popular" :key="c.id" :aria-pressed="category===c.id" @click="filterCategory(c.id)"><strong>{{c.name}}{{c.enabled?'':'（停用）'}}</strong><b>{{c.people}} <small>人收藏</small></b><small>{{c.favorites}} 次收藏 · {{c.titles}} 条标题</small></button></div>
  </section>
  <div class="admin-columns">
   <section class="glass-panel admin-section editor">
    <h2>{{editing?'编辑标题':'批量添加标题'}}</h2>
    <fieldset :disabled="busy">
     <label>风格类目<select v-model="target"><option v-for="c in categories" :key="c.id" :value="c.id" :disabled="!c.enabled">{{c.name}}</option></select></label>
     <label>标题内容<textarea id="title-write" v-model="text" :rows="editing?4:10" :placeholder="editing?'输入标题':'在这里粘贴平台热门标题，每行一条'"/></label>
     <small>{{lines.length}} / {{editing?1:50}} 条 · 每条最多 120 字</small>
     <p class="data-help">{{editing?'修改后保留原收藏记录。':'同名标题自动跳过，确认上架后用户即可查看。'}}</p>
     <button class="primary" :disabled="invalid" @click="save(true)">{{editing?'保存并上架':'批量上架'}}</button>
     <button v-if="editing||text.trim()" class="secondary-button" @click="edit()">{{editing?'取消编辑':'清空输入'}}</button>
    </fieldset>
    <AdminState :error="error" :message="message" @retry="refresh"/>
   </section>
   <section class="glass-panel admin-section">
    <h2>标题列表 · {{total}}</h2>
    <div class="tools"><input v-model="q" type="search" placeholder="搜索标题" aria-label="搜索标题" maxlength="120"><select v-model="category" aria-label="筛选类目"><option value="">全部类目</option><option v-for="c in categories" :key="c.id" :value="c.id">{{c.name}}</option></select>
    <select v-model="sort" aria-label="标题排序"><option value="latest">最新添加</option><option value="popular">收藏最多</option><option value="recent">最近被收藏</option></select></div>
    <AdminState :error="issue" :loading="loading" @retry="refresh"/>
    <div v-if="!items.length&&!loading&&!issue" class="empty">{{category||q?'未找到符合条件的标题':'还没有标题，请在左侧选择类目并批量上架。'}}</div>
    <article v-for="row in items" :key="row.id">
     <div><strong>{{row.title}}</strong><small>{{row.category}} · {{!row.enabled?'类目停用':row.published?'已上架':'已下架'}} · {{row.favorites}} 人收藏 <template v-if="row.lastFavorite"> · 最近收藏 {{new Date(row.lastFavorite).toLocaleString('zh-CN')}}</template></small></div>
     <button class="text-button" :disabled="busy||!!text.trim()" @click="edit(row)">编辑</button>
     <button class="secondary-button" :disabled="busy||!!editing||(!row.enabled&&!row.published)" @click="save(!row.published,row)">{{row.published?'下架':'上架'}}</button>
    </article>
    <div v-if="total>size" class="tools"><button class="secondary-button" :disabled="page===1||loading" @click="page--">上一页</button>{{page}} / {{Math.ceil(total/size)}}<button class="secondary-button" :disabled="page*size>=total||loading" @click="page++">下一页</button></div>
   </section>
  </div>
 </div>
</template>
<style scoped>
.titles-admin{display:grid;gap:18px;align-content:start}
h2{font-size:17px;margin:0 0 12px}
.admin-section{padding:20px;min-width:0;margin:0}
.signals{display:grid;grid-template-columns:repeat(auto-fit,minmax(130px,1fr));gap:10px;margin-top:14px}
.signals button{display:grid;gap:7px;text-align:left;border-radius:11px;border:1px solid var(--lg-line);background:var(--lg-field);color:var(--lg-text);padding:12px}
.signals button[aria-pressed=true]{background:var(--lg-tint);border-color:var(--lg-accent)}
.signals b{font-size:22px;color:var(--lg-accent)}
small{color:var(--lg-muted);font-weight:400;font-size:12px}
.admin-columns{display:grid;grid-template-columns:minmax(260px,30%) minmax(0,1fr);align-items:start;gap:18px}
fieldset,label{display:grid;gap:10px;border:0;min-width:0;padding:0;margin:0;font-size:13px}
select,input,textarea{border:1px solid var(--lg-line);background:var(--lg-field);border-radius:8px;padding:9px;font:inherit;min-width:0}
textarea{resize:vertical;line-height:1.7}
.tools,article{display:flex;align-items:center;gap:10px;font-size:13px;flex-wrap:wrap}
.tools{margin:12px 0}.tools input{flex:1}
article{border-bottom:1px solid var(--lg-line);padding:15px 0}
article div{display:grid;gap:7px;flex:1;min-width:155px;overflow-wrap:anywhere}
article strong{font-size:14px}
.empty{text-align:center;color:var(--lg-muted);padding:60px 0;font-size:14px}
@media(max-width:1000px){.admin-columns{grid-template-columns:1fr}}
</style>

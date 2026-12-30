<script setup lang="ts">
import {ref,watch} from 'vue'
import {useHotTitles,type HotTitle} from '../services/hot-titles'
import HotTitlePublisher from './HotTitlePublisher.vue'
import {useAuthStore} from '../stores/auth'
import CopyActionIcon from './CopyActionIcon.vue'
const props=defineProps<{selected?:string;disabled:boolean;favoriteRevision?:number}>()
const emit=defineEmits<{select:[title:HotTitle];removed:[title:HotTitle]}>()
const {privateTab,canMaintain,items,categories,q,sort,category,favorites,page,total,size,loading,issue,pending,toggle,refresh}=useHotTitles()
watch(()=>props.favoriteRevision,()=>{if(privateTab.value)void refresh()})
async function changeFavorite(item:HotTitle){
 await toggle(item)
 if(item.privateTitle&&!issue.value)emit('removed',item)
}
const auth=useAuthStore(),publishing=ref(false),published=ref('')
watch(()=>auth.identityEpoch,()=>{publishing.value=false;published.value=''},{flush:'sync'})
function afterPublish(count:number){
 publishing.value=false
 published.value='已上架 '+count+' 条热门标题'
 const reset=!!(category.value||q.value||favorites.value||page.value!==1||sort.value!=='latest')
 category.value=q.value=''
 privateTab.value=false
 favorites.value=false
 page.value=1
 sort.value='latest'
 if(!reset)void refresh()
}
const copied=ref(''),list=ref<HTMLElement>()
watch([page,q,sort,category,favorites],()=>{if(list.value)list.value.scrollTop=0})
async function copy(item:HotTitle){
 try{await navigator.clipboard.writeText(item.title);copied.value=item.id;setTimeout(()=>{if(copied.value===item.id)copied.value=''},1800)}
 catch{issue.value='复制失败，请手动选择标题文字复制'}
}
</script>
<template>
 <div class="hot-library">
  <div class="title-library-header">
   <h2>热门标题库</h2>
   <button v-if="canMaintain||auth.user?.role==='admin'" type="button" class="add-title" @click="publishing=true">＋ 添加热门标题</button>
  </div>
  <HotTitlePublisher v-if="publishing&&(canMaintain||auth.user?.role==='admin')" :categories="categories" :initial-category="category" @saved="afterPublish" @close="publishing=false"/>
  <small role="status" v-if="published">{{published}}</small>
  <nav><button :aria-pressed="!favorites&&!privateTab" @click="privateTab=false;favorites=false">全部标题</button><button :aria-pressed="favorites&&!privateTab" @click="privateTab=false;favorites=true">我的收藏</button><button :aria-pressed="privateTab" @click="privateTab=true;favorites=false">裂变收藏</button><small>{{total}} 条</small></nav>
  <div class="filters" aria-label="标题类目"><button :aria-pressed="!category" @click="category=''">全部</button><button v-for="c in categories" :key="c.id" :aria-pressed="category===c.id" @click="category=c.id">{{c.name}}</button></div>
  <div class="tools"><input v-model="q" type="search" aria-label="搜索热门标题" maxlength="120" placeholder="搜索标题关键词"><select v-if="!privateTab" v-model="sort" aria-label="标题排序"><option value="latest">{{favorites?'最近收藏':'最新上架'}}</option><option value="popular">收藏最多</option></select></div>
  <p v-if="issue" role="alert" class="data-error">{{issue}} <button class="text-button" @click="refresh">重试</button></p>
  <div ref="list" class="title-list" :aria-busy="loading">
   <article v-for="item in items" :key="item.id" :class="{chosen:selected===item.id}">
    <button class="choose" :disabled="disabled||loading" :aria-pressed="selected===item.id" @click="emit('select',item)"><span>{{item.category}}</span><strong>{{item.title}}</strong></button>
    <footer>
     <button class="like" :disabled="!!pending||loading" :aria-pressed="!!item.favorite" :aria-label="(item.favorite?'取消收藏':'收藏')+item.title" @click="changeFavorite(item)"><svg viewBox="0 0 24 24"><path d="M12 21 3.4 12.5C-2 6 6-1 12 5.5 18-1 26 6 20.6 12.5Z"/></svg>{{item.privateTitle?'取消收藏':item.favorites||'收藏'}}</button>
     <button @click="copy(item)"><CopyActionIcon name="copy"/>{{copied===item.id?'已复制':'复制'}}</button>
     <button class="use" :disabled="disabled||loading" @click="emit('select',item)">{{selected===item.id?'取消选择':'用此标题 →'}}</button>
    </footer>
   </article>
   <div v-if="!items.length&&!issue" class="empty"><strong>{{loading?'正在读取标题…':q||category?'没有匹配的标题':favorites||privateTab?'还没有收藏标题':'暂无上架标题'}}</strong><p v-if="!loading">{{q||category?'试试其他关键词或类目':favorites?'点标题下方的爱心，收藏喜欢的标题。':'管理员上架后，标题会显示在这里。'}}</p></div>
  </div>
  <div v-if="total>size" class="pager"><button :disabled="loading||page===1" @click="page--">上一页</button>{{page}} / {{Math.ceil(total/size)}}<button :disabled="loading||page*size>=total" @click="page++">下一页</button></div>
 </div>
</template>
<style scoped>
.hot-library{--accent:var(--lg-accent);display:flex;flex-direction:column;min-height:0;flex:1;color:var(--lg-text);font-size:13px;gap:12px}
.hot-library button{color:inherit;font:inherit;background:none;border:none;padding:0;cursor:pointer}
.hot-library button:disabled{cursor:default}
.title-library-header{display:flex;align-items:center;flex-wrap:wrap;gap:8px;justify-content:space-between}
.title-library-header h2{margin:0;font-size:16px}
.hot-library .add-title{color:var(--lg-inverse);background:var(--accent);padding:8px 12px;border-radius:7px;font-weight:600}
nav{flex-wrap:wrap}
nav,.tools,footer,.pager,.filters{display:flex;align-items:center;gap:8px}
nav{gap:22px;border-bottom:1px solid var(--lg-line)}
nav button{padding:0 0 11px!important;border-bottom:2px solid transparent!important;font-weight:600!important}
nav button[aria-pressed=true]{color:var(--accent);border-color:var(--accent)!important}
nav small{margin-left:auto;padding-bottom:10px;color:var(--lg-muted)}
.filters{flex-wrap:wrap;gap:6px;max-height:115px;overflow:auto;scrollbar-width:thin;flex-shrink:0}
.filters button,.pager button{padding:5px 9px;border:1px solid var(--lg-line);border-radius:7px;font-size:12px}
.filters button[aria-pressed=true]{background:var(--lg-action);color:var(--lg-inverse);border-color:var(--lg-action)}
.tools input,.tools select{min-width:0;height:34px;border:1px solid var(--lg-line);background:var(--lg-field);color:var(--lg-text);border-radius:7px;font-size:12px;padding:0 9px}
.tools input{flex:1}.tools select{width:auto}
.title-list{display:grid;grid-template-columns:repeat(auto-fill,minmax(min(100%,267px),1fr));align-content:start;gap:10px;overflow:auto;min-height:0;scrollbar-width:thin;padding:1px 4px 4px 0}
article{display:flex;flex-direction:column;padding:13px 14px 10px;border:1px solid var(--lg-line);border-radius:12px;background:var(--lg-surface)}
article:hover{border-color:var(--lg-edge);box-shadow:0 3px 9px #36274509}
article.chosen{border-color:var(--accent);background:var(--lg-surface);box-shadow:inset 0 0 0 .5px var(--accent)}
.choose{text-align:left;flex:1;display:flex;flex-direction:column;align-items:start;gap:7px}
.choose span{font-size:11px;color:var(--lg-secondary);background:var(--lg-raised);border-radius:5px;padding:3px 7px}
.choose strong{font-size:15px;line-height:1.55;font-weight:600;overflow-wrap:anywhere;user-select:text}
footer{margin-top:10px;color:var(--lg-secondary);font-size:12px;gap:14px;flex-wrap:wrap}
footer button{display:flex;gap:5px;align-items:center;min-height:28px}
footer :deep(svg){width:15px;height:15px;stroke:currentColor;stroke-width:1.65;fill:none}
.like[aria-pressed=true],footer button:hover{color:var(--accent)}
.like[aria-pressed=true] svg{fill:currentColor}
footer .use{margin-left:auto;color:var(--accent);font-weight:600;background:var(--lg-tint);padding:0 9px;border-radius:6px}
.chosen .use,.use:hover{background:var(--accent);color:var(--lg-inverse)}
.empty{grid-column:1/-1;text-align:center;color:var(--lg-muted);padding:62px 0}
.empty strong{font-size:16px;color:var(--lg-text)}
.pager{justify-content:center;font-size:12px}.pager button:disabled{opacity:.45}
@media(max-width:1180px){.title-list{max-height:60vh}}
</style>

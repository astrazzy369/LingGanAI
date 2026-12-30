<script setup lang="ts">
import { computed,ref } from 'vue'
import PageHeader from '../components/PageHeader.vue'
import ResourceState from '../components/ResourceState.vue'
import NoteCover from '../components/NoteCover.vue'
import { useResource } from '../composables/resource'
import { selectionApi } from '../services/api'
import { useSelectionStore } from '../stores/selection'
import type { SavedNote } from '../types'
const resource=useResource(signal=>selectionApi.saved(signal)),store=useSelectionStore(),folder=ref(''),search=ref(''),busy=ref('')
const folders=computed(()=>[...new Set(resource.data.value?.map(x=>x.folder_name).filter(Boolean)??[])])
const items=computed(()=>resource.data.value?.filter(x=>(!folder.value||x.folder_name===folder.value)&&(!search.value||(x.title+x.note).includes(search.value)))??[])
async function remove(n:SavedNote){busy.value=n.id;try{await selectionApi.removeSaved(n.id);await resource.reload();store.notify('已取消收藏')}catch(e){store.notify((e as Error).message,true)}finally{busy.value=''}}
</script>
<template><section class="xhs-module"><PageHeader title="我的收藏" description="把一闪而过的灵感，变成可以继续研究的选品线索。"><RouterLink class="xr-button" to="/app/tools/xhs-selection/products">查看候选商品 →</RouterLink></PageHeader><div class="xr-private-note">◈ 当前用户私有空间 · 收藏、分类和备注保存在本地 D1</div><section class="xr-panel"><form class="xr-filters" @submit.prevent><label>收藏分类<select v-model="folder" aria-label="收藏分类"><option value="">全部分类</option><option v-for="f in folders" :key="f" :value="f">{{f}}</option></select></label><label class="xr-search-label">搜索收藏<input v-model="search" aria-label="搜索收藏" placeholder="搜索标题或备注"></label><span>{{items.length}} 篇已收藏</span></form></section><ResourceState :loading="resource.loading.value" :error="resource.error.value" :empty="!items.length" message="还没有留下灵感" @retry="resource.reload"/><div v-if="!resource.loading.value" class="xr-saved-grid"><article v-for="n in items" :key="n.id" class="xr-panel xr-saved-card"><NoteCover :url="n.cover_url" :title="n.title" :sample="n.sample"/><div class="xr-saved-content"><span class="xr-tag">{{n.folder_name||'未分类'}}</span><h2><RouterLink :to="'/app/tools/xhs-selection/notes/'+n.note_id">{{n.title}}</RouterLink></h2><p>{{n.author_name}} · {{n.sample?'SAMPLE 样例来源':'REDFOX 榜单来源'}}</p><div class="xr-saved-note">{{n.note||'还没有备注，打开详情补充选品想法。'}}</div><div class="xr-card-actions"><RouterLink class="xr-button" :to="'/app/tools/xhs-selection/notes/'+n.note_id">编辑备注 ↗</RouterLink><button class="xr-text-button" :disabled="busy===n.id" @click="remove(n)">取消收藏</button></div></div></article></div></section></template>

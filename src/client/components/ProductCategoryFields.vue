<script setup lang="ts">
import {computed} from 'vue'
import {categories} from '../../shared/product-creation'
import {matchSubject} from '../../shared/shot-settings'
const model=defineModel<string>()
const current=computed(()=>matchSubject(model.value||''))
function changeParent(event:Event){model.value=(event.target as HTMLSelectElement).value}
function changeChild(event:Event){
 model.value=[current.value?.category,(event.target as HTMLSelectElement).value].filter(Boolean).join(' / ')
}
</script>
<template>
 <div class="category-fields">
  <select aria-label="商品一级类目" :value="current?.category||''" @change="changeParent">
   <option value="">请选择一级类目</option>
   <option v-for="name in Object.keys(categories)" :key="name">{{name}}</option>
  </select>
  <select v-if="current" aria-label="商品二级类目" :value="current.item" @change="changeChild">
   <option value="">全类通用</option>
   <option v-for="item in categories[current.category]" :key="item">{{item}}</option>
  </select>
  <small v-else-if="model">原分类 · {{model}}</small>
 </div>
</template>
<style scoped>
.category-fields{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(135px,100%),1fr));gap:8px}
.category-fields select{min-width:0;width:100%;color:var(--lg-text);background:var(--lg-field);border:1px solid var(--lg-line);padding:9px;border-radius:8px}
</style>

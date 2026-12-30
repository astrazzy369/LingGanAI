<script setup lang="ts">
import {ref,computed,onMounted,onBeforeUnmount} from 'vue'
import {useAuthStore} from '../../stores/auth'
import {api} from '../../services/auth'
import {imageUrl} from '../../services/business'
import {previewUrl} from '../../services/preview'
import DisplayPreview from '../../components/DisplayPreview.vue'
import type {Brand,Variant} from '../../../../shared/content-plans'
const props=defineProps<{data:Record<string,any>}>()
const auth=useAuthStore(),brands=ref<Brand[]>([]),error=ref('')
const rows=computed<Variant[]>(()=>props.data.variants||[])
const allowed=(k:'brandBook'|'productVariants')=>auth.user?.role==='admin'||auth.user?.modules?.includes(k)
const loading=ref(false),controller=new AbortController()
const assigned=computed(()=>brands.value.find(b=>b.id===props.data.brandId))
// Read-only option data may arrive after switching products. Never infer the
// selected id from the first available option or write to the current product.
async function loadBrands(){
 if(!allowed('brandBook')||loading.value)return
 loading.value=true;error.value=''
 try{
  const list=await api<{items:Brand[]}>('/content-plans/brands',{signal:controller.signal})
  if(!controller.signal.aborted)brands.value=list.items
 }catch{if(!controller.signal.aborted)error.value='未读取到品牌资料。已有品牌关联已保留。'}
 finally{loading.value=false}
}
onMounted(loadBrands)
onBeforeUnmount(()=>controller.abort())
function add(){
 if(!allowed('productVariants'))return auth.denied()
 const items:Variant[]=props.data.variants??=[]
 if(items.length<24)items.push({name:'',sku:'',price:'',spec:'',assetIds:[]})
}
</script>
<template>
<div class="sku">
 <label>所属品牌<select :key="data.brandId||''" :value="data.brandId||''" @change="data.brandId=($event.target as HTMLSelectElement).value" :disabled="loading||!!error||!allowed('brandBook')">
  <option value="">独立商品</option>
  <option v-if="data.brandId&&!assigned" :value="data.brandId" disabled>{{loading?'正在读取已关联品牌…':'原品牌已保留，暂时无法读取'}}</option>
  <option v-for="b in brands" :key="b.id" :value="b.id">{{b.name}}</option>
 </select></label>
 <small>{{error||(!allowed('brandBook')?'暂无权限':assigned?'已关联 '+assigned.name+' · v'+assigned.version+'。已保存的计划保留原版本。':'可在「品牌资料」中保存固定事实、风格和禁用表达。')}}</small>
 <button v-if="allowed('brandBook')&&(error||data.brandId&&!assigned&&!loading)" type="button" class="secondary-button" @click="loadBrands">重新读取品牌</button>
 <header><b>款式与参考图</b><button type="button" class="secondary-button" :disabled="rows.length>=24" @click="add">{{rows.length>=24?'已达 24 款上限':'＋ 添加 SKU'}}</button></header>
 <small>每款可选择 1–5 张上方实拍图。第一张用作主参考，留空的价格和规格沿用商品资料。</small>
 <fieldset v-for="(v,n) in rows" :key="n" :disabled="!allowed('productVariants')">
  <div><input v-model.trim="v.sku" aria-label="款号" required maxlength="48" placeholder="款号"><input v-model.trim="v.name" aria-label="款式名称" required maxlength="60" placeholder="例如 米白色"></div>
  <div><input v-model.trim="v.spec" aria-label="款式规格" maxlength="200" placeholder="规格"><input v-model.trim="v.price" aria-label="款式价格" inputmode="decimal" maxlength="15" placeholder="价格（元）"></div>
  <section><label v-for="(id,i) in data.assetIds" :key="id"><DisplayPreview loading="lazy" :src="previewUrl(imageUrl(id))" :alt="'图'+(Number(i)+1)"/><input v-model="v.assetIds" type="checkbox" :value="id" :aria-label="'款式 '+(n+1)+' 参考图 '+(Number(i)+1)" :disabled="!v.assetIds.includes(id)&&v.assetIds.length>=5"><b v-if="v.assetIds.includes(id)">{{v.assetIds.indexOf(id)+1}}</b></label></section>
  <small v-if="!v.assetIds.length">请为这一款至少勾选一张实拍图。</small>
  <button v-if="v.assetIds.some(id=>!data.assetIds.includes(id))" type="button" class="secondary-button" @click="v.assetIds=v.assetIds.filter(id=>data.assetIds.includes(id))">清除已移除的参考图</button>
  <button type="button" class="secondary-button" @click="rows.splice(n,1)">移除款式</button>
 </fieldset>
</div>
</template>
<style scoped>
.sku{padding:14px 0;display:grid;gap:10px;min-width:0}.sku header,.sku fieldset>div,.sku section{display:flex;gap:8px;align-items:center;justify-content:space-between}.sku fieldset{padding:12px;background:var(--lg-field);border-radius:12px;min-width:0;display:grid;gap:9px}.sku small{color:var(--lg-muted);line-height:1.6}.sku section{justify-content:flex-start;flex-wrap:wrap}.sku section label{width:68px;position:relative;cursor:pointer}.sku section img{height:72px;object-fit:cover;border-radius:8px;width:100%}.sku section input,.sku section b{position:absolute;top:3px;width:auto;left:4px;min-height:0}.sku section b{right:3px;left:auto;color:#12252c;background:#96e5ea;padding:1px 5px;border-radius:5px}.sku input{min-width:0}
</style>

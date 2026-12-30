<script setup lang="ts">
import type {Variant} from '../../../shared/content-plans'
import DisplayPreview from './DisplayPreview.vue'
import {previewUrl} from '../services/preview'
import {computed,onBeforeUnmount,onMounted,ref,watch} from 'vue'
import {api} from '../services/auth'
import {listRecords,imageUrl,uploadImage,type BusinessRecord,type Asset} from '../services/business'
import {useAuthStore} from '../stores/auth'
import {usePrivateImages} from '../composables/usePrivateImages'
import type {LinkedProductSelection} from '../services/note-creation-state'
const props=defineProps<{sku?:string;titleOnly?:boolean;writing?:boolean;profileOnly?:boolean;productId?:string;assetId?:string;disabled:boolean}>()
const emit=defineEmits<{select:[LinkedProductSelection|undefined];busy:[boolean];error:[unknown]}>()
const auth=useAuthStore(),owner=auth.user!.id
const searchExpanded=ref(false)
const products=ref<BusinessRecord[]>([]),query=ref(''),tab=ref('products'),loading=ref(false),busy=ref(false),error=ref(''),library=ref<HTMLDialogElement>(),file=ref<HTMLInputElement>(),currentName=ref('')
const {assets,nextOffset,load,loadMore,add}=usePrivateImages()
let controller=new AbortController()
let alive=true,turn=0,productsLoaded=false
const accountAvailable=computed(()=>auth.user?.id===owner)
const valid=(at:number,identity:number)=>alive&&at===turn&&accountAvailable.value&&auth.identityEpoch===identity&&!controller.signal.aborted
const selected=computed(()=>products.value.find(p=>p.id===props.productId))
async function search(){
 if(!accountAvailable.value||loading.value||props.disabled)return
 const at=++turn,identity=auth.identityEpoch;loading.value=true;error.value=''
 try{const result=await listRecords('products',{q:query.value,limit:50},controller.signal);if(valid(at,identity)){products.value=result.items;productsLoaded=true}}
 catch(e){if(valid(at,identity))error.value=e instanceof Error?e.message:'读取商品失败'}finally{if(valid(at,identity))loading.value=false}
}
async function chooseProduct(key:string){
 const [id,n]=key.split(':')
 if(!accountAvailable.value||props.disabled||busy.value)return
 if(!id){clear();return}
 const product=products.value.find(p=>p.id===id);if(!product)return
 const variant:Variant|undefined=product.data.variants?.[Number(n)]
 if(variant&&auth.user?.role!=='admin'&&!auth.user?.modules?.includes('productVariants')){auth.denied();return}
 const at=++turn,identity=auth.identityEpoch;busy.value=true;emit('busy',true);error.value=''
 try{let assetId:string|undefined
  for(const source of props.profileOnly?[]:variant?.assetIds??product.data.assetIds??[]){const asset=await api<Asset>('/assets/'+encodeURIComponent(source),{signal:controller.signal});if(!valid(at,identity))return;if(asset.available){assetId=asset.id;break}}
  if(variant&&!props.profileOnly&&!assetId)throw Error('此款参考图暂不可用，请先在产品档案中检查')
  if(valid(at,identity))emit('select',{id:product.id,sku:variant?.sku,category:product.data.category,facts:[product.name,...['category','material','spec','sellingPoints','scenes'].map(k=>product.data[k])].filter(Boolean).join('\n'),assetId})
 }catch(e){if(valid(at,identity))error.value=e instanceof Error?e.message:'商品图片不可用'}finally{if(valid(at,identity)){busy.value=false;emit('busy',false)}}
}
function clear(){if(!accountAvailable.value||props.disabled||busy.value)return;emit('select',undefined)}
async function openLibrary(){if(!accountAvailable.value||props.disabled||busy.value)return;const identity=auth.identityEpoch;library.value?.showModal();try{await load(controller.signal)}catch(e){if(alive&&accountAvailable.value&&auth.identityEpoch===identity)error.value=e instanceof Error?e.message:'素材读取失败'}}
function chooseImage(asset:Asset){if(!accountAvailable.value||props.disabled||busy.value||!asset.available)return;emit('select',{assetId:asset.id});library.value?.close()}
async function upload(event:Event){
 const input=event.target as HTMLInputElement,picked=input.files?.[0];input.value=''
 if(!picked||!accountAvailable.value||props.disabled||busy.value)return
 const at=++turn,identity=auth.identityEpoch;busy.value=true;emit('busy',true);error.value=''
 try{const asset=await uploadImage(picked,'product_original',auth.csrfToken);if(valid(at,identity)){add(asset);emit('select',{assetId:asset.id})}}
 catch(e){if(valid(at,identity))error.value=e instanceof Error?e.message:'商品实拍图上传失败'}finally{if(valid(at,identity)){busy.value=false;emit('busy',false)}}
}
watch(()=>[auth.user?.id,auth.identityEpoch],()=>{
 turn++;controller.abort();controller=new AbortController();loading.value=false;error.value='';productsLoaded=false
 if(busy.value){busy.value=false;emit('busy',false)}
 if(!accountAvailable.value){products.value=[];assets.value=[];nextOffset.value=null;currentName.value='';query.value='';library.value?.close()}
},{flush:'sync'})
// Initial task hydration mounts this picker disabled. Load the available
// products when it first becomes usable instead of leaving a blank dropdown.
watch(()=>props.disabled,disabled=>{if(!disabled&&!productsLoaded)void search()},{flush:'post'})
watch(()=>props.productId,async id=>{currentName.value='';if(!accountAvailable.value||!id||selected.value)return;const at=turn,identity=auth.identityEpoch;try{const p=await api<BusinessRecord>('/products/'+encodeURIComponent(id),{signal:controller.signal});if(valid(at,identity)&&props.productId===id)currentName.value=p.name}catch{}},{immediate:true})
onMounted(()=>void search())
onBeforeUnmount(()=>{alive=false;turn++;controller.abort()})
</script>
<template>
 <section v-if="accountAvailable" class="note-product-picker" aria-label="关联我的商品（可选）">
  <header><h3>{{writing?'产品档案':'关联我的商品（可选）'}}</h3>
   <button v-if="tab==='products'" type="button" class="text-button note-search-toggle" :aria-expanded="searchExpanded" @click="searchExpanded=!searchExpanded">{{searchExpanded?'收起':query?'已筛选':'搜索'}}</button>
   <button v-if="!writing&&(productId||assetId)" type="button" class="text-button" :disabled="disabled||busy" @click="clear">取消关联</button></header>
  <p v-if="writing">只读取档案中的{{titleOnly?'商品名称、规格、卖点':'价格、卖点'}}等文字，不附带商品图。</p>
  <p v-else-if="profileOnly">{{productId?'文案将结合档案中的规格与卖点。':'不关联时，仅围绕所选标题创作。'}}</p>
  <p v-else :class="{'note-product-default':!productId&&!assetId}">{{productId||assetId?'已关联自己的商品，生成时替换商品主体；文字只采用已核实资料。':'不关联则沿用原笔记商品，按原商品重新创作。'}}</p>
  <div v-if="!profileOnly" class="note-product-tabs" role="group" aria-label="商品来源"><button v-for="[value,label] in [['products','产品档案'],['upload','本地上传'],['library','素材库']]" :key="value" type="button" :aria-pressed="tab===value" :disabled="disabled||busy" @click="tab=value">{{label}}</button></div>
  <template v-if="tab==='products'">
   <form class="note-product-search" :class="{expanded:searchExpanded}" @submit.prevent="search"><input v-model="query" aria-label="搜索我的商品" placeholder="搜索商品" :disabled="disabled||busy||loading"><button type="submit" class="text-button" :disabled="disabled||busy||loading">搜索</button></form>
   <select aria-label="关联我的商品" :value="selected&&sku?productId+':'+selected.data.variants?.findIndex((v:Variant)=>v.sku===sku):productId??''" :disabled="disabled||busy||loading" @change="chooseProduct(($event.target as HTMLSelectElement).value)"><option value="">{{writing?'请选择产品档案':'不关联商品'}}</option><option v-if="productId&&!selected" :value="productId">{{currentName||'已关联商品'}}</option><template v-for="product in products" :key="product.id"><option v-for="(v,i) in product.data.variants" :key="v.sku" :value="product.id+':'+i">{{product.name}} · {{v.name}} ({{v.sku}})</option><option v-if="!product.data.variants?.length||product.id===productId&&!sku" :value="product.id">{{product.name}}{{profileOnly&&product.data.price?' · ¥'+product.data.price:''}}</option></template></select>
  </template>
  <div v-else-if="tab==='upload'" class="note-own-upload"><button type="button" class="secondary-button" :disabled="disabled||busy" @click="file?.click()">{{busy?'正在上传…':'上传我的商品实拍图'}}</button><input ref="file" type="file" hidden accept="image/jpeg,image/png,image/webp,image/gif,image/avif" aria-label="上传我的商品实拍图" :disabled="disabled||busy" @change="upload"></div>
  <button v-else type="button" class="secondary-button" :disabled="disabled||busy" @click="openLibrary">选择我的商品图片</button>
  <DisplayPreview decoding="async" loading="lazy" v-if="assetId" class="note-product-photo" :src="previewUrl(imageUrl(assetId))" alt="已关联商品实拍图"/>
  <p v-if="error" role="alert" class="data-error">{{error}}</p>
  <dialog ref="library" class="creation-library" aria-label="选择我的商品图片"><header><h3>选择我的商品图片</h3><button type="button" class="secondary-button" @click="library?.close()">关闭</button></header><div class="creation-library-grid"><button v-for="asset in assets.filter(a=>a.available)" :key="asset.id" type="button" :disabled="disabled||busy" @click="chooseImage(asset)"><DisplayPreview decoding="async" loading="lazy" :src="previewUrl(imageUrl(asset.id))" alt=""/><span>{{asset.filename}}</span></button></div><button v-if="nextOffset!==null" type="button" class="secondary-button" @click="loadMore(controller.signal)">加载更多素材</button></dialog>
 </section>
</template>
<style scoped>
.note-search-toggle{display:none}
.note-product-picker{border:1px solid var(--lg-line);border-radius:8px;background:var(--lg-surface);padding:14px;margin:24px 0}.note-product-picker header{display:flex;justify-content:space-between;align-items:center;gap:8px}.note-product-picker h3{font-size:13px;color:var(--lg-text);margin:0}.note-product-picker p{font-size:11px!important;line-height:1.7;color:var(--lg-muted)!important;margin:8px 0 12px}.note-product-tabs{display:flex;margin-bottom:12px;border:1px solid var(--lg-line);border-radius:6px;overflow:hidden}.note-product-tabs button{flex:1;min-width:0;border:0;background:transparent;font-size:11px;padding:7px 3px}.note-product-tabs button[aria-pressed=true]{background:var(--lg-action);color:var(--lg-inverse)}.note-product-search{display:flex;align-items:center;gap:5px;margin-bottom:9px}.note-product-search input{min-width:0}.note-product-search button{flex-shrink:0;white-space:nowrap}.note-product-picker select{font-size:12px!important}.note-product-photo{display:block;width:70px;height:70px;object-fit:cover;border-radius:6px;margin-top:12px}.note-own-upload{margin:12px 0}
</style>

<script setup lang="ts">
import DisplayPreview from './DisplayPreview.vue'
import DeliveryBadge from './DeliveryBadge.vue'
import {previewUrl} from '../services/preview'
import {computed,ref} from 'vue'
import {imageUrl} from '../services/business'
const props=defineProps<{ids:string[];current?:string;locked?:boolean;gallery?:boolean}>()
const emit=defineEmits<{choose:[next:string]}>()
const dialog=ref<HTMLDialogElement>(),index=ref(0),bad=ref(new Set<string>())
const active=computed(()=>props.ids[index.value])
function open(i:number){index.value=Math.max(0,i);dialog.value?.showModal()}
function move(step:number){index.value=(index.value+step+props.ids.length)%props.ids.length}
</script>
<template>
 <div v-if="gallery" class="tiles">
  <button v-for="(id,i) in ids" type="button" :key="id" @click="open(i)"><DisplayPreview decoding="async" :src="previewUrl(imageUrl(id))" loading="lazy" :alt="'查看候选图 '+(i+1)"/><span v-if="id===current">当前</span></button>
 </div>
 <button v-else type="button" class="compare" @click="open(ids.indexOf(current||''))">切换候选图 · {{ids.length}} 张</button>
 <dialog ref="dialog" class="option-dialog" aria-label="候选图对比" @keydown.left.prevent="move(-1)" @keydown.right.prevent="move(1)" @click.self="dialog?.close()">
  <header><strong>候选图　{{index+1}} / {{ids.length}}</strong><button type="button" aria-label="关闭候选图" @click="dialog?.close()">×</button></header>
  <div class="focus" style="position:relative"><DeliveryBadge :image="active"/><span v-if="bad.has(active)">图片已过期或暂时不可用</span><img v-else :src="imageUrl(active)" :key="active" alt="候选图大图" @error="bad.add(active)"></div>
  <div class="tiles">
   <button v-for="(id,i) in ids" :key="id" type="button" :aria-pressed="active===id" @click="index=i"><DisplayPreview decoding="async" loading="lazy" :src="previewUrl(imageUrl(id))" :alt="'候选图 '+(i+1)" @error="bad.add(id)"/><span v-if="id===current">当前</span></button>
  </div>
  <footer>
   <small v-if="!gallery">已保存作品不会自动改动。</small>
   <a v-if="!bad.has(active)" :href="'/api/v1/assets/'+encodeURIComponent(active)+'/download'">下载此图</a>
   <button v-if="!gallery" type="button" class="apply" :disabled="locked||active===current||bad.has(active)" @click="emit('choose',active);dialog?.close()">{{active===current?'当前主图':'设为主图'}}</button>
  </footer>
 </dialog>
</template>
<style scoped>
.compare{grid-column:1/-1;width:100%}
.option-dialog{width:min(660px,94vw);max-height:92dvh;overflow:auto;border:1px solid #383a40;border-radius:18px;background:#191a1e;color:#f5f6fa;padding:18px;margin:auto}
.option-dialog::backdrop{background:#05060ad9}
header,footer,.tiles{display:flex;align-items:center;gap:10px}
header{justify-content:space-between}header button{font-size:21px}
footer{margin-top:16px;flex-wrap:wrap;justify-content:flex-end}footer small{margin-right:auto;color:#b9bdc6}
button,a{cursor:pointer;border:0;color:inherit;background:#282b31;border-radius:8px;padding:8px 12px;text-decoration:none}
.focus{display:grid;place-items:center;background:#101114;min-height:160px;border-radius:12px;margin:14px 0}
.focus img{max-width:100%;height:min(52dvh,540px);object-fit:contain}
.tiles{overflow:auto;padding-bottom:4px}
.tiles button{position:relative;flex:0 0 68px;height:82px;padding:0;overflow:hidden}
.tiles img{height:100%;width:100%;object-fit:cover}
.tiles span,.apply{background:#85e5f1;color:#112429}
.tiles span{position:absolute;bottom:0;left:0;right:0;font-size:11px}
.tiles [aria-pressed=true]{box-shadow:inset 0 0 0 2px white;padding:3px}
button:disabled{opacity:.5;cursor:default}
</style>

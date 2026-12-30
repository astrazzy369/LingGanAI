<script setup lang="ts">
import {computed,ref,watch} from 'vue'
const props=defineProps<{page:number;pages:number;busy:boolean}>()
const emit=defineEmits<{change:[page:number]}>()
const target=ref('')
watch(()=>[props.page,props.pages],()=>target.value='')
const numbers=computed(()=>{
 const end=props.pages
 if(end<=7)return Array.from({length:end},(_,i)=>i+1)
 const start=Math.max(2,Math.min(props.page-1,end-3))
 return [1,...(start>2?[0]:[]),start,start+1,start+2,...(start+3<end?[0]:[]),end]
})
function go(n:number){
 if(!props.busy&&Number.isInteger(n)&&n>=1&&n<=props.pages&&n!==props.page)emit('change',n)
}
</script>
<template>
<nav v-if="pages>1" class="inspiration-pager" aria-label="灵感模板分页">
 <button type="button" aria-label="上一页" :disabled="busy||page===1" @click="go(page-1)">‹</button>
 <template v-for="(n,i) in numbers" :key="n||'gap'+i">
  <button v-if="n" type="button" :aria-label="'第 '+n+' 页'" :aria-current="n===page?'page':undefined" :disabled="busy" @click="go(n)">{{n}}</button>
  <span v-else aria-hidden="true">…</span>
 </template>
 <button type="button" aria-label="下一页" :disabled="busy||page===pages" @click="go(page+1)">›</button>
 <form v-if="pages>7" @submit.prevent="go(Number(target))">
  <input v-model="target" type="number" inputmode="numeric" required min="1" :max="pages" :disabled="busy" aria-label="跳转页码" placeholder="页码">
  <button type="submit" :disabled="busy">跳转</button>
 </form>
</nav>
</template>
<style scoped>
.inspiration-pager,.inspiration-pager form{display:flex;align-items:center;justify-content:center;gap:6px;flex-wrap:wrap}
.inspiration-pager{margin:18px 0;color:var(--lg-secondary);font-variant-numeric:tabular-nums}
.inspiration-pager :is(button,input){border:1px solid var(--lg-line);border-radius:9px;background:var(--lg-raised);color:var(--lg-text);font-size:13px;width:auto;min-width:34px;height:34px;padding:0 9px;cursor:pointer}
.inspiration-pager button[aria-label$="一页"]{font-size:21px}
.inspiration-pager button[aria-current]{background:var(--lg-accent);color:var(--lg-inverse);border-color:transparent;font-weight:700}
.inspiration-pager button:hover:enabled,.inspiration-pager :focus-visible{border-color:var(--lg-accent)}
.inspiration-pager button:disabled{opacity:.4;cursor:default}
.inspiration-pager input{width:78px;cursor:text}
@media(max-width:550px){.inspiration-pager{gap:3px}.inspiration-pager button{min-width:29px;padding:0 5px}}
</style>

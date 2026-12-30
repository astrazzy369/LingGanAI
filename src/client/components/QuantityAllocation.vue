<script setup lang="ts">
import {computed,ref} from 'vue'
import {allocateQuantities} from '../../shared/image-allocation'
const props=defineProps<{groups:{name:string;quantity:number;referenceId:string;requirements:string}[]}>(),emit=defineEmits<{'update:groups':[typeof props.groups]}>(),input=ref('')
const preview=computed(()=>{try{return {values:allocateQuantities(input.value,props.groups.map(g=>g.name)),error:''}}catch(e){return {values:[],error:input.value?(e as Error).message:''}}})
function apply(){if(preview.value.values.length===props.groups.length)emit('update:groups',props.groups.map((g,i)=>({...g,quantity:preview.value.values[i]})))}
</script>
<template><details><summary>按文字分配各组数量（可选）</summary><label>数量分配要求<input v-model="input" aria-label="数量分配要求" placeholder="例如：主图 三张，细节图2张"></label><p class="data-help">使用完整组名，每组1–9张，总计3–9张。先核对分配，再点击应用；只修改数量。</p><p v-if="preview.error" role="status">{{preview.error}}</p><p v-else-if="preview.values.length" role="status">{{groups.map((g,i)=>g.name+'：'+preview.values[i]+'张').join('；')}}</p><button type="button" class="secondary-button" :disabled="!preview.values.length" @click="apply">应用数量分配</button></details></template>

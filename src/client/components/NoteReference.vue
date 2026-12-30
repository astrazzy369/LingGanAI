<script setup lang="ts">
import DisplayPreview from './DisplayPreview.vue'
import {previewUrl} from '../services/preview'
import {onBeforeUnmount,ref,watch} from 'vue'
import {noteReference,type NoteReference,type EditableWorkKind} from '../services/full-note-edits'
import {imageUrl} from '../services/business'
const props=defineProps<{workId:string;kind?:EditableWorkKind}>(),reference=ref<NoteReference>(),error=ref('')
let turn=0,controller:AbortController|undefined
watch(()=>props.workId,async id=>{const current=++turn;controller?.abort();controller=new AbortController();reference.value=undefined;error.value='';try{const result=await noteReference(id,controller.signal,props.kind);if(current===turn)reference.value=result}catch(e){if(current===turn)error.value=e instanceof Error?e.message:'原始参考读取失败'}},{immediate:true})
onBeforeUnmount(()=>{turn++;controller?.abort()})
</script>
<template><aside class="note-reference" aria-label="原始生成参考"><h3>原始生成参考</h3><p class="data-help">只读参考，当前编辑保存在中间画布。</p><p v-if="error" class="data-help">{{error}}</p><template v-if="reference"><p class="data-help">{{reference.category}} · {{reference.productFacts}}</p><p v-if="reference.requirements" class="note-patch-preview">{{reference.requirements}}</p><div class="note-reference-images"><DisplayPreview decoding="async" v-for="(assetId,index) in reference.assetIds" :key="assetId" :src="previewUrl(imageUrl(assetId))" :alt="'原始参考第'+(index+1)+'张'" loading="lazy"/></div><h4>{{reference.title}}</h4><p class="note-patch-preview">{{reference.body}}</p><p class="note-topics"><span v-for="topic in reference.topics" :key="topic">#{{topic}} </span></p></template></aside></template>

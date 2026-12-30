<script setup lang="ts">
import DisplayPreview from './DisplayPreview.vue'
import {previewUrl} from '../services/preview'
import {ref} from 'vue'
import type {NoteDocument} from '../../shared/note-document'
import {imageUrl} from '../services/business'
defineProps<{note:NoteDocument}>()
const unavailable=ref(new Set<string>())
</script>
<template><article class="note-preview" aria-label="当前整篇笔记"><div class="note-preview-images"><figure v-for="(assetId,index) in note.assetIds" :key="assetId"><DisplayPreview :src="previewUrl(imageUrl(assetId))" :data-note-asset="assetId" :alt="'当前第'+(index+1)+'张图片'" @error="unavailable=new Set([...unavailable,assetId])"/><figcaption v-if="unavailable.has(assetId)" class="data-error">第{{index+1}}张图片不可用，请返回编辑核对；整篇文件需要全部图片可用。</figcaption></figure></div><h2>{{note.title}}</h2><div class="note-patch-preview">{{note.body}}</div><p class="note-topics"><span v-for="topic in note.topics" :key="topic">#{{topic}}</span></p></article></template>

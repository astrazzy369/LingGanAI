<script setup lang="ts">
import TaskWorkspace from '../../components/TaskWorkspace.vue'
import FullNoteEditor from '../../components/FullNoteEditor.vue'
import {computed} from 'vue'
import {useRoute} from 'vue-router'
const route=useRoute(),workId=computed(()=>typeof route.query.work==='string'&&/^[A-Za-z0-9_-]{1,100}$/.test(route.query.work)?route.query.work:'')
</script>
<template><div v-if="workId" class="note-canvas-page creation-work-page"><header class="data-heading"><div><p class="eyebrow">NOTE CANVAS</p><h1>整篇编辑画布</h1><p class="data-help">预览和导出包含当前图片列表，以及当前输入的标题、正文和话题。未保存文字和图片调整也会包含在内。</p></div><RouterLink class="secondary-button" to="/app/full-note">返回整篇任务</RouterLink></header><FullNoteEditor :work-id="workId" :locked="false"/></div><TaskWorkspace v-else link-first focused title="整篇生成" feature="full-note" /></template>

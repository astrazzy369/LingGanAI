<script setup lang="ts">
import TaskWorkspace from '../../components/TaskWorkspace.vue'
import FullNoteEditor from '../../components/FullNoteEditor.vue'
import {computed} from 'vue'
import {useRoute} from 'vue-router'
const route=useRoute(),workId=computed(()=>typeof route.query.work==='string'&&/^[A-Za-z0-9_-]{1,100}$/.test(route.query.work)?route.query.work:'')
</script>
<template><div v-if="workId" class="note-canvas-page creation-work-page"><header class="data-heading"><div><h1>文案编辑画布</h1><p class="data-help">独立编辑已保存的文案作品；预览与导出使用当前编辑，生成候选需明确应用。</p></div><RouterLink class="secondary-button" to="/app/copywriting">返回文案任务</RouterLink></header><FullNoteEditor :key="workId" :work-id="workId" :locked="false" kind="copywriting"/></div><TaskWorkspace v-else link-first focused title="文案生成" feature="copywriting"/></template>

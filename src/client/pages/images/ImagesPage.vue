<script setup lang="ts">
import TaskWorkspace from '../../components/TaskWorkspace.vue'
import FullNoteEditor from '../../components/FullNoteEditor.vue'
import {computed} from 'vue'
import {useRoute} from 'vue-router'
const route=useRoute(),workId=computed(()=>typeof route.query.work==='string'&&/^[A-Za-z0-9_-]{1,100}$/.test(route.query.work)?route.query.work:'')
</script>
<template>
 <div v-if="workId" class="note-canvas-page creation-work-page image-work-layout">
  <header class="data-heading">
   <h1>图片局部编辑</h1>
   <div class="image-work-nav"><span id="image-work-refresh"/><RouterLink class="secondary-button" to="/app/images">返回图片任务</RouterLink></div>
  </header>
  <FullNoteEditor :key="workId" :work-id="workId" :locked="false" kind="image" image-layout/>
 </div>
 <TaskWorkspace v-else link-first focused title="图片生成" feature="images"/>
</template>
<style scoped src="./image-work.css"></style>

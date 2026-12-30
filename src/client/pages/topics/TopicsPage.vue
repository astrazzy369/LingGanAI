<script setup lang="ts">
import {useRoute} from 'vue-router'
import TaskWorkspace from '../../components/TaskWorkspace.vue'
import RecordLibrary from '../../components/RecordLibrary.vue'
const route=useRoute()
</script>
<template><RecordLibrary v-if="route.query.library==='1'" resource="topics" title="我的话题资料" description="整理个人话题清单；非实时热榜。"/><TaskWorkspace v-else link-first focused feature="topics" title="热门标题"/></template>

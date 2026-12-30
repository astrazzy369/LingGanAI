<script setup lang="ts">
import { useSelectionStore } from '../stores/selection'
defineProps<{eyebrow?:string;title:string;description:string}>()
const store=useSelectionStore()
</script>
<template><header class="xr-page-header"><div><div class="xr-eyebrow">{{eyebrow||'XIAOHONGSHU · SELECTION RADAR'}}</div><h1>{{title}}</h1><p>{{description}}</p></div><slot/></header><div v-if="store.message" class="xr-toast" :class="{'is-error':store.error}" role="status">{{store.message}}</div></template>

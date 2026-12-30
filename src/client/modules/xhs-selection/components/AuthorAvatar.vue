<script setup lang="ts">
import { ref,watch } from 'vue'
const props=defineProps<{url?:string|null;name:string}>(),failed=ref(false)
watch(()=>props.url,()=>failed.value=false)
</script>
<template><span class="xr-author-avatar"><img v-if="url&&!failed" :src="url" :alt="name+'的头像'" loading="lazy" referrerpolicy="no-referrer" @error="failed=true"><template v-else>{{name.slice(0,1)||'—'}}</template></span></template>

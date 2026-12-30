<script setup lang="ts">
import {onDeactivated,onBeforeUnmount,ref} from 'vue'
const player=ref<HTMLVideoElement>()
onDeactivated(()=>player.value?.pause())
onBeforeUnmount(()=>{
 const v=player.value
 if(v){v.pause();v.removeAttribute('src');v.load()}
})
</script>
<template><video ref="player" controls playsinline preload="none"/></template>

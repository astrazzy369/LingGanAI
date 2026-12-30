<script setup lang="ts">
import PointPrices from '../../components/PointPrices.vue'
const base='/app/tools/xhs-selection'
const links=[['rankings','爆款笔记'],['hotspots','小红书热点'],['comments','评论分析'],['trends','商品趋势'],['saved','我的收藏'],['products','候选商品']]
</script>
<template><div class="xhs-module xr-studio-module"><nav class="xr-module-nav" aria-label="选品雷达导航"><strong>选品雷达</strong><RouterLink v-for="[path,title] in links" :key="path" :to="base+'/'+path" active-class="active">{{title}}</RouterLink></nav><PointPrices radar-only/><RouterView /></div></template>

<script setup lang="ts">
defineProps<{fixed?:boolean;price?:{hold?:number|null;listHold?:number|null};inline?:boolean}>()
</script>
<template>
 <span v-if="price" class="point-price" :class="{inline}" title="使用个人密钥，实际金额以模型供应商账单为准">{{price.hold==null?'等待模型确认':'供应商计费'}}</span>
</template>
<style scoped>
.point-price{font-size:12px;line-height:1.4;opacity:.83;white-space:nowrap}
</style>
<style>
/* Only stack quoted actions, leaving regular buttons and inline model estimates alone. */
button:has(> .point-price:not(.inline)){
 display:inline-flex;flex-direction:column;align-items:center;justify-content:center;
 height:auto;row-gap:2px;line-height:1.25;padding-block:6px;text-align:center
}
</style>

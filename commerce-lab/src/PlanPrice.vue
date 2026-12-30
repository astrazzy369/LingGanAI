<script setup>
import {computed} from 'vue'
import {estimate,destinations} from './studio.js'
const props=defineProps({plan:{type:Object,required:true}})
const channels=computed(()=>destinations(props.plan))
</script>
<template>
 <span>{{estimate(plan)}}<small v-if="channels" class="channels">处理渠道与模型 · {{channels}}</small></span>
</template>
<style scoped>
.channels{display:block;overflow-wrap:anywhere;font-weight:400;margin-top:4px}
</style>

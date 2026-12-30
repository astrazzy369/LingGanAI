<script setup lang="ts">
defineProps<{modelValue:string|number;label:string;options:{value:string|number;label:string}[];disabled?:boolean}>()
const emit=defineEmits<{'update:modelValue':[value:string|number]}>()
</script>
<template><div class="creation-choice-field"><span class="creation-label">{{label}}</span><div class="creation-choices" role="group" :aria-label="label"><button v-for="option in options" :key="option.value" type="button" :aria-pressed="modelValue===option.value" :disabled="disabled" @click="emit('update:modelValue',option.value)">{{option.label}}</button></div></div></template>

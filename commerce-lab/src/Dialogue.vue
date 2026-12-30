<script setup>
import {dialogueLanguages,dialogueTones} from '../core.mjs'
defineProps(['shot'])
defineEmits(['change'])
</script>
<template>
 <div class="dialogue nodrag nowheel">
  <label>人物台词 <small>选填 · 最多 60 字</small></label>
  <textarea rows="2" :value="shot.dialogue" maxlength="60" aria-label="人物台词" placeholder="留空由模型生成场景原声" @input="shot.dialogue=$event.target.value;$emit('change')"/>
  <div v-if="shot.dialogue?.trim()" class="choices">
   <select aria-label="台词语言" :value="shot.language||'普通话'" @change="shot.language=$event.target.value;$emit('change')"><option v-for="v in dialogueLanguages">{{v}}</option></select>
   <select aria-label="说话语气" :value="shot.tone||'自然分享'" @change="shot.tone=$event.target.value;$emit('change')"><option v-for="v in dialogueTones">{{v}}</option></select>
  </div>
  <small>台词会随镜头提交，修改后需重新生成。实际声音取决于模型返回。</small>
 </div>
</template>
<style scoped>
.dialogue{display:grid;gap:7px;margin:9px 0 4px;font-size:13px}
.dialogue label,.choices{display:flex;gap:6px;justify-content:space-between}
.dialogue textarea{min-height:58px;resize:vertical;width:100%}
.choices select{flex:1;min-width:0}
.dialogue small{color:var(--lg-muted,var(--mut));line-height:1.5;font-size:12px}
</style>

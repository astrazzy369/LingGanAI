<script setup lang="ts">
defineProps<{actionId:string;panelId?:string;panelLabelledby?:string;materialsTitle?:string}>()
</script>
<template>
 <section class="creation-studio">
  <header class="creation-header"><slot name="header"/></header>
  <slot name="taskbar"/>
  <div class="creation-notices"><slot name="notices"/></div>
  <div class="creation-grid" :id="panelId" :role="panelId?'tabpanel':undefined" :aria-labelledby="panelLabelledby">
   <aside class="creation-materials" :aria-label="materialsTitle??'输入素材'"><div class="creation-region-heading">{{materialsTitle??'输入素材'}}</div><slot name="materials"/></aside>
   <section class="creation-results" aria-label="生成结果"><div class="creation-region-heading"><span class="creation-result-dot"/>生成结果</div><slot name="results"/></section>
   <aside class="creation-settings" aria-label="创作设置"><header class="creation-settings-heading"><h2>创作设置</h2><slot name="mode"/></header><div class="creation-settings-scroll"><slot name="settings"/></div><footer class="creation-submit"><div :id="actionId" class="creation-primary-actions"/><slot name="footer"/></footer></aside>
  </div>
 </section>
</template>

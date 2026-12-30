<template><div class="studio-card-grid" role="list"><slot/></div></template>
<style scoped>
.studio-card-grid{display:grid;grid-template-columns:repeat(5,minmax(0,1fr));gap:14px;width:100%;min-width:0;align-items:stretch}
.studio-card-grid :deep(>article){min-width:0;margin:0;height:100%;box-sizing:border-box;border:1px solid var(--lg-line);border-radius:11px;background:var(--lg-surface);overflow:hidden;box-shadow:0 2px 5px #30202d06}
.studio-card-grid :deep(>article.work-gallery-card){overflow:visible}
@media(max-width:1100px){.studio-card-grid{grid-template-columns:repeat(4,minmax(0,1fr))}}
@media(max-width:900px){.studio-card-grid{grid-template-columns:repeat(3,minmax(0,1fr))}}
@media(max-width:650px){.studio-card-grid{grid-template-columns:repeat(2,minmax(0,1fr));gap:10px}}
@media(max-width:380px){.studio-card-grid{grid-template-columns:1fr}}
</style>

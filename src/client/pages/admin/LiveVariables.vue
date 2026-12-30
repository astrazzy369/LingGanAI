<script setup lang="ts">
import {liveSupports} from '../../../shared/live-scene'
const supports=Object.entries(liveSupports).filter(([key])=>key!=='unknown')
</script>
<template>
 <p v-pre>识图阶段可使用 {{categories}}、{{subject}}、{{display}}、{{mode}}、{{strength}}、{{seconds}}、{{requirements}}。其他阶段可使用 {{subject}}、{{display}}、{{mode}}、{{strength}}、{{seconds}}、{{requirements}}，并可插入 {{camera}}、{{framing}}、{{scene}}、{{motion}}、{{plannedMotion}}、{{plannedLens}}、{{background}}、{{legacy}} 和 {{custom}}。最终组装用 {{body}} 引入已命中规则。</p>
 <p v-pre>细类可用 {{liveProtection}} 引入上级 Live 类目的商品保护描述。MiniMax 使用对应英文稿。{{protection}} 在其他模型中沿用商品策略。</p>
 <p>线索以 | 分隔，任一项命中即可。@h3、@multi、@custom、@rewrite 分别表示 H3 分镜、多模态、自定义模板和历史中文动作改写。同一互斥组仅使用首个有内容的匹配项。</p>
 <p>食饮承托线索　<template v-for="[key,label] in supports" :key="key"> @support={{key}}（{{label}}）</template>。已确认承托时优先按对应代码匹配。未确认时按本图已有场景线索匹配。</p>
</template>
<style scoped>
p{white-space:pre-wrap;overflow-wrap:anywhere;line-height:1.7}
</style>

<script setup lang="ts">
import {computed} from 'vue'
const props=withDefaults(defineProps<{
 value?:number;max?:number;waiting?:boolean;paused?:boolean;label:string;compact?:boolean
}>(),{max:100})
const percent=computed(()=>props.value==null||!Number.isFinite(props.value)||!(props.max>0)
 ?undefined:Math.max(0,Math.min(100,100*props.value/props.max)))
const sweeping=computed(()=>!props.paused&&!percent.value&&(!props.waiting||!props.compact))
</script>

<template>
 <span class="lg-roll" :class="{'is-small':compact,'is-queued':waiting,'is-paused':paused,'is-sweeping':sweeping}" role="progressbar"
  :aria-label="label" aria-valuemin="0" aria-valuemax="100" :aria-valuenow="sweeping||percent==null?undefined:Math.round(percent)">
  <span class="lg-roll-fill" :style="{width:sweeping?'100%':(percent||0)+'%'}"><span class="lg-stripes"></span><span class="lg-glint"></span></span>
 </span>
</template>

<style scoped>
.lg-roll{
 --pitch:32px;--speed:2.1s;display:block;position:relative;isolation:isolate;
 width:100%;height:clamp(17px,1.35vw,23px);overflow:hidden;border-radius:99px;
 background:#303e55;box-shadow:inset 0 1px 2px #0003,inset 0 0 0 1px #aecaff15
}
.lg-roll.is-small{--pitch:21px;--speed:1.6s;height:11px}
.lg-roll-fill{
 display:block;position:relative;height:100%;overflow:hidden;transition:width .48s ease-out;
 background:linear-gradient(#ffffff40,transparent 45%,#19203918),linear-gradient(90deg,#a897ff,#829dfb 49%,#66e1ee);
 box-shadow:inset 0 1px 1px #ffffff6b
}
/* The fill tracks completed work. Its moving layers also run during startup and finalization. */
.lg-roll.is-sweeping .lg-roll-fill{background:linear-gradient(90deg,#715dba,#547fc1,#3295ae)}
.lg-stripes,.lg-glint{position:absolute;inset:0;pointer-events:none}
.lg-stripes{
 left:calc(-2 * var(--pitch));
 background:linear-gradient(135deg,#ffffff60 25%,transparent 25% 50%,#ffffff60 50% 75%,transparent 75%) 0 0/var(--pitch) var(--pitch);
 animation:roll-stripes .56s linear infinite
}
.lg-glint{
 background:linear-gradient(113deg,transparent 35%,#e8faff55 44%,#ffffffed 50%,#dcfaff66 56%,transparent 65%);
 animation:roll-light var(--speed) linear infinite
}
.lg-roll.is-queued{background:#949db666}
.lg-roll.is-queued .lg-roll-fill,.lg-roll.is-paused .lg-roll-fill{background:#677792}
.lg-roll.is-small.is-queued .lg-roll-fill>span,.lg-roll.is-paused .lg-roll-fill>span{display:none}
@keyframes roll-stripes{from{transform:translateX(0)}to{transform:translateX(var(--pitch))}}
@keyframes roll-light{from{transform:translateX(-68%)}to{transform:translateX(68%)}}
@media(prefers-reduced-motion:reduce){
 /* The global reset disables decorative animations. Keep a gentle status cue only. */
 .lg-roll-fill{transition:none}
 .lg-glint{display:none}
 .lg-roll .lg-stripes{opacity:.65;animation:roll-stripes 1.45s linear infinite!important}
}
</style>

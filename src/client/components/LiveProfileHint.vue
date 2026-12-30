<script setup lang="ts">
import {computed} from 'vue'
import {durationLabel,liveDimensions,validLiveSize,liveRatios,type LiveSettings} from '../../shared/live-settings'

const props=defineProps<{settings:LiveSettings;ratios:number[];supportsSize:(seconds:number,size:string)=>boolean;qualities:readonly LiveSettings['quality'][];disabled:boolean}>()
const emit=defineEmits<{apply:[options:Pick<LiveSettings,'ratio'|'quality'|'seconds'>]}>()
const missing=computed(()=>props.ratios.map(r=>liveDimensions(props.settings,r).size)
 .filter(size=>!props.supportsSize(props.settings.seconds,size)))
const sizes=computed(()=>[...new Set(missing.value)].map(s=>s.replace('x','×')).join('、'))
const suggestion=computed(()=>{
 const candidates=[]
 for(const seconds of [props.settings.seconds])for(const quality of props.qualities)for(const ratio of liveRatios){
  if(ratio==='custom'||ratio==='1:1')continue
  const next={...props.settings,seconds,quality,ratio}
  const results=props.ratios.map(r=>liveDimensions(next,r))
  if(!results.every(d=>validLiveSize(d,quality)&&props.supportsSize(seconds,d.size)))continue
  const distance=results.reduce((n,d,i)=>n+Math.abs(Math.log(d.width/d.height/props.ratios[i])),0)/results.length
  const cost=(seconds===props.settings.seconds?0:10+Math.abs(seconds-props.settings.seconds))
   +(ratio===props.settings.ratio?0:3)+(quality===props.settings.quality?0:1)+distance
  const label=ratio==='original'?'原图':ratio
  candidates.push({cost,options:{ratio,quality,seconds},label:label+' · '+durationLabel(seconds)+' · '+quality+'P',size:[...new Set(results.map(d=>d.size.replace('x','×')))].join('、')})
 }
 return candidates.sort((a,b)=>a.cost-b.cost)[0]
})
</script>
<template>
 <div v-if="ratios.length&&missing.length" class="profile-hint" role="status">
  <div>
   <strong>{{missing.length}} 张图的输出尺寸未验证</strong>
   <div>{{durationLabel(settings.seconds)}} · {{sizes}}。<template v-if="suggestion">可用尺寸 {{suggestion.size}}。</template></div>
   <div v-if="ratios.length>1&&!suggestion">请先单选一张图验证所需尺寸，每种尺寸只需验证一次。</div>
  </div>
  <button v-if="suggestion" type="button" :disabled="disabled" @click="emit('apply',suggestion.options)">切换到 {{suggestion.label}}</button>
 </div>
</template>
<style scoped>
.profile-hint{display:flex;align-items:center;flex-wrap:wrap;gap:6px 12px;flex:1 0 100%;padding:10px 12px;border:1px solid var(--lg-edge);background:var(--lg-raised);color:var(--lg-warn);line-height:1.6;font-size:12px;border-radius:9px;overflow-wrap:anywhere;box-sizing:border-box}
.profile-hint>div{flex:1 1 190px}
.profile-hint button{color:var(--lg-accent);background:var(--lg-field);font:inherit;font-weight:600;border:1px solid var(--lg-accent);border-radius:7px;cursor:pointer;padding:7px 10px}
.profile-hint button:hover{background:var(--lg-tint)}
</style>

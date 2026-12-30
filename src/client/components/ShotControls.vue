<script setup lang="ts">
import {regions,type Controls,type Region} from '../../shared/shot-settings'
const props=defineProps<{value:Controls;scene:boolean}>()
const emit=defineEmits<{change:[Controls]}>()
function change(region:Region,event:Event){
 const controls={...props.value},v=(event.target as HTMLSelectElement).value
 if(v==='锁定'||v==='调整')controls[region]=v
 else delete controls[region]
 emit('change',controls)
}
</script>
<template>
 <div class="shot-locks">
  <label v-for="r in regions" :key="r">{{r}}
   <select :aria-label="r+'设置'" :class="{explicit:value[r]}" :value="value[r]??''" @change="change(r,$event)">
    <option value="">跟随动作</option><option>锁定</option><option v-if="!scene||r==='光影'||r==='背景'||value[r]==='调整'">调整</option>
   </select>
  </label>
 </div>
</template>
<style scoped>
.shot-locks{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px 5px}
.shot-locks label{display:grid;gap:4px;font-size:12px;color:var(--lg-secondary)}
.shot-locks select{width:100%;min-width:0;height:32px;border:1px solid var(--lg-line);border-radius:6px;background:var(--lg-field);font-size:12px;padding:0 2px}
.shot-locks .explicit{background:var(--lg-raised);color:var(--lg-accent);border-color:var(--lg-accent)}
</style>

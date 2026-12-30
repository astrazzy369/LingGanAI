<script setup lang="ts">
import {computed,ref} from 'vue'
import {blankSkill,markdown,parseSkill,type Skill,type SkillRow} from '../../../shared/skills'
import RuleDiff from './RuleDiff.vue'
const props=defineProps<{canvas?:boolean;items:SkillRow[];active:string;busy:boolean}>()
defineEmits<{edit:[skill:Skill]}>()
const library=props.canvas?'canvas':'studio'
const groups=props.canvas?{photo:'画布图片与识图',copy:'画布文字',live:'画布视频',all:'画布全部'}:{photo:'图片与规划',copy:'文案与标题',live:'Live 图',all:'全部模块'}
const group=ref<keyof typeof groups>('photo')
const other=ref<Skill[]>([]),label=ref(''),error=ref('')
function inScope(s:Skill){
 return group.value==='all'||s.stages.some(k=>({photo:['observe','plan','image','redo','check','vision','locate'],copy:['copy','title'],live:['video'],all:[] as string[]})[group.value].includes(k))
}
function source(s?:Skill){
 if(!s)return ''
 const clean=Object.fromEntries(Object.keys(blankSkill()).map(k=>[k,s[k as keyof Skill]]))
 return markdown(clean as Skill)
}
function download(){
 const data=JSON.stringify({library,release:props.active,scope:group.value,rules:props.items.filter(inScope).map(source)})
 const link=document.createElement('a')
 link.href=URL.createObjectURL(new Blob([data],{type:'application/json'}))
 link.download='skills-'+group.value+'-'+props.active+'.json'
 link.click()
 setTimeout(()=>URL.revokeObjectURL(link.href),1000)
}
async function compare(e:Event){
 const input=e.target as HTMLInputElement,f=input.files?.[0]
 if(!f)return
 input.value='';error.value='';label.value='';other.value=[]
 try{
  const pack=JSON.parse(await f.text())
  if(!Object.hasOwn(groups,pack.scope)||!Array.isArray(pack.rules)||typeof pack.release!=='string')throw Error('请使用技能库导出的模块文件')
  const rows:Skill[]=pack.rules.map((s:string)=>parseSkill(s))
  if((pack.library&&pack.library!==library)||rows.some(r=>r.modules.some(m=>(m==='commerce')!==!!props.canvas)))throw Error('文件包含其他技能库的规则，请检查适用模块')
  if(new Set(rows.map(s=>s.name)).size!==rows.length)throw Error('文件内存在重复技能')
  group.value=pack.scope
  other.value=rows
  label.value=pack.release
 }catch(err){error.value=(err as Error).message}
}
const differences=computed(()=>{
 if(!label.value)return []
 const here=new Map(props.items.filter(inScope).map(s=>[s.name,s]))
 const there=new Map(other.value.filter(inScope).map(s=>[s.name,s]))
 return [...new Set([...here.keys(),...there.keys()])].map(name=>{
  const next=there.get(name),old=here.get(name)
  return {name,next,before:source(old),after:source(next),title:(next||old)?.title}
 }).filter(r=>r.before!==r.after)
})
</script>
<template>
 <details class="bridge">
  <summary>跨环境 Skill 对比与同步 · 本站 {{ active }}</summary>
  <p>在来源站导出模块，在目标站打开文件。对比只在浏览器内进行。按需选一条载入编辑器，核对后保存草稿并发布。仅本站有的规则保留，跨模块共用规则会影响其全部适用阶段。</p>
  <select v-model="group" @change="label=''"><option v-for="(name,key) in groups" :key="key" :value="key">{{name}}</option></select>
  <button :disabled="busy||!items.length" @click="download">导出本站已发布规则</button>
  <label>对比来源文件 <input type="file" accept=".json" @change="compare"/></label>
  <p v-if="error" role="alert">{{ error }}</p>
  <p v-if="label">来源 {{ label }} · {{ differences.length }} 条差异</p>
  <details v-for="d in differences" :key="d.name">
   <summary>{{ d.title }} · {{ d.name }} · {{ !d.before?'来源新增':!d.after?'仅本站有':'内容不同' }}</summary>
   <RuleDiff :before="d.before" :after="d.after"/>
   <button v-if="d.next" :disabled="busy" @click="$emit('edit',d.next)">载入来源版本并核对</button>
  </details>
 </details>
</template>
<style scoped>
.bridge{padding:14px 16px;border:1px solid #ffffff24;border-radius:10px;margin:12px 0;overflow-wrap:anywhere}
summary{cursor:pointer;color:#86e6f6}details details{padding:10px 0}button,select{margin:8px 12px 8px 0}
</style>

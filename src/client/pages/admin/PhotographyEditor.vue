<script setup lang="ts">
import {computed,ref,watch} from 'vue'
import {axisNames} from '../../../shared/natural-reshoot'
import type {Photography} from '../../../../server/prompts/photography'

const props=defineProps<{initialSubject?:string;initialMotion?:string}>()
const body=defineModel<string>({required:true})
const emit=defineEmits<{sample:[json:string]}>()
const read=()=>JSON.parse(body.value) as Photography
const choices:Record<string,string>={'subtle-gentle':'轻微动态 · 轻柔','subtle-moderate':'轻微动态 · 适中','camera-gentle':'镜头运动 · 轻柔','camera-moderate':'镜头运动 · 适中','product-gentle':'商品展示 · 轻柔','product-moderate':'商品展示 · 适中'}
const requested=props.initialMotion??''
const fromLive=Object.hasOwn(choices,requested)
const rules=ref(read()),profile=ref(props.initialSubject?.split(' / ')[0]||'服装穿搭'),strength=ref('适中'),motion=ref(fromLive?requested:'subtle-gentle')
const current=computed(()=>rules.value.profiles[profile.value])
const parentProfile=computed(()=>profile.value.split(' · ')[0])
const directions=computed(()=>current.value.motion?.[motion.value])
const lists={scenes:'场景',pose:'展示动作',hand:'手部锁定',face:'面部锁定',standard:'统一商品',standardHand:'统一商品且锁定手部'}
const extras={environment:'环境与光影',composition:'构图',planning:'图片规划',negative:'避免出现',liveZh:'Live 中文',liveEn:'Live 英文'}
const names:Record<keyof Photography['shared'],string>={
 reshootCommon:'商品保护',reshootPlanner:'图片规划',reshootFinal:'生图执行',angles:'镜头角度',framing:'取景方式',light:'光线',stable:'锁定光影',newLight:'指定光影',ambient:'自然光影',close:'特写边界',eye:'眼部边界',lockedBody:'姿势锁定',lockedHand:'手部锁定',eyeScene:'美甲美睫环境',eyePose:'美甲美睫动作',space:'换景要求',move:'主体变化',camera:'机位联动',crop:'构图联动',planned:'执行已规划场景',mild:'轻微',medium:'适中',large:'较大',planNote:'规划说明',executeNote:'执行说明',general:'通用商品',safety:'保真约束',place:'选景引导',fallback:'重复场景处理',repair:'规划修正',weak:'变化不足的词语',staged:'模板化场景的词语',site:'有效环境元素'
}
watch([profile,strength,motion],()=>emit('sample',JSON.stringify({profile:profile.value,strength:strength.value,motion:motion.value})),{immediate:true})
watch(body,()=>{if(JSON.stringify(rules.value)!==body.value)rules.value=read()})
watch(rules,()=>{body.value=JSON.stringify(rules.value)},{deep:true})
function lines(e:Event){return (e.target as HTMLTextAreaElement).value.split('\n')}
function updateShared(key:keyof Photography['shared'],e:Event){
 const value=lines(e)
 Object.assign(rules.value.shared,{[key]:Array.isArray(rules.value.shared[key])?value:value.join('')})
}
function move(i:number){
 const list=current.value.priority!
 list.splice(i-1,0,...list.splice(i,1))
}
</script>
<template>
 <div class="photography">
  <p class="data-help">发布后只影响新提交的任务。逐行填写候选项，每行一条，不能留空行。分组未列出的设置沿用所属大类。</p>
  <div class="options">
   <label>拍摄类目<select v-model="profile"><option v-for="(_,k) in rules.profiles" :key="k">{{k}}</option></select></label>
   <label>图片变化幅度<select v-model="strength"><option v-for="(_,k) in rules.goals" :key="k">{{k}}</option></select></label>
   <label>Live 动作与幅度<select v-model="motion"><option v-for="(name,k) in choices" :key="k" :value="k">{{name}}</option></select></label>
  </div>
  <details v-if="directions" :open="fromLive"><summary>Live · {{profile}} · {{choices[motion]}}</summary>
   <label>中文动作指令 · 审阅稿<textarea rows="4" v-model="directions.zh" maxlength="600"/></label>
   <label>MiniMax 英文动作指令 · 执行稿<textarea lang="en" rows="5" v-model="directions.en" maxlength="600"/></label>
   <p class="data-help">高级识图与动作规划、镜头和分镜组装可在 Skill 技能库的「Live 分阶段」中编辑。</p>
  </details>
  <p v-else-if="profile!==parentProfile&&rules.profiles[parentProfile]?.motion" class="data-help">
   该分组使用「{{parentProfile}}」的 Live 动作。
   <button type="button" class="secondary-button" @click="profile=parentProfile">查看所属大类</button>
  </p>
  <details v-if="rules.capture"><summary>图片与整篇 · 手机实拍及拍摄规划</summary>
   <p class="data-help">以下是各类目共用的拍摄要求。图片生成和整篇配图的规则可在创作 Skill 的「图片规则」中编辑。</p>
   <label>拍摄关系与可见范围<textarea rows="5" v-model="rules.capture.method" maxlength="600"/></label>
   <label>现场光线与手机曝光<textarea rows="5" v-model="rules.capture.light" maxlength="600"/></label>
   <label>环境与使用状态<textarea rows="4" v-model="rules.capture.scene" maxlength="600"/></label>
   <label>拍摄规划<textarea rows="4" v-model="rules.capture.planner" maxlength="600"/></label>
   <label>出图执行<textarea rows="4" v-model="rules.capture.final" maxlength="600"/></label>
   <label>逐张取景重点（每行一项）<textarea rows="5" :value="rules.capture.focus.join('\n')" @input="rules.capture.focus=lines($event)"/></label>
   <template v-if="rules.capture.intent">
    <label>拍摄意图 · 规划<textarea rows="4" v-model="rules.capture.intent.planner" maxlength="600"/></label>
    <label>拍摄意图 · 景别<textarea rows="4" v-model="rules.capture.intent.framing" maxlength="600"/></label>
    <label>拍摄意图 · 姿态<textarea rows="4" v-model="rules.capture.intent.pose" maxlength="600"/></label>
    <label>拍摄意图 · 执行<textarea rows="4" v-model="rules.capture.intent.final" maxlength="600"/></label>
    <label>拍摄重点（每行一项）<textarea rows="5" :value="rules.capture.intent.emphasis.join('\n')" @input="rules.capture.intent.emphasis=lines($event)"/></label>
   </template>
  </details>
  <details :open="!fromLive"><summary>自然重拍 · {{profile}}</summary>
   <template v-if="current.priority">
    <p class="data-help">点击向前移动一位。角度和构图随图序交替，用户锁定项优先。</p>
    <div class="order"><button v-for="(axis,i) in current.priority" :key="axis" type="button" class="secondary-button" :disabled="!i" @click="move(i)">{{i+1}} {{axisNames[axis]}} {{i?'↑':''}}</button></div>
    <label class="first"><input type="checkbox" v-model="current.cameraFirst">轻微变化时优先调整镜头</label>
   </template>
   <template v-for="(label,k) in lists" :key="k"><label v-if="current[k]">{{label}}<textarea rows="4" :value="current[k]?.join('\n')" @input="current[k]=lines($event)"/></label></template>
  </details>
  <details v-if="current.priority"><summary>类目补充要求（可选）</summary>
   <label v-for="(label,k) in extras" :key="k">{{label}}<textarea rows="2" v-model="current[k]" maxlength="600"/></label>
  </details>
  <details><summary>全类目共享规则与规划校验</summary>
   <p class="data-help">每档目标为变化项数，取值 1 到 4，三档须依次递增。</p>
   <div class="options"><label v-for="(_,k) in rules.goals" :key="k">{{k}}<input type="number" min="1" max="4" v-model.number="rules.goals[k]"></label></div>
   <label v-for="(value,k) in rules.shared" :key="k">{{names[k]}}<textarea :rows="Array.isArray(value)?5:2" :value="Array.isArray(value)?value.join('\n'):value" @input="updateShared(k,$event)"/></label>
  </details>
 </div>
</template>
<style scoped>
.photography{display:grid;gap:12px;min-width:0}
.options{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,185px),1fr));gap:10px}
summary{cursor:pointer;font-weight:600;padding:10px 0}
details{border-top:1px solid #8884}
label{display:grid;gap:5px;margin:8px 0}
.order,.first{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
.first input{width:auto}
textarea{resize:vertical;line-height:1.6}
</style>

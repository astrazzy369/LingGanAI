<script setup>
import {Handle,Position} from '@vue-flow/core'
import {Copy,Trash2,X,Plus,Sparkles,Film,ScanEye,PenLine,Brush,Bot} from 'lucide-vue-next'
import {kinds,asText} from '../fusion.mjs'
import Dialogue from './Dialogue.vue'
import NodePanel from './NodePanel.vue'
import {ref} from 'vue'
import {computed} from 'vue'
import VideoModelPicker from './VideoModelPicker.vue'
import ModelPicker from './ModelPicker.vue'
import {draftText} from '../h3-draft.mjs'
import {h3,videos,ratios} from '../video-profiles.mjs'
import {mediaBlob} from './studio.js'
const converting=ref(false),audioError=ref('')
async function silent(file){
 if(converting.value)return
 converting.value=true;audioError.value=''
 try{
  const url=URL.createObjectURL(await mediaBlob('silent-video',{file}))
  const a=document.createElement('a')
  a.href=url;a.download='画布视频-静音.mp4';a.click()
  setTimeout(()=>URL.revokeObjectURL(url),60000)
 }catch(e){audioError.value=e.message}finally{converting.value=false}
}
const props=defineProps(['candidates','reason','hint','maxInputs','zoom','locked','example','id','type','data','values','busy','pending','active','name'])
const selected=computed(()=>props.data.route||props.candidates?.[0]?.model)
const config=computed(()=>{
 const opts=choices.value.find(c=>c.model===selected.value)?.options
 const draft=videos[props.data.model]??videos.offline
 return {resolutions:opts?.qualities.length?opts.qualities.map(q=>q+'p'):draft.resolutions,
  seconds:opts?.seconds||Array.from({length:draft.max-draft.min+1},(_,i)=>draft.min+i),
  ratios:opts?.ratios.length?opts.ratios:ratios,firstLast:opts?.firstLast}
})
function choose(route){
 const row=choices.value.find(c=>c.model===route)
 Object.assign(props.data,{route,model:row.profile})
 if(row.profile==='wenxi')props.data.referenceMode=true
 emit('edit')
}
const choices=computed(()=>{
 if(!props.candidates)return []
 const reason=props.reason
 if(!reason||!reason.startsWith('上游不可用'))return props.candidates
 return props.candidates.map(row=>row.reason||row.status==='已生成'?row:{...row,status:'需调整',issue:reason})
})
const issue=computed(()=>choices.value.find(c=>c.model===selected.value)?.issue)
const emit=defineEmits(['frames','resize','attach','edit','clone','remove','input','ports','run','paint','expand','copy','resume','show'])
const icons={agent:Bot,ai:PenLine,vision:ScanEye,video:Film,paint:Brush}
</script>
<template>
<NodePanel :reason="reason===issue?'':reason" :hint="hint" class="job" :class="{active}" :type="type" :name="kinds[type]" :size="data.panelSize" :zoom="zoom" :locked="locked" @resize="$emit('resize',$event)">
 <small v-if="data.group" style="color:#8061bb">{{data.group}}</small>
 <header><component :is="icons[type]"/><b>{{kinds[type]}}</b><button title="复制节点" class="nodrag" @click="$emit('clone')"><Copy/></button><button title="移除节点" class="nodrag" @click="$emit('remove')"><Trash2/></button></header>
 <input class="nodrag" maxlength="60" v-model="data.label" @input="$emit('edit')" aria-label="步骤名称">
 <div class="pin" v-for="(key,i) in data.inputs">
  <Handle type="target" :id="'p'+i" :position="Position.Left"/>
  <button class="nodrag" @click="$emit('input',i)"><img loading="lazy" decoding="async" v-if="values[key]?.file" :src="'/api/v1/commerce/file/'+values[key].file"><Plus v-else/>{{key?name(key):'连接图片 '+(i+1)}}</button>
  <button class="nodrag" v-if="key" @click="data.inputs[i]='';$emit('edit')"><X/></button>
 </div>
 <div class="nodrag" v-if="['vision','agent','video'].includes(type)">
  <button :disabled="data.inputs.length>=maxInputs" @click="$emit('ports',1)">＋ 图片</button>
  <button :disabled="data.inputs.length<=(type==='vision'?1:0)" @click="$emit('ports',-1)">－ 图片</button>
 </div>
 <div class="pin words"><Handle type="target" id="words" :position="Position.Left"/>
  <small v-if="!data.links.length">接入文字、提示词或 Skill</small>
  <button class="nodrag" v-for="(k,i) in data.links" @click="data.links.splice(i,1);$emit('edit')">{{name(k)}} ×</button>
 </div>
 <textarea class="nodrag nowheel" :class="{panelEditor:!values[id]?.text&&!values[id]?.file&&!(type==='video'&&example&&!pending)}" v-model="data.prompt" maxlength="1500" @input="$emit('edit')" placeholder="填写本步要求"/>
 <ModelPicker v-if="type!=='video'" :type="type" :data="data" :locked="locked" @edit="$emit('edit')"/>
 <div v-if="type==='video'" class="nodrag">
  <div class="videoConfig">
   <template v-if="!choices.some(c=>!c.disabled)">
    <a href="/app/settings/models" target="_blank" rel="noopener">＋ 配置视频模型 ↗</a>
    <small>可先保存草稿和预览已有视频。</small>
   </template>
   <VideoModelPicker v-else :model="selected" :items="choices" :id="id" :locked="locked" @choose="choose"/>
   <label v-if="config.firstLast||data.firstLast"><input type="checkbox" v-model="data.firstLast" @change="$emit('edit')"> 按首尾帧提交两张图</label>
   <div class="specs">
    <label>画质<select v-model="data.resolution" @change="$emit('edit')"><option v-if="!config.resolutions.includes(data.resolution)" disabled>{{data.resolution}}</option><option v-for="r in config.resolutions">{{r}}</option></select></label>
    <label>画幅<select v-model="data.ratio" @change="$emit('edit')"><option v-if="!config.ratios.includes(data.ratio)" disabled>{{data.ratio}}</option><option v-for="r in config.ratios">{{r}}</option></select></label>
    <label>时长<select v-model="data.seconds" @change="$emit('edit')"><option v-if="!config.seconds.includes(data.seconds)" disabled :value="data.seconds">{{data.seconds}} 秒</option><option v-for="t in config.seconds" :value="t">{{t}} 秒</option></select></label>
   </div>
   <label v-if="h3(data.model)&&(data.referenceMode||data.inputs.length!==1||data.refs?.length||data.ratio!=='3:4'||data.seconds!==5||data.execution)">H3 英文执行稿{{data.h3Script?(data.execution?.trim()?' · 已自定义':' · 已自动匹配'):''}}
    <textarea class="nowheel" maxlength="16000" :value="data.execution || draftText(data)" @input="data.execution=$event.target.value;$emit('edit')" placeholder="中文保留供审阅，英文要求可直接使用上方输入"/>
   </label>
   <template v-if="h3(data.model)&&data.h3Script">
    <small>仅执行英文稿，{{data.links.length?'上游文字不会自动翻译，':''}}保留中文原稿供审阅。</small>
    <button v-if="data.execution" type="button" @click="data.execution='';$emit('edit')">恢复模板英文稿</button>
   </template>
   <button v-for="(k,i) in data.refs" @click="data.refs.splice(i,1);$emit('edit')">{{name(k)}} ×</button>
   <label v-if="!data.refs||data.refs.length<2">添加参考视频或音频<input type="file" accept=".mp4,.mp3" @change="$emit('attach',$event.target.files[0]);$event.target.value=''"></label>

  </div>
  <Dialogue :shot="data" @change="$emit('edit')"/>
 </div>
 <select v-if="type==='paint'" aria-label="重绘参考比例" class="nodrag" v-model="data.ratio" @change="$emit('edit')"><option v-for="k in ['3:4','1:1','4:3','9:16','16:9']">{{k}}</option></select>
 <button v-if="type==='paint'" class="nodrag" :disabled="!values[data.inputs[0]]?.file" @click="$emit('paint')">{{data.strokes.length?'修改选区 · '+data.strokes.length+' 笔':'涂抹重绘区域'}}</button>
 <div v-if="values[id]?.text" class="nodrag nowheel">
  <pre>{{values[id].text}}</pre>
  <button v-if="type==='agent'" @click="$emit('expand')">展开为可编辑工作流</button>
  <button @click="$emit('copy')">复制输出</button>
 </div>
 <div class="nodrag" v-else-if="values[id]?.file">
  <video preload="none" v-if="type==='video'" class="nowheel" :src="'/api/v1/commerce/file/'+values[id].file" controls playsinline/>
  <img loading="lazy" decoding="async" v-else class="output" :src="'/api/v1/commerce/file/'+values[id].file" @click="$emit('show')">
  <a :href="'/api/v1/commerce/file/'+values[id].file+'?download'">{{type==='video'?'下载原片':'下载成品'}}</a>
  <button v-if="type==='video'" :disabled="converting" @click="silent(values[id].file)">{{converting?'处理中…':'下载静音版'}}</button>
  <small v-if="audioError">{{audioError}}</small>
 </div>
 <small v-else-if="type==='video'&&values[id]?.hit?.resumable">已保留原视频任务，请核对原记录</small>
 <div v-else-if="!pending&&example&&type==='video'&&!values[id]?.hit" class="nodrag"><video preload="none" muted controls playsinline :src="'/api/v1/gallery?file='+example"/><small>模板示例 · 待生成</small></div>
 <small v-else-if="type!=='video'||pending||values[id]?.hit">{{pending?(type==='video'?'视频后台处理中，可离开画布':'处理中…'):values[id]?.hit?'已暂停，请核对记录':values[id]?.issue||'就绪 · 运行前确认'}}</small>
 <button class="nodrag" v-if="type==='video'&&(values[id]?.file||example)&&!pending" :disabled="locked" @click="$emit('frames')">提取关键帧 · 创建分析节点</button>
 <button class="nodrag" v-if="type==='video'&&choices.some(c=>!c.disabled)&&values[id]?.hit?.status==='unknown'&&values[id].hit.resumable" :disabled="locked" @click="$emit('resume')">查询原视频任务</button>
 <button class="primary nodrag" v-else :disabled="busy||pending||!!issue||!!values[id]?.hit||!!values[id]?.issue" @click="$emit('run')"><Sparkles/>{{values[id]?.hit?.status==='complete'?'已完成':'运行此节点'}}</button>
 <Handle v-if="asText(type)||type==='paint'||type==='video'" type="source" :position="Position.Right"/>
</NodePanel>
</template>
<style scoped>
.videoConfig,.videoConfig label{display:grid;gap:6px;min-width:0}
.videoConfig{gap:12px;margin-bottom:12px}
.videoConfig .specs{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px}
.videoConfig select,.videoConfig input{min-width:0;width:100%}


.job{width:346px;padding:16px;border:1px solid var(--lg-line);border-radius:18px;background:var(--lg-surface);display:grid;grid-template-columns:100%;gap:10px;font-size:13px;box-shadow:0 6px 24px #2224430b}
.job.active{border-color:var(--lg-accent);box-shadow:0 0 0 3px color-mix(in srgb,var(--lg-accent) 19%,transparent)}
header,.pin{display:flex;align-items:center;gap:5px}header b{flex:1;font-size:15px}header>svg{color:var(--lg-accent)}
button:not(.primary){border:none;background:transparent;padding:4px 7px;font-size:13px;overflow:hidden;text-overflow:ellipsis}
.pin{position:relative;background:var(--lg-raised);padding:6px;border-radius:9px;flex-wrap:wrap}
.pin img{width:34px;height:34px;object-fit:cover;border-radius:6px}
.words{background:var(--lg-raised);color:var(--lg-accent)}
.pin :deep(.vue-flow__handle){left:-17px}
.words :deep(.vue-flow__handle){background:var(--lg-accent-fill)}
textarea,input,select{font-size:13px;padding:8px}textarea{height:84px}
textarea.panelEditor{height:var(--preview-height);min-height:68px}
pre{white-space:pre-wrap;word-break:break-word;overflow:auto;height:calc(175px + var(--preview-delta));font:inherit;line-height:1.6}
video,.output{width:100%;height:calc(240px + var(--preview-delta));object-fit:contain;display:block}
</style>
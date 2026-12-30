<script setup>
import PlanPrice from './PlanPrice.vue'
import Dialogue from './Dialogue.vue'
import {alternatives,routeLabel} from '../model-routing.mjs'
import {mediaBlob,displayModel,checkQuote,pricing} from './studio.js'
import {computed,ref,watch,onBeforeUnmount,nextTick} from 'vue'
import Brand from './Brand.vue'
import {aspects,frameSize,fonts,active,sourceLimit,movements,transitions,videoSizes,movieEdit,musicTitles} from '../core.mjs'
import {Type,Palette,Clapperboard,Play,Plus,Trash2,ChevronLeft,ChevronRight,GripVertical,Check,Film,Sparkles,AudioLines,MonitorUp,Music2,Download} from 'lucide-vue-next'
const props=defineProps(['project','target','edit','busy','bound','failed','voiceReady','brands','models','call'])
const emit=defineEmits(['save','resume','refresh'])
const list=computed(()=>props.edit.clips),at=ref(0),drag=ref(null)
const shot=computed(()=>list.value[at.value])
const sum=items=>items.reduce((n,s)=>n+s.seconds,0)
const aiCount=computed(()=>list.value.filter(s=>s.ai).length)
const unavailable=m=>!m.options.maxImages||m.options.ratios.length>0&&!m.options.ratios.includes('3:4')
const videoChoices=computed(()=>alternatives(pricing.value,'video'))
const current=computed(()=>videoChoices.value.find(r=>r.route===shot.value?.ai?.model))
const resolutions=computed(()=>current.value?.options?.qualities.length?current.value.options.qualities.map(q=>q+'p'):videoSizes)
const sourceSeconds=computed(()=>shot.value?.ai?.seconds||5)
function model(value){
 if(!value){delete shot.value.ai;return}
 const opts=videoChoices.value.find(r=>r.route===value).options
 const seconds=opts.seconds.find(n=>n>=shot.value.seconds)||opts.seconds[0]
 shot.value.ai={take:1,direction:'',...shot.value.ai,offset:0,resolution:(opts.qualities[0]||480)+'p',seconds,model:value}
}
watch([()=>shot.value?.seconds,sourceSeconds],([seconds,duration])=>{
 const ai=shot.value?.ai
 if(ai&&seconds+ai.offset>duration)ai.offset=Math.max(0,duration-seconds)
})
const total=computed(()=>sum(list.value))
const start=i=>sum(list.value.slice(0,i))
const choices=computed(()=>Array.from({length:sourceLimit(props.project)},(_,i)=>i+1).filter(i=>file(i)))
function file(i){
 const p=props.project
 return p.config.counts[0]?(original.value.refs['image-'+i]||active(p,'image-'+i)?.file):p.config.sources[i-1]
}
const original=computed(()=>active(props.project,props.target))
const player=ref(),url=ref(''),working=ref(false),error=ref(''),track=ref()
const initial=JSON.stringify(movieEdit(props.project,props.target))
const dirty=computed(()=>JSON.stringify(props.edit)!==initial)
let generation=0
function clear(){
 generation++
 if(trackUrl.value)URL.revokeObjectURL(trackUrl.value)
 trackUrl.value=''
 if(url.value)URL.revokeObjectURL(url.value)
 url.value='';error.value=''
}
onBeforeUnmount(clear)
watch(()=>props.edit,clear,{deep:true,flush:'sync'})
const tab=ref(1),style=ref(0),length=ref(10),engine=ref('local'),draft=ref(null),trackUrl=ref(''),uploader=ref()
const tabs=['智能脚本','分镜编辑','原声与音乐','字幕样式','品牌资产','高清导出']
const mix=computed(()=>props.edit.mix)
const voiceUpload=ref()
const modes={original:'模型原声',silent:'关闭原声',upload:'上传配音'}
const audioMode=computed(()=>mix.value.voice?'legacy':mix.value.soundMode||'original')
const hasForeground=computed(()=>audioMode.value==='original'?aiCount.value>0:audioMode.value!=='silent')
const soundLabel=computed(()=>modes[audioMode.value]||'历史配音')
function chooseAudio(mode){
 if(mode==='upload'&&!mix.value.voiceTrack){voiceUpload.value.click();return}
 Object.assign(mix.value,{voice:false,soundMode:mode})
}
const dims=w=>frameSize(w,mix.value.aspect).join(' × ')
const base=()=>({id:props.project.id,revision:props.project.revision,target:props.target})
const locked=computed(()=>working.value||props.busy)
watch([style,length,engine],()=>{draft.value=null;error.value=''})
async function plan(confirm){
 working.value=true;error.value=''
 try{
  if(confirm)checkQuote(draft.value)
  draft.value=await props.call('script',{...base(),style:style.value,length:length.value,engine:engine.value,confirm})
 }catch(e){error.value=e.message;draft.value=null}
 finally{working.value=false;if(confirm)emit('refresh')}
}
function applyPlan(){
 at.value=0
 props.edit.clips=JSON.parse(JSON.stringify(draft.value.clips))
 props.edit.coverIndex=0
 draft.value=null
 tab.value=1
}
async function upload(e,voice=false){
 const f=e.target.files[0];e.target.value=''
 if(!f)return
 if(f.size>8*1024*1024){error.value='音频文件上限 8 MB';return}
 working.value=true;error.value=''
 try{
  const data=await new Promise((resolve,reject)=>{
   const r=new FileReader();r.onerror=()=>reject(Error('读取音频失败'))
   r.onload=()=>resolve(r.result.split(',')[1]);r.readAsDataURL(f)
  })
  const {track}=await props.call('music',{...base(),data})
  if(voice)Object.assign(mix.value,{voice:false,soundMode:'upload',voiceTrack:track,voiceName:f.name.slice(0,80)})
  else Object.assign(mix.value,{music:'upload',track,trackName:f.name.slice(0,80)})
 }catch(e){error.value=e.message}finally{working.value=false}
}
async function render(audio=false){
 clear()
 player.value?.pause()
 const id=++generation
 working.value=true;error.value=''
 try{
  const {project,target,edit}=props
  const blob=await mediaBlob(audio?'listen':'movie-preview',{id:project.id,revision:project.revision,target,edit})
  if(generation!==id)return
  if(audio){trackUrl.value=URL.createObjectURL(blob);return}
  url.value=URL.createObjectURL(blob)
  await nextTick()
  player.value?.play().catch(()=>{})
 }catch(e){if(generation===id)error.value=e.message}
 finally{working.value=false}
}
function pick(i){
 at.value=i
 if(player.value&&(!dirty.value||url.value)){player.value.pause();player.value.currentTime=start(i)+.23}
 nextTick(()=>track.value?.children[i]?.scrollIntoView({block:'nearest',inline:'nearest'}))
}
function change(from,to,mode){
 const rows=list.value,cover=rows[props.edit.coverIndex]
 if(mode==='add')rows.splice(to,0,{...JSON.parse(JSON.stringify(rows[from])),caption:'',narration:''})
 else if(mode==='remove')rows.splice(from,1)
 else if(from!==null&&to!==from)rows.splice(to,0,...rows.splice(from,1))
 props.edit.coverIndex=Math.max(0,rows.indexOf(cover))
 drag.value=null;pick(Math.min(to,rows.length-1))
}
</script>
<template>
<div class="cut">
 <div v-if="failed" class="bar grey"><span>上一次分镜未完成，可载入原设置并核对任务。</span><button @click="at=0;tab=1;emit('resume')">载入未完成分镜</button></div>
 <div class="steps">
  <button v-for="(name,i) in tabs" :class="{on:tab===i}" @click="tab=i" :disabled="working"><component :is="[Sparkles,Clapperboard,AudioLines,Type,Palette,MonitorUp][i]"/>{{name}}</button>
 </div>
 <div class="stage">
  <div class="monitor">
   <video v-if="url||!dirty" :src="url||'/api/v1/commerce/file/'+original.file" controls playsinline ref="player"/>
   <template v-else><img :src="'/api/v1/commerce/file/'+file(shot.photo)"><b v-if="shot.caption">{{shot.caption}}</b></template>
   <span>{{working?'正在合成…':url?'合成预览':dirty?'分镜草稿':'当前成片'}}</span>
  </div>
  <div class="tools" v-if="tab===1">
   <div class="bar"><h2><Clapperboard/> 镜头 {{at+1}} <small>{{start(at)}} – {{start(at)+shot.seconds}} 秒</small></h2>
    <button @click="edit.coverIndex=at" :class="{chosen:edit.coverIndex===at}"><Check v-if="edit.coverIndex===at"/>{{edit.coverIndex===at?'封面镜头':'设为封面'}}</button>
   </div>
   <small>锁定 {{project.config.sku}} · {{project.config.identity?.protect||project.config.name}} · 底图 {{shot.photo}}</small>
   <div class="row mode">
    <select aria-label="分镜视频模型" :value="shot.ai?.model||''" @change="model($event.target.value)">
     <option value="">本地运镜</option>
     <option v-if="shot.ai&&!current" :value="shot.ai.model" disabled>历史模型 · 仅复用原片</option>
     <option v-for="m in videoChoices" :value="m.route" :disabled="unavailable(m)">{{routeLabel(m)}}{{unavailable(m)?' · 不支持 3:4 单图':''}}</option>
    </select>
    <a v-if="!videoChoices.length" href="/app/settings/models" target="_blank" rel="noopener">配置视频模型 ↗</a>
   </div>
   <div class="two">
    <label>镜头底图<select v-model.number="shot.photo"><option v-for="i in choices" :value="i">{{project.config.counts[0]?'主图':'实拍'}} {{i}}</option></select></label>
    <label>时长<select v-model.number="shot.seconds"><option v-for="n in 5" :value="n">{{n}} 秒</option></select></label>
    <label>运镜<select v-model="shot.move"><option v-for="m in movements">{{m}}</option></select></label>
    <label>转场<select v-model="shot.transition"><option v-for="m in transitions">{{m}}</option></select></label>
   </div>
   <div v-if="shot.ai" class="ai">
    <div class="bar"><b>AI 视频 · 3:4</b><small>源片 {{sourceSeconds}} 秒，使用 {{shot.seconds}} 秒</small></div>
    <div class="two">
     <label v-if="current">源片时长<select v-model.number="shot.ai.seconds"><option v-for="s in current.options.seconds" :value="s">{{s}} 秒</option></select></label>
     <label>源片分辨率<select v-model="shot.ai.resolution"><option v-for="r in resolutions">{{r}}</option></select></label>
     <label>截取区间<select v-model.number="shot.ai.offset"><option v-for="i in Math.max(0,sourceSeconds+1-shot.seconds)" :value="i-1">{{i-1}} – {{i-1+shot.seconds}} 秒</option></select></label>
    </div>
    <input v-model="shot.ai.direction" maxlength="120" :placeholder="current?.options.promptStyle==='h3'?'H3 英文动作补充，例如 Hold the product still.':'动作补充，例如让光线缓慢扫过吊坠'" aria-label="动作补充">
    <Dialogue :shot="shot.ai"/>
    <div class="bar"><small>候选 {{shot.ai.take}} · 换候选可能计费</small>
     <button :disabled="shot.ai.take===1" @click="shot.ai.take--">上一版</button>
     <button @click="shot.ai.take++">新候选</button></div>
    <template v-if="!bound">
     <small>请先配置视频模型，也可以选择本地运镜。</small>
    </template>
   </div>
   <label>画面字幕 · {{[...shot.caption].length}} / 30<input placeholder="输入这一镜的字幕，可留空" v-model="shot.caption" maxlength="30"></label>
   <div class="row">
    <button :disabled="at===0" @click="change(at,at-1)"><ChevronLeft/>前移</button>
    <button :disabled="at===list.length-1" @click="change(at,at+1)">后移<ChevronRight/></button>
    <button :disabled="list.length===1" @click="change(at,at,'remove')"><Trash2/>删除</button>
   </div>
  </div>
  <div v-else-if="tab===0" class="tools">
   <div class="bar"><h2><Sparkles/> 规划商品脚本</h2><small>{{project.config.sku}} · {{project.config.name}}</small></div>
   <div class="row mode"><button v-for="(name,i) in ['新品发布','日常种草','细节展示']" :class="{chosen:style===i}" :disabled="locked" @click="style=i">{{name}}</button></div>
   <div class="two">
    <label>目标时长<select v-model.number="length" :disabled="locked"><option v-for="n in [6,10,15,20]" :value="n">{{n}} 秒</option></select></label>
    <label>脚本来源<select v-model="engine" :disabled="locked"><option value="local">本地编排 · 免费</option><option value="cloud">AI 规划 · 文本模型</option><option value="visual">AI 视觉分镜 · 逐图识别</option><option value="audit">成片商品一致性检查</option></select></label>
   </div>
   <small>{{engine==='local'?'按本款图片的中心对比度与纹理排序，结合商品资料编排。':engine==='visual'?'将本款可用底图缩略图和商品资料交给识图模型，逐图分析构图和镜头用途。':engine==='audit'?'抽取已保存成片每镜中间帧，对照对应实拍或锁定底图，核对形状、颜色、标识和细节。仅抽检，不覆盖每一帧。':'仅发送商品档案、图位描述和脚本要求，不发送图片。先查缓存，再确认费用。'}}</small>
   <button v-if="!draft?.consent" class="primary" :disabled="locked" @click="plan()">{{working?'准备中…':engine==='local'?'生成脚本草案':engine==='audit'?'核对成片检查计划':'核对 AI 脚本计划'}}</button>
   <div v-if="draft?.consent" class="grey"><p>{{displayModel(draft.model)}} · 新增 1 次{{draft.photos?'识图请求，含 '+draft.photos+' 张缩略图':'文本请求'}}。<PlanPrice :plan="draft"/>。不生成视频。</p><button class="primary" @click="plan(draft.consent)" :disabled="locked">确认调用 1 次</button></div>
   <template v-if="draft?.results"><b>版本 V{{project.slots[target].current+1}} · {{draft.source==='reuse'?'已复用检查':'抽检完成'}}</b>
   <div class="draft"><div v-for="r in draft.results" class="audit">
    <b>镜头 {{r.shot}}</b> <span v-for="(f,j) in r.flags" :class="{ink:f==='review'}">{{['形状','颜色','标识','细节'][j]}} {{({pass:'相符',review:'复核',unknown:'未知'})[f]}}　</span>
    <small>{{r.reason}}</small></div></div></template>
   <template v-if="draft?.clips">
    <b>{{draft.source==='reuse'?'已复用脚本':draft.source==='cloud'?'AI 脚本':'本地草案'}} · {{draft.clips.length}} 镜</b>
    <div class="draft">
     <div v-for="pic in draft.photos" class="row"><img :src="'/api/v1/commerce/file/'+file(pic.n)"><div>图 {{pic.n}} · {{pic.role}}<small>{{pic.reason}}</small></div></div>
     <div v-for="(s,i) in draft.clips" class="row"><img :src="'/api/v1/commerce/file/'+file(s.photo)"><div>{{i+1}} · {{s.caption}}<small>{{s.seconds}} 秒 · {{s.move}}　旁白「{{s.narration}}」</small></div></div>
    </div>
    <small>应用将替换当前分镜草稿并使用本地运镜，已保存版本不变。请核对规格与卖点。</small>
    <button :disabled="locked" @click="applyPlan">应用到时间线</button>
   </template>
  </div>
  <div v-else-if="tab===2" class="tools">
   <div class="bar"><h2><AudioLines/> 镜头声音</h2></div>
   <div class="row mode">
    <button v-for="(label,key) in modes" :class="{chosen:audioMode===key}" :disabled="locked" @click="chooseAudio(key)">{{label}}</button>
   </div>
   <input hidden ref="voiceUpload" type="file" accept=".mp3,.wav,.m4a" @change="upload($event,true)">
   <template v-if="audioMode==='original'">
    <small>{{aiCount?'保留 AI 镜头所选区间的原声。没有音轨的镜头保持安静。':'本地运镜没有原声。在分镜编辑中选择 AI 镜头并填写台词，或上传配音。'}}</small>
    <label>原声音量 {{mix.originalGain}}%<input type="range" v-model.number="mix.originalGain" min="0" max="100"></label>
   </template>
   <template v-else-if="audioMode==='upload'">
    <div class="bar"><small>{{mix.voiceName}}</small><button @click="voiceUpload.click()" :disabled="locked">更换配音</button></div>
    <small>配音从片头开始，与背景音乐分开调节。超出片长的部分自动截掉，短于片长时不循环。</small>
    <label>配音音量 {{mix.voiceGain}}%<input type="range" v-model.number="mix.voiceGain" min="0" max="100"></label>
   </template>
   <small v-else-if="audioMode==='legacy'">此版本使用旧版配音，可切换为模型原声或上传配音。</small>
   <small v-else>同时关闭背景音乐即可导出静音视频。</small>
   <div class="bar"><h2><Music2/> 背景音乐</h2><button @click="uploader.click()" :disabled="locked">导入音乐</button></div>
   <input hidden ref="uploader" type="file" accept=".mp3,.wav,.m4a" @change="upload">
   <div class="two">
    <label>配乐<select v-model="mix.music"><option v-for="(name,k) in musicTitles" :value="k" :disabled="k==='upload'&&!mix.track">{{k==='upload'&&mix.trackName?mix.trackName:name}}</option></select></label>
    <label>音乐音量 {{mix.musicGain}}%<input type="range" v-model.number="mix.musicGain" :disabled="mix.music==='off'" min="0" max="100"></label>
   </div>
   <label class="duck" v-if="hasForeground&&mix.music!=='off'"><input type="checkbox" v-model="mix.duck">原声或配音响起时自动降低音乐音量</label>
   <small>内置原创器乐循环，片尾自动淡出。仅导入有使用权的 MP3、WAV 或 M4A，最大 8 MB。</small>
   <button @click="render(true)" :disabled="locked||(!hasForeground&&mix.music==='off')">{{working?'正在合成…':'试听整条音轨'}}</button>
   <audio @play="player?.pause()" v-if="trackUrl" :src="trackUrl" controls autoplay class="w"/>
  </div>
  <div v-else-if="tab===3" class="tools">
   <h2><Type/> 字幕样式 · 镜头 {{at+1}}</h2>
   <input v-model="shot.caption" maxlength="30" placeholder="当前镜头字幕">
   <div class="row"><input v-model="shot.emphasis" maxlength="30" placeholder="高亮词 · 填写字幕中的原词"><input v-model="mix.accent" aria-label="高亮色" type="color" style="max-width:60px;padding:2px"></div>
   <small v-if="shot.emphasis&&!shot.caption.includes(shot.emphasis)" class="ink">当前字幕里没有此词</small>
   <div class="two">
    <label>风格<select v-model="mix.captionStyle"><option value="classic">渐变底</option><option value="bold">粗体色块</option><option value="clean">透明底</option></select></label>
    <label>字体<select :disabled="!!mix.brand" :value="mix.brand?.font||mix.font" @change="mix.font=$event.target.value"><option v-for="f in fonts">{{f}}</option></select></label>
    <label>位置<select v-model="mix.position"><option value="top">顶部</option><option value="middle">居中</option><option value="bottom">底部</option></select></label>
    <label>入场<select v-model="mix.animation"><option value="none">固定</option><option value="fade">淡入</option><option value="rise">上移</option></select></label>
    <label>字号 {{mix.size}}<input type="range" min="16" max="40" v-model.number="mix.size"></label>
    <label>描边 {{mix.outline}}<input type="range" min="0" max="5" v-model.number="mix.outline"></label>
   </div>
   <small>文字和高亮词按镜头设置，样式应用到全片。启用品牌后沿用品牌字体与高亮色。请合成预览核对。</small>
  </div>
  <Brand v-else-if="tab===4" :mix="mix" :brands="brands" :call="call" @refresh="emit('refresh')"/>
  <div v-else class="tools">
   <div class="bar"><h2><MonitorUp/> 高清导出</h2><small>{{mix.aspect}} · 24 fps</small></div>
   <div class="row mode"><button v-for="a in aspects" :class="{chosen:mix.aspect===a}" @click="mix.aspect=a">{{a}}</button></div>
   <small>小红书 3:4 · 竖屏 9:16 · 商品方图 1:1 · 横屏 16:9。比例不同的素材等比居中补底。</small>
   <div class="two">
    <button v-for="(w,i) in [540,810,1080,1440]" :class="{chosen:mix.width===w}" class="size" @click="mix.width=w"><b>{{['轻量','高清','全高清','超清'][i]}}</b>{{dims(w)}}</button>
   </div>
   <div class="grey"><b>{{total}} 秒 · H.264 MP4</b><small>{{hasForeground||mix.music!=='off'?'有声时 AAC 双声道 · 48 kHz':'无音轨'}} · {{list.length}} 个镜头</small></div>
   <small>预览短边 540 像素。导出从底图或已有源片重新渲染，低清源片放大后不会增加真实细节。修改尺寸不会请求新的 AI 源片。</small>
   <a class="btn" :href="'/api/v1/commerce/file/'+original.file+'?download'"><Download/> 下载已保存版本 · {{(original.width||540)+' × '+(original.height||720)}}</a>
   <small>点击下方按钮保存新版本，完成后在宣传视频卡片下载。</small>
  </div>
 </div>
 <div class="bar"><h2><Film/> 分镜时间线 · {{total}} 秒</h2><small>拖动调整顺序</small>
  <button :disabled="list.length>=9" @click="change(at,at+1,'add')"><Plus/>添加镜头 {{list.length}} / 9</button>
 </div>
 <div ref="track" class="strip">
  <button v-for="(s,i) in list" :key="i" :class="{chosen:i===at}" :style="{flexGrow:s.seconds}" draggable="true" @click="pick(i)" @dragstart="drag=i" @dragend="drag=null" @dragover.prevent @drop.prevent="change(drag,i)">
    <img draggable="false" :src="'/api/v1/commerce/file/'+file(s.photo)"><div><strong>{{i+1}} · {{s.seconds}}s {{i===edit.coverIndex?'封面':''}}</strong><small>{{s.ai?'AI · ':''}}{{s.move}}</small></div><GripVertical/>
  </button>
 </div>
 <span class="ink" v-if="error">{{error}}</span>
 <div class="bar actions"><small>{{dims(mix.width)}} · {{soundLabel}} · {{mix.music==='off'?'无配乐':musicTitles[mix.music]}}<br>{{aiCount?aiCount+' 个 AI 镜头 · 预览只使用已缓存源片':'本地渲染，不调用云端模型'}}</small>
  <div class="row"><button @click="render()" :disabled="busy||working">{{working?'正在合成…':'合成预览'}}<Play/></button>
  <button class="primary" :disabled="busy||working" @click="emit('save')">{{aiCount?'核对 AI 分镜计划':tab===5?'导出并保存版本':'保存为新版本'}}</button></div>
 </div>
</div>
</template>
<style scoped>
.steps{display:grid;grid-template-columns:repeat(6,1fr);background:var(--lg-raised);gap:4px;padding:4px;border-radius:11px}
.steps button{padding:8px 3px;background:transparent;border:1px solid transparent;color:var(--mut);font-weight:600}
.steps button.on{color:var(--red);background:var(--lg-field);border-color:var(--lg-line);box-shadow:0 2px 5px #2525370a}
.draft{max-height:200px;overflow:auto}.draft .row{padding:6px;border-bottom:1px solid var(--line);flex-wrap:nowrap}
.draft img{width:40px;height:50px;object-fit:cover;border-radius:6px}
.tools .size{display:grid;gap:2px;padding:12px}
.cut .duck{display:flex;align-items:center;gap:7px}.cut .duck input{width:16px}
.cut input[type=range]{padding:0}
.cut .tools{align-content:start}
@media(max-width:720px){.steps{grid-template-columns:repeat(2,1fr)}}
.cut,.tools,.cut label{display:grid;gap:14px;min-width:0}
.cut label{gap:6px;color:var(--lg-secondary);font-size:13px}
.cut select,.cut input{width:100%;min-width:0}
.stage{display:grid;grid-template-columns:42% minmax(0,1fr);gap:22px}
.monitor{background:#211e28;border-radius:13px;position:relative;display:grid;place-items:center;min-height:278px}
.monitor video,.monitor img{position:absolute;height:100%;width:100%;object-fit:contain;border-radius:12px}
.monitor span,.monitor b{position:absolute;background:#1b1926aa;color:white;font-size:12px;border-radius:6px;left:10px;top:10px;padding:5px 10px}
.monitor b{top:auto;bottom:10%;left:15%;right:15%;text-align:center;overflow-wrap:anywhere}
.cut .bar{margin:0;gap:8px}.cut h2{display:flex;align-items:center;gap:7px;margin:0}
.cut .actions{position:sticky;bottom:-26px;background:var(--lg-surface);padding:11px 0;border-top:1px solid var(--line);z-index:3}
.cut .tools{gap:9px}.cut .tools label{gap:3px}.tools select,.tools input{padding:6px 9px}
.two{display:grid;grid-template-columns:1fr 1fr;gap:12px}
.strip{display:flex;gap:7px;overflow-x:auto;padding-bottom:6px}
.strip button{flex:1 0 150px;height:auto;text-align:left;padding:6px;justify-content:space-between;cursor:grab}
.mode button{flex:1}.ai{background:var(--lg-raised);padding:10px;border-radius:10px;display:grid;gap:6px}.ai button{font-size:12px;padding:4px 8px}
.strip img{width:43px;height:57px;object-fit:cover;border-radius:5px}.strip svg{opacity:.45}
@media(max-width:720px){.stage{grid-template-columns:1fr}.cut .bar{flex-wrap:wrap}}
</style>

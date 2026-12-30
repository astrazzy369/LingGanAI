<script setup lang="ts">
import {computed,ref,onBeforeUnmount,nextTick} from 'vue'
import {api} from '../services/auth'
import {date} from '../services/admin'
const props=defineProps<{run:string}>()
type ImageRef={id:string;label:string;preview?:boolean}
type Call=Record<string,any>&{id:string;plan:boolean;sources:ImageRef[];outputs:ImageRef[]}
const dialog=ref<HTMLDialogElement>(),calls=ref<Call[]>([]),selected=ref(''),pending=ref(false),error=ref(''),message=ref('')
const traceKey=(c:Call)=>c.cached?c.id+'-'+c.ordinal:c.id
const row=computed(()=>calls.value.find(c=>traceKey(c)===selected.value))
const planner=computed(()=>row.value?.plan?row.value:[...calls.value].reverse().find(c=>c.plan&&!c.observe&&c.grp===row.value?.grp&&c.status==='succeeded'))
let controller:AbortController|undefined
function close(){controller?.abort();calls.value=[];selected.value='';message.value='';error.value='';pending.value=false}
onBeforeUnmount(close)
async function open(){
 close()
 const work=controller=new AbortController()
 dialog.value?.showModal()
 pending.value=true
 try{
  const data=await api<{calls:Call[]}>('/admin/points/prompt-trace?run='+encodeURIComponent(props.run),{signal:work.signal})
  if(work.signal.aborted)return
  calls.value=data.calls
  selected.value=props.run
 }catch(e){if(!work.signal.aborted)error.value=(e as Error).message}
 finally{if(!work.signal.aborted)pending.value=false}
}
function show(value:any){return typeof value==='string'?value:JSON.stringify(value,null,2)}
function preview(c:Call,x:ImageRef){return '/api/v1/admin/points/trace-asset?run='+encodeURIComponent(c.id)+'&asset='+encodeURIComponent(x.id)}
function broken(e:Event){const img=e.target as HTMLImageElement;img.alt='图片已失效或不可用'}
function changes(c:Call){
 try{
  const before=JSON.parse(c.raw)
  const diff=(c.checked?.shots??[]).flatMap((shot:Record<string,string>,i:number)=>Object.keys(shot).filter(k=>shot[k]!==before.shots?.[i]?.[k]).map(k=>({序号:i+1,字段:k,原值:before.shots?.[i]?.[k],采用:shot[k]})))
  if(before.roundDiversityBrief!==c.checked?.roundDiversityBrief)diff.unshift({字段:'整组要求',原值:before.roundDiversityBrief,采用:c.checked?.roundDiversityBrief})
  return diff.length?diff:'各字段一致'
 }catch{return '请对照原文与已采用的计划。'}
}
const money=(v:number|null)=>v==null?'待核对':'¥'+(v/1e6).toFixed(6)
async function copy(value:any){
 try{await navigator.clipboard.writeText(show(value));message.value='已复制'}
 catch{message.value='浏览器未允许自动复制，请选中文本复制'}
}
async function select(id:string){selected.value=id;message.value='';await nextTick();dialog.value?.scrollTo(0,0)}
</script>
<template>
<button type="button" class="secondary-button" @click="open">完整提示词追踪</button>
<Teleport to="body"><dialog ref="dialog" class="image-trace" aria-label="完整提示词追踪" @close="close">
 <header><strong>完整提示词追踪</strong><span role="status">{{message}}</span><button type="button" @click="dialog?.close()">关闭</button></header>
 <p v-if="pending">正在读取提交记录…</p><p role="alert" v-if="error">{{error}}</p>
 <template v-if="row">
  <nav><button v-for="c in calls" :key="traceKey(c)" :aria-pressed="selected===traceKey(c)" @click="select(traceKey(c))">{{c.plan?((c.observe?'主视觉识别':c.visualVersion?'看图规划':'文字规划')+(c.grp==null?'':' '+(c.grp+1))):'图片 '+((c.sourceIndex??calls.filter(x=>!x.plan).indexOf(c))+1)}} {{c.cached?'· 已复用':''}} · {{c.id.slice(0,8)}}</button></nav>
  <h3>{{row.model}} · {{date(row.at)}}</h3>
  <p v-if="row.cached">本阶段复用已验证的历史结果，本次没有请求模型。以下展示来源记录。</p>
  <p>上游请求号 {{row.external||'未返回'}}<br>调用 {{row.id}} · {{row.operation||'未记录派发'}} · {{row.status}} {{row.error}}</p>
  <p v-if="row.started">发出请求 {{date(row.started)}} · {{row.responded?'等待 '+((row.responded-row.started)/1000).toFixed(2)+' 秒':'尚无结束时间'}} · {{row.http?'HTTP '+row.http:row.connectionError||'未取得 HTTP 响应'}}</p>
  <p v-if="!row.cached">上游费用 {{money(row.micros)}}　预估 {{money(row.estimate)}}</p>
  <p v-if="!row.plan">请求 / 返回 {{row.requested??'—'}} / {{row.returned??'—'}} 张　{{row.size||'未指定'}} → {{row.received||'未记录'}}　过滤原图 {{row.echoes??'—'}} 张，重复 {{row.duplicates??'—'}} 张</p>
  <p v-if="row.plan" :class="{warning:row.inputTokens>=16000}">输入 {{row.inputTokens??'—'}} · 输出 {{row.outputTokens??'—'}} · 合计 {{row.totalTokens??'—'}} Token {{row.inputTokens>=16000?' · 高用量，请检查附件与重复规则':''}}</p>
  <section v-if="row.analysis"><h4>本次提示词 · {{row.analysis.before}} → {{row.analysis.after}} 字符</h4>
   <p>{{row.analysis.parts.map((p:any)=>(p.observation?'识别记录':p.role)+' '+p.chars).join(' · ')}}</p>
   <p>{{row.analysis.changes.join(' · ')}}</p>
   <p v-for="(a,i) in row.attachmentInfo||[]" :key="i" :class="{warning:a.fallback}">{{a.label}} · {{a.originalDimensions?.width}} × {{a.originalDimensions?.height}} → {{a.dimensions?.width}} × {{a.dimensions?.height}} {{a.fallback?'转换不可用，沿用原图':a.preview?'分析副本':'原图'}}</p>
  </section>
  <p v-if="!row.plan&&row.returned>row.requested" class="warning">多图返回 · 单次超预估 {{row.basis!=='tokens'&&row.micros!=null&&row.estimate!=null?money(Math.max(0,row.micros-row.estimate)):'待核账'}}</p>
  <template v-for="c in [row]" :key="c.id">
   <section v-for="group in [{name:'参考图',files:c.sources},{name:'返回结果',files:c.outputs}]" :key="group.name">
    <h4 v-if="group.files.length">{{group.name}} · {{group.files.length}} 张</h4>
    <div class="pictures"><figure v-for="(f,idx) in group.files" :key="f.id"><img :src="preview(c,f)" loading="lazy" alt="正在加载" @error="broken"><figcaption>{{f.label}}<template v-if="group.files===c.sources&&c.attachmentInfo?.[idx]"> · {{f.preview?'规划副本':'原图输入'}}<br><span v-if="c.attachmentInfo[idx].dimensions">{{c.attachmentInfo[idx].dimensions.width}} × {{c.attachmentInfo[idx].dimensions.height}} · </span>{{(c.attachmentInfo[idx].size/1024).toFixed(1)}} KiB</template></figcaption></figure></div>
   </section>
   <p v-if="!c.attempt">没有派发记录，无法确认是否提交。</p>
   <p v-if="c.plan&&!c.sources.length">本次规划没有图片附件记录。</p>
   <p><RouterLink v-if="c.feature!=='commerce'" :to="{path:'/admin/prompts',query:{feature:c.feature,area:c.scope?.area,subject:c.scope?.subject}}" target="_blank">编辑此阶段模板 ↗</RouterLink>　<RouterLink :to="c.feature==='commerce'?'/admin/canvas-skills':'/admin/skills'" target="_blank">查看与编辑匹配规则 ↗</RouterLink></p>
   <details v-if="c.observation"><summary>{{c.scope?.subject}} · {{c.matchReason}} · 查看本张识别依据</summary><pre>{{show(c.observation)}}</pre></details>
   <details v-if="c.skills"><summary>规则命中、跳过原因与版本</summary><pre>{{show(c.skills)}}</pre></details>
   <details><summary>设置、版本与附件参数</summary><pre>{{show({模板:c.version,共享片段:c.fragments,类目:c.scope,商品:c.choice,策略:c.strategy,拍摄规则:c.photography,看图规划:c.visualVersion,自然重拍:c.retake,设置:c.settings,附件:c.attachmentInfo,最大输出:c.maxTokens,质量:c.quality,HTTP:c.http})}}</pre></details>
   <details v-if="!c.plan" open><summary>最终生图提示词</summary><button @click="copy(c.prompt)">复制提示词</button><pre>{{c.prompt||'未保存'}}</pre></details>
   <template v-if="planner">
    <details :open="c.plan"><summary>{{planner.observe?'主视觉识别输入':'规划模型输入'}} · {{planner.model}} · {{planner.sources.length}} 张</summary>
     <p v-if="planner.sources.length">图片位置由 [图片附件] 标注。选中对应阶段可查看缩略图。</p>
     <button @click="copy(planner.prompt)">{{planner.observe?'复制识别输入':'复制规划输入'}}</button><pre v-for="(m,i) in planner.prompt" :key="i">{{m.role}}&#10;{{m.content}}</pre>
    </details>
    <details><summary>{{planner.observe?'主视觉识别原始输出':'规划模型原始输出'}}</summary><button v-if="planner.raw" @click="copy(planner.raw)">复制原文</button><pre>{{planner.raw||'历史记录未保存原文，或本次未取得可安全展示的完整回复。'}}</pre></details>
    <details v-if="!planner.observe&&planner.raw&&planner.checked"><summary>系统逐项修正</summary><pre>{{show(changes(planner))}}</pre></details>
    <details><summary>{{planner.observe?'校验后采用的识别结果':'校验后采用的规划'}}</summary><button v-if="planner.checked" @click="copy(planner.checked)">{{planner.observe?'复制识别结果':'复制规划'}}</button><pre>{{show(planner.checked)||'未采用'}}</pre></details>
   </template>
   <p>按调用时的快照展示。图片单独预览，失效素材不再显示。查看记录不会重新发起生成。</p>
  </template>
 </template>
</dialog></Teleport>
</template>
<style scoped>
.image-trace{width:min(940px,94vw);max-height:88dvh;background:#191c21;color:#edf2f4;border:1px solid #434852;border-radius:16px;padding:0 22px 22px;line-height:1.65;overflow:auto;overflow-wrap:anywhere;font-size:14px}
.image-trace::backdrop{background:#000a}
header,nav,.pictures{display:flex;flex-wrap:wrap;align-items:center;gap:8px}
header{position:sticky;top:0;background:#191c21;padding:14px 0;z-index:1}
header strong{margin-right:auto;font-size:18px}
nav{margin-bottom:16px}
button{border:1px solid #4b555a;border-radius:8px;padding:6px 12px;background:#252b31;color:inherit;cursor:pointer}
button[aria-pressed=true],button:hover{color:#a6edf4;border-color:#79d6e9}
figure{width:130px;margin:0}img{width:100%;height:130px;object-fit:contain;background:#101215;border-radius:6px}
summary{cursor:pointer;padding:11px 0;font-weight:600}
details{border-top:1px solid #454b52;margin-top:12px}
pre{white-space:pre-wrap;overflow-wrap:anywhere;color:#d3dfe2;background:#101215;padding:14px;border-radius:8px;font:inherit;user-select:text}
p,figcaption{color:#bfcbd0}.warning{color:#ffca83}
</style>

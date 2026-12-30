<script setup lang="ts">
import {computed,onBeforeUnmount,ref,watch} from 'vue'
import {chinaDay,type DeliveryEvent,type DeliveryReport} from '../../../../shared/work-delivery'
import {useAuthStore} from '../../stores/auth'
import {api} from '../../services/auth'
const props=defineProps<{view:'calendar'|'quality';revision:number}>()
defineEmits<{open:[string]}>()
const auth=useAuthStore()
const month=ref(chinaDay().slice(0,7)),today=chinaDay()
const offset=ref<number|null>(0),days=ref(30),report=ref<DeliveryReport>(),loading=ref(false),error=ref(''),planError=ref('')
const events=ref<DeliveryEvent[]>([])
type Plan={id:string;day:string;title:string;product:string;taskId:string|null}
const plans=ref<Plan[]>([])
const dateCells=computed(()=>{
 if(!/^\d{4}-\d{2}$/.test(month.value))return []
 const [year,m]=month.value.split('-').map(Number)
 const n=new Date(Date.UTC(year,m,0)).getUTCDate()
 const pad=(new Date(Date.UTC(year,m-1,1)).getUTCDay()+6)%7
 const byDate=new Map<string,DeliveryEvent[]>()
 const byPlan=new Map<string,Plan[]>()
 const linked=new Set(events.value.map(e=>e.taskId).filter(Boolean))
 for(const e of events.value){if(!byDate.has(e.day))byDate.set(e.day,[]);byDate.get(e.day)!.push(e)}
 for(const p of plans.value){if(!byPlan.has(p.day))byPlan.set(p.day,[]);byPlan.get(p.day)!.push(p)}
 return Array.from({length:n+pad},(_,i)=>{
  const day=month.value+'-'+String(i-pad+1).padStart(2,'0')
  return {day,num:i-pad+1,works:byDate.get(day)??[],plans:(byPlan.get(day)??[]).map(p=>({...p,linked:p.taskId&&linked.has(p.taskId)}))}
 })
})
function shift(n:number){
 const day=new Date(month.value+'-01')
 if(!Number.isFinite(day.getTime()))return
 day.setUTCMonth(day.getUTCMonth()+n)
 if(day.getUTCFullYear()>=2000&&day.getUTCFullYear()<2200)month.value=day.toISOString().slice(0,7)
}
let request:AbortController|undefined
async function read(append=false){
 if(append&&(loading.value||offset.value===null))return
 request?.abort()
 request=new AbortController()
 const {signal}=request
 error.value='';loading.value=true
 if(!append){events.value=[];plans.value=[];offset.value=0;report.value=undefined;planError.value=''}
 try{
  if(props.view==='calendar'){
   if(!/^(20|21)\d{2}-(0[1-9]|1[0-2])$/.test(month.value))throw new Error('请选择有效月份')
   const query=new URLSearchParams({month:month.value,offset:String(offset.value)})
   const m=month.value
   const [data,planned]=await Promise.all([
    api<{items:DeliveryEvent[];nextOffset:number|null}>('/work-delivery?'+query,{signal}),
    !append&&(auth.user?.role==='admin'||(['products','planCreate','workCalendar'] as const).every(m=>auth.user?.modules?.includes(m)))?
     api<{items:Plan[]}>('/content-plans/calendar?month='+m,{signal}).catch(()=>{if(!signal.aborted)planError.value='内容计划读取失败，作品排期仍然可用。';return null}):null
   ])
   if(signal.aborted)return
   events.value.push(...data.items);offset.value=data.nextOffset
   if(planned)plans.value=planned.items
  }else{
   const data=await api<DeliveryReport>('/work-delivery?report=1&days='+days.value,{signal})
   if(!signal.aborted)report.value=data
  }
 }catch(e){if(!signal.aborted)error.value=e instanceof Error?e.message:'读取失败，请重试'}
 finally{if(!signal.aborted)loading.value=false}
}
watch(()=>[props.view,props.revision,days.value,month.value],()=>void read(),{immediate:true})
onBeforeUnmount(()=>request?.abort())
</script>
<template>
<section class="insights">
 <header v-if="view==='calendar'">
  <h2>发布日历</h2><button aria-label="上月" @click="shift(-1)">‹</button>
  <input type="month" aria-label="发布月份" v-model="month" min="2000-01" max="2199-12"/><button aria-label="下月" @click="shift(1)">›</button>
  <button @click="month=today.slice(0,7)">本月</button>
 </header>
 <header v-else><h2>作品质量分析</h2><select aria-label="分析时间范围" v-model.number="days"><option v-for="n in [7,30,90]" :key="n" :value="n">近 {{n}} 天</option></select></header>
 <p v-if="loading" role="status">正在读取…</p>
 <p v-if="planError||error" role="alert">{{planError||error}} <button @click="read()">重新读取</button></p>
 <template v-if="view==='calendar'">
  <p>北京时间 · 作品按实际发布日期优先显示，未发布时使用计划日期。点作品可回填效果。内容计划保留原排期，点选题返回计划。</p>
  <div class="days">
   <strong v-for="d in '一二三四五六日'" :key="d">周{{d}}</strong>
   <div v-for="d in dateCells" :key="d.day" :class="{empty:d.num<1,today:d.day===today}">
    <template v-if="d.num>0">
     <b>{{d.num}}</b>
     <RouterLink v-for="(p,i) in d.plans" :key="p.id+i" :to="{path:'/app/products',query:{plan:p.id}}" :title="p.product+' · '+p.title">{{p.linked?'关联作品':'选题'}} · {{p.title}}</RouterLink>
     <button v-for="w in d.works" :key="w.id" :class="{published:w.published}" :title="w.name" @click="$emit('open',w.id)">{{w.published?'已发布':w.finalized?'待发布':'草稿'}} · {{w.name}}</button>
    </template>
   </div>
  </div>
  <button v-if="offset!==null&&offset>0" :disabled="loading" @click="read(true)">加载本月更多作品</button>
  <p v-if="!loading&&!error&&!events.length&&!plans.length">本月还没有安排。点击作品上的定稿按钮，在「排期与效果回填」中选择日期。</p>
 </template>
 <template v-else-if="report">
  <div class="stats">
   <div><strong>{{report.finalized}}</strong>已定稿作品</div>
   <div><strong>{{report.published}}</strong>已发布作品</div>
   <div><strong>{{report.adopted}}</strong>采用图片</div>
   <div><strong>{{report.rejected}}</strong>舍弃图片</div>
  </div>
  <div class="issues"><span v-for="i in report.issues" :key="i.issue">{{i.issue}}　{{i.count}} 张</span><span v-if="!report.issues.length">暂无人工标记的问题</span></div>
  <p>统计近 {{report.days}} 天更新过的定稿与排期记录，原作品已变更或移入回收站时排除。采用和舍弃只统计定稿选片，问题标签含已保存的草稿。</p>
 </template>
</section></template>
<style scoped>
.insights{border:1px solid var(--lg-line);border-radius:14px;padding:16px;margin-bottom:26px;color:var(--lg-text);background:var(--lg-raised);font-size:13px}
header,.issues{display:flex;gap:9px;flex-wrap:wrap;align-items:center}
h2{font-size:17px;margin:0 auto 0 0}
button,input,select,.issues span{color:var(--lg-text);background:var(--lg-field);font-size:12px;border:1px solid var(--lg-line);border-radius:7px;padding:7px 11px}
button{cursor:pointer}
.days{display:grid;grid-template-columns:repeat(7,minmax(0,1fr));gap:5px;margin:15px 0}
.days>strong{text-align:center;padding:7px 0}.days>div{padding:7px 6px;min-height:62px;background:var(--lg-field);border:1px solid var(--lg-line);border-radius:8px}
.days .empty{visibility:hidden}.days .today{border-color:var(--lg-accent)}.days .today b{color:var(--lg-accent)}
.days button,.days a{display:block;width:100%;box-sizing:border-box;font-size:12px;padding:5px 7px;background:var(--lg-tint);border:0;color:var(--lg-accent);border-radius:5px;margin-top:6px;overflow-wrap:anywhere;text-align:left;text-decoration:none}
.days .published{color:var(--lg-secondary);background:var(--lg-surface)}
.days a{background:var(--lg-raised);color:var(--lg-text)}
.days button:hover,.days a:hover{text-decoration:underline}
p{color:var(--lg-muted);line-height:1.7;margin:12px 0 0}p[role=alert]{color:var(--lg-danger)}
.stats{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:10px;margin:14px 0}
.stats div{border:1px solid var(--lg-line);border-radius:9px;padding:12px;color:var(--lg-muted)}
.stats strong{display:block;font-size:22px;color:var(--lg-text)}
@media(max-width:760px){.stats{grid-template-columns:1fr 1fr}.days{display:block}.days>strong,.days>div:not(:has(button,a)){display:none}.days>div{margin-top:7px}.days b:after{content:" 日"}}
</style>

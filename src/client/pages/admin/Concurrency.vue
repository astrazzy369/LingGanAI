<script setup lang="ts">
import {onBeforeUnmount,onMounted,ref,toRaw} from 'vue'
import {useAdmin} from '../../services/admin'
import type {capacityReport} from '../../../../server/providers/concurrency'
type Report=Awaited<ReturnType<typeof capacityReport>>
const {read,mutate}=useAdmin(),path='/admin/provider-concurrency'
const report=ref<Report>(),busy=ref(false),message=ref(''),dirty=ref(false)
const tabs=['实时调度','账号并发','UID 单独设置','供应商','模型与密钥','服务器']
const tab=ref(0)
const tiers=['basic','admin'] as const
const labels:Record<string,string>={text:'文本与规划',vision:'识图与检查',image:'图片',video:'视频',hd:'高清解析',radar:'选品雷达',jobs:'每功能同时执行任务',queue:'每功能等待上限',basic:'本机用户',admin:'管理员',wash:'洗图任务',washProcess:'图片洗图处理',network:'模型请求连接',poll:'视频状态查询',imageDownload:'生图结果下载',videoDownload:'视频结果下载',thumbnail:'预览与参考图',ffmpeg:'视频合成',workers:'本机 Worker 槽位',memory:'内存降载 %',cpu:'CPU 降载 %'}
function addUser(){
 const s=report.value!.schedule
 s.users.push({uid:'',until:0,limits:structuredClone(toRaw(s.basic))});dirty.value=true
}
function addRoute(){
 report.value!.schedule.routes.push({provider:'openai',model:'',credential:'',limit:1});dirty.value=true
}
let timer:ReturnType<typeof setInterval>
async function load(save=false){
 if(busy.value)return
 busy.value=true;message.value=''
 try{
  const r=report.value
  if(save&&r){
   const values=Object.fromEntries(r.rows.map(p=>[p.id,Object.fromEntries(p.limits.map(l=>[l.key,l.limit]))]))
   report.value=await mutate<Report>(path,{values,version:r.version,schedule:r.schedule},'PUT')
   message.value='已保存，新请求按新上限调度'
  }else report.value=await read<Report>(path)
  dirty.value=false
 }catch(e){message.value=e instanceof Error?e.message:'暂时无法读取并发配置'}
 finally{busy.value=false}
}
onMounted(()=>{void load();timer=setInterval(()=>{if(!document.hidden&&!dirty.value&&tab.value===0)void load()},15000)})
onBeforeUnmount(()=>clearInterval(timer))
</script>
<template>
<form class="limits" @submit.prevent="load(true)">
 <header><div><h2>并发与任务调度</h2><p>同一 UID 跨模块共享个人额度，同时执行的请求须满足所有上限。</p></div>
 <button type="button" class="secondary-button" :disabled="busy||dirty" @click="load()">刷新用量</button>
 <button type="submit" class="primary-button" :disabled="busy||!dirty">保存上限</button></header>
 <p role="status">{{message}}</p>
 <nav><button v-for="(name,i) in tabs" :key="name" type="button" :class="{chosen:tab===i}" @click="tab=i">{{name}}</button></nav>
 <fieldset v-if="report?.schedule" :disabled="busy" @input="dirty=true" @change="dirty=true">
 <template v-if="tab===0">
 <article v-if="report.metrics?.at" class="glass-panel">
 <h3>本机 Worker · {{Date.now()-report.metrics.at>45000?'采样已过期':report.metrics.limit<report.schedule.server.workers?'降载或恢复中':'正常'}} · {{new Date(report.metrics.at).toLocaleTimeString()}}</h3>
 <div class="meters"><article v-for="(value,key) in {'主机 CPU':report.metrics.cpu+'%','主机内存':report.metrics.host+'%','容器内存':report.metrics.mem+'%','进程内存':report.metrics.rss+' MiB','运行 / 动态 / 配置':report.metrics.running+' / '+report.metrics.limit+' / '+report.schedule.server.workers,'到期待取':report.metrics.ready,'最近 100 次平均调度等待':report.metrics.avg+' ms'}" :key="key">{{key}} <b>{{value}}</b></article></div>
 <p>采样时调度状态 · {{report.metrics.reason}}</p>
 <p>本地资源占用 · 达上限时等待释放</p>
 <div class="meters"><article v-for="k in (['network','imageDownload','videoDownload','thumbnail','ffmpeg','washProcess','poll'] as const)" :key="k">{{labels[k]}} <b>{{report.metrics.pools.find(p=>p.lane===k)?.n??0}} / {{report.schedule.server[k]}}</b></article></div>
 </article>
 <div class="meters"><article v-for="key in (['text','vision','image','video','hd','radar'] as const)" :key="key" class="glass-panel">
 {{labels[key]}} <b>{{report.usage.filter(x=>x.lane===key).length}} / {{report.schedule.server[key]}}</b>
 <progress :value="report.usage.filter(x=>x.lane===key).length" :max="report.schedule.server[key]"/></article></div>
 <p>每 15 秒刷新 · 只统计已占用的请求，含等待上游完成的视频。任务列表显示最早 100 项。</p>
 <article class="glass-panel"><h3>正在占用的请求 · {{report.usage.length}}</h3>
 <div class="record" v-for="(u,i) in report.usage" :key="i"><span>UID {{u.uid}}</span><span>{{labels[u.lane]}}</span><span>{{report.rows.find(r=>r.id===u.provider)?.name}}</span><span>{{u.model}} {{report.keys.find(k=>k.id===u.credential)?.name}}</span></div>
 <p v-if="!report.usage.length">当前没有占用</p></article>
 <article class="glass-panel"><h3>创作任务 · {{report.jobs.length}}</h3>
 <div v-for="(j,i) in report.jobs" :key="i" class="record"><span>UID {{j.uid}}</span><span>{{j.kind}}</span><span>{{j.state==='queued'?'等待中':'执行中'}}</span><span>{{j.label}} · {{Math.max(0,Math.floor((Date.now()-j.created_at)/1000))}} 秒</span></div></article>
 </template>
 <template v-if="tab===1"><article v-for="tier in tiers" :key="tier" class="glass-panel"><h3>{{labels[tier]}}</h3>
 <div class="caps"><label v-for="(_,key) in report.schedule[tier]" :key="key">{{labels[key]}}<input type="number" min="1" max="200" required v-model.number="report.schedule[tier][key]"/></label></div></article></template>
 <template v-if="tab===2"><p>单独设置优先于默认额度，删除或到期后恢复默认额度。</p>
 <button type="button" class="primary-button" @click="addUser">＋ 添加 UID</button>
 <article class="glass-panel" v-for="(u,i) in report.schedule.users" :key="i"><div class="caps"><label>用户 UID<input v-model.trim="u.uid" inputmode="numeric" required/></label>
 <label>到期日 · 留空永久<input type="date" :value="u.until?new Date(u.until+28800000).toISOString().slice(0,10):''" @change="u.until=($event.target as HTMLInputElement).value?Date.parse(($event.target as HTMLInputElement).value+'T23:59:59+08:00'):0"/></label>
 <label v-for="(_,key) in u.limits" :key="key">{{labels[key]}}<input type="number" min="1" max="200" required v-model.number="u.limits[key]"/></label>
 <button type="button" @click="report.schedule.users.splice(i,1);dirty=true">删除覆盖</button></div></article></template>
 <template v-if="tab===4"><p>只选密钥可限制整条渠道，只填模型 ID 可限制同一供应商的全部密钥。两项都填时仅限制该组合。</p>
 <button type="button" class="primary-button" @click="addRoute">＋ 添加规则</button>
 <article class="glass-panel" v-for="(r,i) in report.schedule.routes" :key="i"><div class="caps">
 <label>供应商<select v-model="r.provider" @change="r.credential=''"><option v-for="p in report.rows.filter(x=>x.id!=='redfox')" :value="p.id">{{p.name}}</option></select></label>
 <label>渠道<select v-model="r.credential"><option value="">所有密钥</option><option v-for="c in report.keys.filter(x=>x.provider===r.provider)" :value="c.id">{{c.name}}</option></select></label>
 <label>模型 ID<input v-model.trim="r.model" placeholder="所有模型"/></label>
 <label>并发上限<input type="number" min="1" max="200" required v-model.number="r.limit"/></label>
 <button type="button" @click="report.schedule.routes.splice(i,1);dirty=true">删除规则</button></div></article></template>
 <article v-if="tab===5" class="glass-panel"><h3>全站上限与本机 Worker 降载</h3>
 <p>负载达到阈值的 70%、82%、94% 时依次保留 80%、60%、30% 槽位，达到阈值保留 1 槽。稳定后逐槽恢复，运行中的任务继续。各功能仍受执行器和媒体服务的保护限制。</p>
 <div class="caps"><label v-for="(_,key) in report.schedule.server" :key="key">{{labels[key]}}<input type="number" min="1" :max="['ffmpeg','washProcess','thumbnail'].includes(key)?8:key==='workers'?100:['cpu','memory'].includes(key)?95:200" required v-model.number="report.schedule.server[key]"/></label></div></article>
 </fieldset>
 <template v-if="tab===3||report&&!report.schedule"><p>供应商并发管理 · 0 表示不额外限制。所有密钥共享供应商额度。</p>
 <article v-for="p in report?.rows"  :key="p.id" class="glass-panel">
  <h3>{{p.name}}</h3>
  <div class="caps">
   <label v-for="l in p.limits" :key="l.key">{{l.label}}
    <input v-model.number="l.limit" :disabled="busy" type="number" required min="0" max="200" step="1" @input="dirty=true">
    <small v-if="l.used!==null" :class="{hot:l.limit>0&&l.used>=l.limit}">占用 {{l.used}} / {{l.limit||'不限'}}</small>
    <small v-else>按账号合计</small>
   </label>
  </div>
 </article>
 </template><p>仅限制新提交，不中止已受理任务。Live 满额时留在队列。提交时若发生名额竞争，最多等 30 秒，超时不提交。查询、对账和补下载不占生成名额。</p>
</form>
</template>
<style scoped>
nav,.meters{display:flex;gap:8px;flex-wrap:wrap}.meters article{flex:1;min-width:110px}.meters b,progress{display:block;margin-top:10px;width:100%;accent-color:#54e1ee}fieldset{min-width:0;border:0;padding:0}nav button,fieldset button,select{color:inherit;background:#8881;border:1px solid #8885;border-radius:9px;padding:10px;cursor:pointer}select option{background:#222}.chosen{color:#65edff;border-color:currentColor}.record{display:grid;grid-template-columns:2fr 1fr 1fr 3fr;gap:10px;padding:12px 0;border-top:1px solid #8883;overflow-wrap:anywhere}.record span:first-child{color:#65edff}

.limits{max-width:1250px;margin:auto}header{display:flex;gap:12px;align-items:center;flex-wrap:wrap}header div{flex:1;min-width:230px}
article{padding:20px;margin:12px 0}h3{margin:0 0 14px}.caps{display:grid;grid-template-columns:repeat(auto-fit,minmax(124px,1fr));gap:14px}
label{display:grid;gap:7px;font-size:13px}input{width:100%;box-sizing:border-box;background:#8881;color:inherit;border:1px solid #8885;border-radius:9px;padding:10px;font-size:17px}
p,small{opacity:.75;font-size:13px;line-height:1.6}.hot{color:#ffac62}p[role]{color:#63dece}
</style>

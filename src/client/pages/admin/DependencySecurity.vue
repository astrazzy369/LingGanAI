<script setup lang="ts">
import {computed,onMounted,ref} from 'vue'
import {useAdmin,date} from '../../services/admin'
import AdminState from './AdminState.vue'
type Row={name:string;group:string;version:string;detail:string;risk:boolean}
type State={site:string;version:number;policy:{mail:boolean;notes:{key:string;reason:string;until:number}[]};report:null|{at:number;blocked?:boolean;weekly?:{at:number};image:string;rows:Row[];errors:string[];alerts:string[];history?:{at:number;risks:number;alerts:number}[]}}
const path='/admin/dashboard/dependencies'
const {load,read,action,mutate,error,loading,busy,message}=useAdmin()
const data=ref<State>(),tab=ref('需复核'),query=ref(''),editing=ref(''),reason=ref('')
const report=computed(()=>data.value?.report),risks=computed(()=>report.value?.rows.filter(r=>r.risk)??[])
const groups=['需复核','运行环境','媒体','主程序','画布','开发','补丁','检查记录']
const rows=computed(()=>(tab.value==='需复核'?risks.value:report.value?.rows.filter(r=>r.group===tab.value)||[]).filter(r=>[r.name,r.detail,r.version].join(' ').toLowerCase().includes(query.value.trim().toLowerCase())))
const key=(r:Row)=>[r.name,r.version,r.detail].join('|')
const note=(r:Row)=>data.value?.policy.notes.find(n=>n.key===key(r)&&n.until>Date.now())
async function fetchState(){data.value=await read<State>(path);editing.value=''}
function refresh(){return load(fetchState)}
function update(body:object){return action(async()=>{await mutate(path,{...body,version:data.value?.version,at:report.value?.at});await fetchState()},'已保存并记录审计')}
onMounted(refresh)
</script>
<template>
<section class="deps">
 <header><div><strong>安全与依赖管理</strong><p>检查本机运行环境与依赖版本</p></div><button :disabled="loading||busy" @click="refresh">刷新报告</button></header>
 <AdminState :loading="loading" :error="error" :message="message" @retry="refresh"/>
 <template v-if="report">
  <p v-if="Date.now()-report.at>129600000" class="warn">报告已过期，请核查定时检查及网络。</p>
  <p v-if="report.blocked" role="alert" class="warn">发布已阻止 · 修复后需重新检查，人工复核不会解除拦截。</p>
  <p v-if="report.weekly?.at">依赖清单核对 {{date(report.weekly.at)}} · <RouterLink to="/admin/settings?tab=environment">三端运行环境 ↗</RouterLink></p>
  <div class="metrics">
   <div>优先检查<strong :class="{warn:report.alerts.length}">{{ report.alerts.length }}</strong></div>
   <div>待复核项目<strong>{{ risks.length }}</strong></div>
   <div>最近检查<strong>{{ date(report.at) }}</strong></div>
  </div>
  <p>媒体镜像 {{ report.image.slice(0,19) }} · 开发工具来自开发机，应用和画布按锁文件核对。待研判公告不计为已确认漏洞。</p>
  <p v-if="report.alerts.length" class="warn">{{report.alerts.join(' · ')}}</p>
  <nav><button v-for="g in groups" :key="g" :aria-pressed="tab===g" @click="tab=g;editing='';query=''">{{g}}</button><input v-if="tab!=='检查记录'" v-model="query" placeholder="搜索组件或 CVE" aria-label="搜索组件或 CVE"></nav>
  <template v-if="tab==='检查记录'"><p v-for="r in report.history" :key="r.at">{{date(r.at)}}　优先检查 {{r.alerts}}　待复核 {{r.risks}}</p></template>
  <template v-else>
   <p v-if="!rows.length">没有匹配的检查项</p>
   <article v-for="r in rows" :key="r.group+key(r)">
    <b>{{r.name}}</b><span>{{r.version}}</span><span :class="{warn:r.risk}">{{r.detail||r.group}}</span>
    <button v-if="r.risk" @click="editing=key(r);reason=note(r)?.reason??''">{{note(r)?'修改复核':'标记误报'}}</button>
    <small v-if="note(r)">复核至 {{date(note(r)!.until)}} · {{note(r)!.reason}}</small>
    <form v-if="editing===key(r)" @submit.prevent="update({action:'review',key:editing,reason})">
     <input v-model="reason" maxlength="120" placeholder="填写复核理由，30 天后失效。清空可撤销" :required="!note(r)">
     <button :disabled="busy">保存</button><button type="button" @click="editing=''">取消</button>
    </form>
   </article>
  </template>
  <footer><p>复核标记不会关闭安全检查或屏蔽提醒。系统不会自动安装更新。</p>
   <button v-if="data?.site==='production'" :disabled="busy" @click="update({action:'mail',enabled:!data.policy.mail})">{{data.policy.mail?'关闭':'开启'}}优先检查邮件提醒</button>
   <a href="https://nodejs.org/en/blog/vulnerability" target="_blank" rel="noopener noreferrer">Node.js 公告 ↗</a>
   <a href="https://security-tracker.debian.org/tracker/" target="_blank" rel="noopener noreferrer">Debian 安全公告 ↗</a>
  </footer>
 </template>
 <p v-else-if="data">尚未收到安全报告，请先在开发机运行安全检查。</p>
</section>
</template>
<style scoped>
.deps{--line:#8883;padding:20px;border:1px solid var(--line);border-radius:16px;overflow-wrap:anywhere}
header,nav,footer,form{display:flex;align-items:center;gap:10px;flex-wrap:wrap}header{justify-content:space-between}strong{font-size:19px}p,small{opacity:.78;line-height:1.65}
.metrics{display:grid;grid-template-columns:1fr 1fr 2fr;gap:12px}.metrics div{background:linear-gradient(120deg,#31cbd512,#8681ff0c);border:1px solid var(--line);border-radius:12px;padding:16px}.metrics strong{display:block;margin-top:8px}
button,input{background:#85859310;border:1px solid var(--line);color:inherit;padding:9px 14px;border-radius:9px;min-width:0}button{cursor:pointer}button[aria-pressed=true]{background:#73e4ef;color:#102229}input{flex:1}nav,footer{margin:20px 0}
article{display:grid;grid-template-columns:1fr 1fr 2fr 100px;align-items:center;gap:12px;border-bottom:1px solid var(--line);padding:13px 0}small,form,footer p{grid-column:1/-1;width:100%}.warn{color:#eea558}a{color:inherit}
@media(max-width:780px){.metrics,article{grid-template-columns:1fr 1fr}.metrics div:last-child{grid-column:1/-1}}
</style>

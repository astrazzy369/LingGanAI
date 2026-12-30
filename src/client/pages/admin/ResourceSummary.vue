<script setup lang="ts">
import {bytes} from '../../services/admin'
type Alarm={kind:string;observed:number;threshold:number;created_at:number}
export type ResourceData={
 at:number;hits:number;errors:number;slow:number;truncated:boolean
 navigation?:{key:string;count:number;p50:number;p95:number}[]
 routes:{peakMs?:number;route:string;hits:number;errors:number;slow:number;avgMs:number}[]
 previews:{ready:number;skipped:number;pending:number;failed:number;saved:number}
 current:Alarm[];recent:Alarm[]
}
defineProps<{data?:ResourceData|null;cpu?:number}>()
const pages:Record<string,string>={home:'首页',images:'图片生成',copywriting:'文案生成','full-note':'整篇生成',topics:'热门标题',live:'Live 图',assets:'灵感模板','tools/photo-wash':'批量洗图','tools/xhs-selection':'选品雷达',works:'我的作品',products:'产品档案',activities:'活动汇总',rewards:'邀请有礼',settings:'设置',membership:'个人中心',commerce:'画布入口'}
const names:Record<string,string>={requests:'接口请求',route:'单一接口请求',errors:'服务错误',slow:'慢请求',backlog:'待处理预览',failures:'预览失败',cpu:'CPU P99（毫秒）'}
const stamp=(t:number)=>new Date(t).toLocaleTimeString('zh-CN',{hour12:false})
</script>
<template>
 <section v-if="data" class="glass-panel resources">
  <header><div><h2>资源与异常提醒</h2><small>采样于 {{stamp(data.at)}} · 接口统计近 5 分钟，最多取最近 2,000 次</small></div>
   <b :class="{warn:data.current.length}">{{data.current.length?data.current.length+' 项达到阈值':'已采集指标未超限'}}</b></header>
  <div class="readings">
   <article><span>API 请求</span><strong>{{ data.hits }}{{data.truncated?'+':''}}</strong><small>500 次提醒</small></article>
   <article><span>服务错误 · 5xx</span><strong>{{ data.errors }}</strong><small>5 次提醒</small></article>
   <article><span>耗时 ≥ 3 秒</span><strong>{{ data.slow }}</strong><small>10 次提醒</small></article>
   <article><span>Worker CPU P99 · 24 小时</span><strong>{{cpu==null?'暂无数据':(cpu/1000).toFixed(2)+' ms'}}</strong><small>{{cpu==null?'请检查平台分析接入':'50 ms 提醒'}}</small></article>
  </div>
  <p v-for="a in data.current" :key="a.kind" class="warn">{{names[a.kind]}}达到 {{Number(a.observed.toFixed(2))}}，提醒阈值 {{a.threshold}}</p>
  <details class="performance" open>
   <summary>前台切换耗时 · 近 5 分钟</summary>
   <small>从路由开始到切换完成，不含后续图片和编辑器加载。随下一次业务请求抽样，少于 20 次仅供参考。</small>
   <div v-if="data.navigation?.length" class="timings">
    <div v-for="m in data.navigation" :key="m.key">
     <strong>{{pages[m.key]}}</strong> · {{m.count}} 次
     <p>P50 {{m.p50}} ms　<span :class="{warn:m.p95>=3000}">P95 {{m.p95}} ms</span></p>
    </div>
   </div><p v-else>暂无页面切换样本</p>
  </details>
  <div class="columns">
   <div><h3>访问频次最高的接口</h3><small>单个接口达到 200 次提醒 · 耗时包含 I/O 等待</small>
    <div v-for="r in data.routes" :key="r.route" class="route">
     <code :title="r.route">{{r.route}}</code><span>{{r.hits}} 次</span><small>平均 {{r.avgMs}} ms · 峰值 {{r.peakMs??r.avgMs}} ms</small>
    </div><p v-if="!data.routes.length">暂无请求</p>
   </div>
   <div><h3>缩略图 · 近 24 小时</h3>
    <p>已制作 {{data.previews.ready}} 张 · 跳过 {{data.previews.skipped}} 张 · 失败 {{data.previews.failed}} 张</p>
    <p>当前待处理 {{data.previews.pending}} 张 · 文件体积减少 {{bytes(data.previews.saved)}}</p>
    <small>积压 50 张或失败 3 张提醒。失败时保留原文件展示。</small>
    <details><summary>近 24 小时提醒记录 · 最近 {{data.recent.length}} 条</summary>
     <p v-for="a in data.recent" :key="a.kind+a.created_at">{{stamp(a.created_at)}}　{{names[a.kind]}}　{{Number(a.observed.toFixed(2))}} / {{a.threshold}}</p>
     <small>同类提醒每小时仅记录一次，最多展示 12 条。</small>
    </details>
   </div>
  </div>
 </section>
 <p v-else>资源采样暂不可用，请检查数据库迁移状态。</p>
</template>
<style scoped>
.resources{padding:20px;display:grid;gap:16px;margin-bottom:18px}
header,.route{display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap}
h2,h3,p{margin:0 0 7px}h2{font-size:18px}h3{font-size:14px}
small,.readings span{opacity:.74;font-size:12px}b{color:#32c6b2;font-size:13px}.warn{color:#ec9441}
.readings,.columns{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:12px}
.readings article{display:grid;gap:6px;padding:14px;border:1px solid #818b9e30;border-radius:12px;background:#869cb00c}
strong{font-size:22px;font-variant-numeric:tabular-nums}
.columns{grid-template-columns:minmax(0,1.2fr) minmax(0,1fr);gap:24px;font-size:13px}
.route{flex-wrap:nowrap;padding:7px 0;border-bottom:1px solid #818b9e20;white-space:nowrap}
code{flex:1;overflow:hidden;text-overflow:ellipsis;font-size:12px}
details{margin-top:12px}summary{cursor:pointer;margin-bottom:10px}
@media(max-width:960px){.readings{grid-template-columns:repeat(2,minmax(0,1fr))}.columns{grid-template-columns:minmax(0,1fr)}}
.performance{margin:16px 0}.performance summary{cursor:pointer;font-weight:600;margin-bottom:8px}.timings{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(230px,100%),1fr));gap:10px;margin:12px 0}.timings>div{padding:12px;border:1px solid #818b9e33;border-radius:12px;font-size:13px}.timings p{margin:6px 0 0;font-variant-numeric:tabular-nums}.route{flex-wrap:wrap}
</style>

<script setup lang="ts">
import PageHeader from '../components/PageHeader.vue'
import ResourceState from '../components/ResourceState.vue'
import { useResource } from '../composables/resource'
import { api } from '../../../services/auth'
import type { Summary,RuntimeInfo } from '../types'
const resource=useResource(async signal=>{const [summary,runtime]=await Promise.all([api<Summary>('/admin/xhs-selection/summary',{signal}),api<RuntimeInfo>('/admin/xhs-selection/status',{signal})]);return {summary,runtime}})
function scheduleLabel(name:import('../../../../../shared/redfox-schedules').RedfoxModule,fallback:string){
  const s=resource.data.value?.runtime.schedules?.[name]
  if(!s)return fallback+'（UTC）'
  if(!s.enabled)return '已关闭'
  if(s.frequency==='hourly')return '每小时第 '+Number(s.time.slice(3))+' 分钟'
  return (s.frequency==='daily'?'每日':'每周'+'一二三四五六日'[s.weekday-1])+' '+s.time+'（北京时间）'
}
const dateTime=(at:number|null|undefined)=>at?new Date(at).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai',hour12:false}):'—'
</script>
<template>
<section class="xhs-module">
  <PageHeader title="选品雷达运行状态" description="查看数据来源、自动调度、任务进度与调用预算。"><button class="xr-button" @click="resource.reload">刷新状态</button></PageHeader>
  <ResourceState :loading="resource.loading.value" :error="resource.error.value" @retry="resource.reload"/>
  <template v-if="resource.data.value&&!resource.loading.value">
    <section class="xr-panel xr-section">
      <div class="xr-status-banner"><span class="status-dot"/><div><h2>灵感AI · 选品雷达</h2><p>{{resource.data.value.runtime.dataMode==='live'?'REDFOX 真实榜单模式':'SAMPLE 本地样例模式'}} · 只读监控</p></div><span class="xr-tag">STUDIO</span></div>
      <dl class="xr-status-list">
        <dt>数据库</dt><dd>主程序 D1 · xhs_ 独立命名空间</dd>
        <dt>当前数据源</dt><dd>{{resource.data.value.runtime.dataMode==='live'?'真实 RedFox 榜单快照；不混入样例':'固定 sample fixtures；不混入真实榜单'}}</dd>
        <dt>最新榜单日期</dt><dd>{{resource.data.value.summary.latestDate||'暂无已同步榜单'}}</dd>
        <dt>当前覆盖</dt><dd>{{resource.data.value.summary.noteCount}} 篇 · {{resource.data.value.summary.syncedCategories}} / {{resource.data.value.summary.enabledCategories}} 个赛道 · {{resource.data.value.summary.dates.length}} 天</dd>
        <dt>快照更新时间</dt><dd>{{dateTime(resource.data.value.summary.updatedAt)}}（北京时间）</dd>
        <dt>用户身份</dt><dd>灵感AI 当前已登录账户 · 收藏与候选按用户隔离</dd>
        <dt>RedFox 服务端 Key</dt><dd>{{resource.data.value.runtime.keyConfigured?'已配置，仅 Worker 使用':'未配置'}} · 在「系统与运维 → RedFox 自动同步」中维护</dd>
        <dt>最近真实同步</dt><dd v-if="resource.data.value.runtime.lastSuccess">{{resource.data.value.runtime.lastSuccess.rank_date}} · {{resource.data.value.runtime.lastSuccess.category}} · {{resource.data.value.runtime.lastSuccess.result_count}} 篇 · {{dateTime(resource.data.value.runtime.lastSuccess.finished_at)}}</dd><dd v-else>尚无成功的真实同步任务</dd>
        <dt>今日接口请求</dt><dd>{{resource.data.value.runtime.callsToday}} / {{resource.data.value.runtime.maxCallsPerDay}} 次 · {{resource.data.value.runtime.attemptsToday}} 条本地尝试记录；预算不计发出前已取消的尝试</dd>
        <dt>费用口径</dt><dd>请求预留按 1 单位 / 次估算；实际扣费以 RedFox 账单为准，未接入人民币账单</dd>
        <dt>单赛道测试</dt><dd>仅管理员后台受控调度 · 普通用户无采集入口</dd>
        <dt>收藏与候选</dt><dd>本地 D1 持久化，按服务端身份隔离</dd>
        <dt>Cron / Queues</dt><dd><span class="xr-tag">{{resource.data.value.runtime.syncEnabled?'自动同步已启用':'自动同步关闭'}}</span> {{resource.data.value.runtime.scheduler?.queueConfigured?'已绑定专用同步队列':'尚未绑定队列'}}；成功任务与消息重投均受 D1 幂等保护</dd>
        <dt>真实评论采集</dt><dd><span class="xr-tag">异步采集已接入</span> {{resource.data.value.runtime.comments?.enabled?'后台自动计划已启用':'后台自动计划关闭'}}；页面仅查询已保存任务与评论，不混入样例</dd>
        <dt>AI 与生产集成</dt><dd>商品识别、购买意向分析和六维潜力评分已接入 RuleAnalysisProvider；无额外模型调用。已接入 Studio Session、CSRF、候选导入产品档案；分析仍使用规则，真实模型分析与云端部署尚未接入</dd>
      </dl>
    </section>
    <section v-if="resource.data.value.runtime.scheduler" class="xr-panel xr-section">
      <div class="xr-panel-heading"><div><h2>每日自动同步与失败补偿</h2><p>页面只读 D1，不会提交或重试采集任务</p></div><span class="xr-tag">CRON → QUEUE → D1</span></div>
      <dl class="xr-status-list">
        <dt>业务时区</dt><dd>{{resource.data.value.runtime.scheduler.timeZone}} · 榜单日期取业务昨日</dd>
        <dt>榜单主同步</dt><dd>{{scheduleLabel('ranking',resource.data.value.runtime.scheduler.mainCron)}}</dd>
        <dt>热点自动同步</dt><dd>{{resource.data.value.runtime.schedules?scheduleLabel('hotspots',''):'暂无配置'}}</dd>
        <dt>榜单失败补偿</dt><dd>{{scheduleLabel('compensation',resource.data.value.runtime.scheduler.compensationCron)}}</dd>
        <dt>补偿限制</dt><dd>每赛道最多 {{resource.data.value.runtime.scheduler.maximumRetries}} 次 · 至少退避 {{resource.data.value.runtime.scheduler.backoffSeconds}} 秒 · 每次外呼均计日预算</dd>
        <dt>最近计划</dt><dd v-if="resource.data.value.runtime.scheduler.latestRun">{{resource.data.value.runtime.scheduler.latestRun.business_date}} / {{resource.data.value.runtime.scheduler.latestRun.phase==='main'?'主同步':'补偿'}} · 榜单 {{resource.data.value.runtime.scheduler.latestRun.rank_date}} · {{resource.data.value.runtime.scheduler.latestRun.status}}</dd><dd v-else>尚无自动计划；将在配置窗口生成</dd>
        <dt>计划与投递</dt><dd>最近计划 {{resource.data.value.runtime.scheduler.latestRun?.planned_count??0}} 项 · 累计投递 {{resource.data.value.runtime.scheduler.latestRun?.enqueued_count??0}} 条 · 待投递/消费 {{resource.data.value.runtime.scheduler.pendingDeliveries}} 条</dd>
        <dt>当日熔断</dt><dd>{{resource.data.value.runtime.scheduler.circuitCode||'未触发'}} · 管理员告警 {{resource.data.value.runtime.scheduler.alertsToday}} 条</dd>
      </dl>
      <div class="xr-analysis-grid">
        <article><strong>{{resource.data.value.runtime.scheduler.jobCounts.success??0}}</strong><span>已成功 · 不再重复请求</span></article>
        <article><strong>{{(resource.data.value.runtime.scheduler.jobCounts.queued??0)+(resource.data.value.runtime.scheduler.jobCounts.running??0)}}</strong><span>排队或执行中</span></article>
        <article><strong>{{resource.data.value.runtime.scheduler.jobCounts.deferred_budget_limit??0}}</strong><span>因日预算不足延期</span></article>
        <article><strong>{{(resource.data.value.runtime.scheduler.jobCounts.failed??0)+(resource.data.value.runtime.scheduler.jobCounts.uncertain??0)+(resource.data.value.runtime.scheduler.jobCounts.blocked_circuit??0)}}</strong><span>失败 / 结果未知 / 熔断</span></article>
      </div>
      <p class="xr-muted">状态统计对应最近计划的榜单日期；无自动计划时对应最近成功日期。当前日预算 {{resource.data.value.runtime.maxCallsPerDay}} 次，主同步与补偿共用预算；达到上限即停止新请求。跨日未完成任务停止自动回补。详细错误与告警由本地管理CLI查看。</p>
    </section>
    <section v-if="resource.data.value.runtime.comments" class="xr-panel xr-section">
      <div class="xr-panel-heading"><div><h2>评论采集预算与轮询</h2><p>评论提交按篇数和计费单位双重限制，与榜单预算独立</p></div><span class="xr-tag">{{resource.data.value.runtime.comments.enabled?'已启用':'关闭'}}</span></div>
      <dl class="xr-status-list">
        <dt>今日评论提交</dt><dd>{{resource.data.value.runtime.comments.submitsToday}} / {{resource.data.value.runtime.comments.maxSubmitsPerDay}} 篇 · {{resource.data.value.runtime.comments.unitsToday}} / {{resource.data.value.runtime.comments.maxUnitsPerDay}} 估算单位</dd>
        <dt>单篇条数</dt><dd>默认 {{resource.data.value.runtime.comments.defaultDataNum}} 条，上限 {{resource.data.value.runtime.comments.maxDataNum}} 条；每20条按1单位预留，实际以账单为准</dd>
        <dt>候选计划</dt><dd>{{scheduleLabel('submit',resource.data.value.runtime.comments.submitCron)}} · 全平台按新增互动/收藏/评论/分享筛选，已提交笔记不自动再次付费</dd>
        <dt>结果检查</dt><dd>{{scheduleLabel('poll',resource.data.value.runtime.comments.pollCron)}} · {{resource.data.value.runtime.comments.pollsToday}} / {{resource.data.value.runtime.comments.maxPollsPerDay}} 次今日查询 · 最短间隔{{resource.data.value.runtime.comments.pollIntervalSeconds}}秒</dd>
        <dt>结果边界</dt><dd>可查询时间前不外呼；单任务最多{{resource.data.value.runtime.comments.maximumPollsPerTask}}次查询；任务ID和笔记ID双校验</dd>
        <dt>下次可检查</dt><dd>{{dateTime(resource.data.value.runtime.comments.nextPollAt)}}（北京时间；到达后在定时窗口查询）</dd>
        <dt>当前任务</dt><dd>{{resource.data.value.runtime.comments.jobCounts.waiting_visible??0}} 等待可见 · {{resource.data.value.runtime.comments.jobCounts.processing??0}} 处理中 · {{resource.data.value.runtime.comments.jobCounts.completed??0}} 完成 · {{resource.data.value.runtime.comments.jobCounts.partial??0}} 部分完成 · {{resource.data.value.runtime.comments.jobCounts.uncertain??0}} 提交结果不确定</dd>
      </dl>
      <p class="xr-muted">提交回执不明或进程中断不自动重提，预算保守计入；只保存必要评论文本、时间、赞/回复数与任务归属，不存评论者头像、ID、IP或图片。</p>
    </section>
    <section class="xr-panel xr-section"><h2>运行方式与数据边界</h2><p class="xr-long-text">普通用户的筛选、排序、详情、评论和趋势只读取已经保存的数据。自动同步由后台按已授权窗口执行，管理员接口复用主程序会话与权限。主程序只展示真实已存数据；榜单和评论受各自预算、幂等与异步回执约束。自动同步由 Cron 产生计划、Queues 消费；本机运行需要局域网预览服务与本地时钟持续在线。</p><p class="xr-muted">已合并到灵感AI，共享登录、页面导航和数据库。正式云端调度尚未部署。</p></section>
  </template>
</section>
</template>

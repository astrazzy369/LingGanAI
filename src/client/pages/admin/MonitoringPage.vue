<script setup lang="ts">
import DiskPanel from "./DiskPanel.vue"
import ProtectionPanel from './ProtectionPanel.vue'
import MaintenanceHealth from './MaintenanceHealth.vue'
import type {CloudUsage} from '../../../shared/cloud-usage'
import ResourceSummary, {type ResourceData} from './ResourceSummary.vue'
import { computed, onMounted, ref } from 'vue';
import { useAdmin, bytes, taskKindLabel } from '../../services/admin';
import AdminState from './AdminState.vue';
interface Platform {
    maintenance?:InstanceType<typeof MaintenanceHealth>['$props']['report']
    resources?:ResourceData|null
    database: {
        available: boolean;
        latencyMs: number;
        source: string;
    };
    bindings: Record<string, boolean>;
    queue: {
        configured: boolean;
        items: {
            source: string;
            pending: number;
            queued: number;
            processing: number;
        }[];
        source: string;
    };
    mail: {
        mode: string;
        ready: boolean;
        windowHours: number;
        events: {
            status: string;
            count: number;
        }[];
        source: string;
    };
    cleanup: {
        items: {
            status: string;
            groups: number;
            expiredGroups: number;
        }[];
        source: string;
    };
    api: {
        requests: number;
        serverErrors: number;
        averageDurationMs: number | null;
        errorRate: number | null;
        windowHours: number;
    };
    processing: {
        items: {
            source: string;
            tasks: number;
            succeeded: number;
            failed: number;
            averageDurationMs: number | null;
        }[];
        windowHours: number;
    };
    cloudflare: {
        usage?:CloudUsage|null
        available: boolean;
        reason: string;
        resources?: {
            name: string;
            status: 'available' | 'unconfigured' | 'unavailable';
            metrics: Record<string, number>;
        }[];
    };
}
const { loading, error, read, load } = useAdmin(), data = ref<Platform>();
const bindings: Record<string, string> = { database: 'D1 数据库', storage: 'R2 文件存储', queue: '视频任务队列', mediaProcessor: '媒体处理服务' };
const resourceLabels: Record<string, string> = { workers: 'Workers 计算', d1: 'D1 数据库', r2: 'R2 文件存储', queues: 'Queues 队列', containers: 'Containers 容器' };
const resourceStatus: Record<string, string> = { available: '已接入', unconfigured: '未接入', unavailable: '暂不可用' };
const resourcePeriods: Record<string, string> = { workers: '近 24 小时', d1: 'UTC 日级汇总，覆盖与近 24 小时相交的日期', r2: '最近容量快照', queues: '当前队列状态', containers: '近 24 小时' };
const metricLabels: Record<string, string> = { requests: '请求数', errors: '异常数', errorRate: '错误率', cpuTimeMs: 'CPU 时间（毫秒）', cpuTimeP50Ms: 'CPU 时间中位数（毫秒）', cpuTimeP99Ms: 'CPU 时间 P99（毫秒）', bytes: '存储容量', storedBytes: '已存储容量', storageBytes: '存储容量', objects: '文件数量', rowsRead: '读取行数', rowsWritten: '写入行数', readQueries: '读取查询', writeQueries: '写入查询', messages: '消息数', backlog: '积压消息', queueDepth: '队列深度', retries: '重试数', failures: '失败数', cpuTimeSeconds: 'CPU 时间（秒）', durationMs: '运行时间（毫秒）', cpuTimeP50: 'CPU 时间中位数（微秒）', cpuTimeP99: 'CPU 时间 P99（微秒）', payloadSize: '文件有效载荷容量', objectCount: '对象数量', backlog_count: '积压消息数量', backlog_bytes: '积压消息容量', oldest_message_timestamp_ms: '最早积压消息时间', cpuTimeSec: 'CPU 时间（秒）', memory: '内存峰值', diskUsage:'磁盘峰值' };
function metricValue(key: string, value: number) {
    if (/bytes$/i.test(key) || ['payloadSize','diskUsage', 'memory', 'backlog_bytes'].includes(key)) return bytes(value);
    if (key === 'oldest_message_timestamp_ms') return value > 0 ? new Date(value).toLocaleString('zh-CN') : '暂无积压消息';
    if (/rate$/i.test(key)) return (value * 100).toFixed(2) + '%';
    return value.toLocaleString('zh-CN', { maximumFractionDigits: 2 });
}
const mailTotal = computed(() => data.value?.mail.events.reduce((total, row) => total + row.count, 0) ?? 0);
const mailFailed = computed(() => data.value?.mail.events.filter(row => row.status === 'failed').reduce((total, row) => total + row.count, 0) ?? 0);
const mailRate = computed(() => mailTotal.value ? (mailFailed.value / mailTotal.value * 100).toFixed(1) + '%' : '暂无投递记录');
const ms = (value: number | null | undefined) => value === null || value === undefined ? '暂无数据' : Math.round(value) + ' ms';
const percent = (value: number | null | undefined) => value === null || value === undefined ? '暂无数据' : (value * 100).toFixed(1) + '%';
async function refresh() { await load(async () => { data.value = await read<Platform>('/admin/dashboard/platform-metrics'); }); }
onMounted(refresh);
</script>
<template>
  <section class="data-page">
    <header class="data-heading">
      <div>
        <p class="eyebrow">
          SYSTEM HEALTH
        </p>
        <h1>
          系统监控
        </h1>
        <p>
          应用自身指标与服务配置状态。缺失平台遥测时明确标记未接入。
        </p>
      </div>
      <button class="secondary-button" :disabled="loading" @click="refresh">
        刷新监控
      </button>
    </header>
    <DiskPanel v-if="data"/>
    <ProtectionPanel v-if="data"/>
    <MaintenanceHealth v-if="data" :report="data.maintenance"/>
    <ResourceSummary v-if="data" :data="data.resources" :cpu="data.cloudflare.resources?.find(x=>x.name==='workers')?.metrics.cpuTimeP99"/>
    <AdminState :loading="loading" :error="error" @retry="refresh"/>
    <template v-if="data">
      <div class="admin-stats">
        <article class="glass-panel admin-stat">
          <span>
            D1 只读探测
          </span>
          <strong>
            {{data.database.available?'正常':'不可用'}}
          </strong>
          <small>
            {{data.database.latencyMs}} ms · 单次查询延迟
          </small>
        </article>
        <article class="glass-panel admin-stat">
          <span>
            近 24 小时 API 请求
          </span>
          <strong>
            {{data.api.requests}}
          </strong>
          <small>
            服务端异常 {{data.api.serverErrors}} · {{percent(data.api.errorRate)}}
          </small>
        </article>
        <article class="glass-panel admin-stat">
          <span>
            API 平均响应
          </span>
          <strong>
            {{ms(data.api.averageDurationMs)}}
          </strong>
          <small>
            应用请求日志 · 近 24 小时
          </small>
        </article>
        <article class="glass-panel admin-stat">
          <span>
            近 24 小时邮件事件
          </span>
          <strong>
            {{mailTotal}}
          </strong>
          <small>
            失败 {{mailFailed}} · 失败率 {{mailRate}}
          </small>
        </article>
      </div>
      <section class="glass-panel admin-section">
        <h2>
          服务绑定与平台遥测
        </h2>
        <div class="admin-toolbar">
          <span v-for="(configured,key) in data.bindings" :key="key" class="admin-tag">
            {{bindings[key]??key}} · {{configured?'已配置':'未配置'}}
          </span>
        </div>
        <p class="admin-help">
          已配置表示部署绑定存在，实际可用性以任务结果和服务检查为准。
        </p>
        <p class="admin-help">
          Cloudflare 平台指标通过只读分析凭据读取。每项资源独立显示接入状态；未配置或无法获取的指标保持暂无数据。
        </p>
        <div v-if="data.cloudflare.resources?.length" class="admin-table-wrap">
          <table class="admin-table">
            <thead>
              <tr>
                <th>平台资源</th>
                <th>接入状态</th>
                <th>真实指标</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="resource in data.cloudflare.resources" :key="resource.name">
                <td>{{resourceLabels[resource.name]??resource.name}}</td>
                <td>
                  {{resourceStatus[resource.status]??resource.status}}
                  <small>{{resourcePeriods[resource.name]}}</small>
                </td>
                <td>
                  <small v-for="(value,key) in resource.metrics" :key="key">
                    {{metricLabels[key]??key}}：{{metricValue(String(key),value)}}
                  </small>
                  <span v-if="!Object.keys(resource.metrics).length" class="admin-help">
                    {{resource.status==='unconfigured'?'未配置所需只读分析凭据或资源标识':resource.status==='unavailable'?'暂时无法读取，请检查连接和只读权限':'当前时段没有样本'}}
                  </span>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
        <p v-else class="admin-warning">
          Cloudflare 平台遥测：{{data.cloudflare.available?'已接入':'未接入'}}。平台容量与资源指标暂无数据。
        </p>
      </section>
      <div class="admin-columns">
        <section class="glass-panel admin-section">
          <h2>
            待处理任务
          </h2>
          <p class="admin-help">
            来自 D1 持久化任务状态，非 Cloudflare 队列深度。任务队列 {{data.queue.configured?'已配置':'未配置'}}。
          </p>
          <table v-if="data.queue.items.length" class="admin-table">
            <thead>
              <tr>
                <th>
                  来源
                </th>
                <th>
                  待处理
                </th>
                <th>
                  排队
                </th>
                <th>
                  处理中
                </th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="row in data.queue.items" :key="row.source">
                <td>
                  {{taskKindLabel[row.source]??row.source}}
                </td>
                <td>
                  {{row.pending}}
                </td>
                <td>
                  {{row.queued}}
                </td>
                <td>
                  {{row.processing}}
                </td>
              </tr>
            </tbody>
          </table>
          <p v-else class="admin-empty">
            暂无待处理任务。
          </p>
        </section>
        <section class="glass-panel admin-section">
          <h2>
            资产生命周期
          </h2>
          <table v-if="data.cleanup.items.length" class="admin-table">
            <thead>
              <tr>
                <th>
                  状态
                </th>
                <th>
                  文件组
                </th>
                <th>
                  到期组
                </th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="row in data.cleanup.items" :key="row.status">
                <td>
                  {{row.status}}
                </td>
                <td>
                  {{row.groups}}
                </td>
                <td>
                  {{row.expiredGroups}}
                </td>
              </tr>
            </tbody>
          </table>
          <p v-else class="admin-empty">
            暂无资产组记录。
          </p>
          <RouterLink class="secondary-button" to="/admin/storage">
            查看清理记录
          </RouterLink>
        </section>
      </div>
      <section class="glass-panel admin-section">
        <h2>
          任务表现 · 近 24 小时
        </h2>
        <p class="admin-help">
          模型、视频与媒体处理基于真实任务。文本与图片显示已记录调用延迟；视频与媒体显示创建至完成的耗时，包含排队时间。缺失时显示暂无数据。
        </p>
        <div class="admin-table-wrap">
          <table v-if="data.processing.items.length" class="admin-table">
            <thead>
              <tr>
                <th>
                  来源
                </th>
                <th>
                  任务
                </th>
                <th>
                  成功
                </th>
                <th>
                  失败
                </th>
                <th>
                  已完成成功率
                </th>
                <th>
                  平均耗时
                </th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="row in data.processing.items" :key="row.source">
                <td>
                  {{taskKindLabel[row.source]??row.source}}
                </td>
                <td>
                  {{row.tasks}}
                </td>
                <td>
                  {{row.succeeded}}
                </td>
                <td>
                  {{row.failed}}
                </td>
                <td>
                  {{row.succeeded+row.failed?(row.succeeded/(row.succeeded+row.failed)*100).toFixed(1)+'%':'暂无数据'}}
                </td>
                <td>
                  {{ms(row.averageDurationMs)}}
                </td>
              </tr>
            </tbody>
          </table>
          <p v-else class="admin-empty">
            暂无任务统计。
          </p>
        </div>
      </section>
      <section class="glass-panel admin-section">
        <h2>
          邮件管理 · 近 {{data.mail.windowHours}} 小时
        </h2>
        <p class="admin-help">
          发送模式 {{data.mail.mode}} · {{data.mail.ready?'配置可用':'未配置或不可用'}}。统计来自邮件投递事件，不发送测试邮件。
        </p>
        <div class="admin-toolbar">
          <span v-for="row in data.mail.events" :key="row.status" class="admin-tag">
            {{row.status}} · {{row.count}}
          </span>
        </div>
        <p v-if="!data.mail.events.length" class="admin-empty">
          暂无邮件投递记录。
        </p>
        <p class="admin-help">
          退信与供应商账户额度监控未接入。邮件发送间隔和实际限流值见系统设置。
        </p>
        <div class="admin-actions">
          <RouterLink class="secondary-button" to="/admin/logs">
            查看邮件日志
          </RouterLink>
          <RouterLink class="secondary-button" to="/admin/settings">
            查看限流配置
          </RouterLink>
        </div>
      </section>
    </template>
  </section>
</template>

<script setup lang="ts">
import MailServicePanel from './MailServicePanel.vue'
import AlertMailPanel from "./AlertMailPanel.vue"
import { computed, onMounted, ref } from 'vue';
import { useAdmin, date, query, type Page } from '../../services/admin';
import AdminState from './AdminState.vue';
import AdminPager from './AdminPager.vue';
const revision=ref(0), alertRevision=ref(0)
function updated(published:boolean){if(published)alertRevision.value++;void refresh(0)}
interface Mail {
    mode: string;
    ready: boolean;
    windowHours: number;
    events: {
        status: string;
        count: number;
    }[];
}
interface Event {
    id: string;
    purpose: string;
    status: string;
    createdAt: number;
}
const { loading, error, read, load } = useAdmin(), mail = ref<Mail>(), items = ref<Event[]>([]), offset = ref(0), nextOffset = ref<number | null>(null);
const labels: Record<string, string> = { service_test:'服务测试',device_login:'新设备验证',cloudflare:'Cloudflare 邮件',alert_login:'异常登录',alert_usage:'模型用量',alert_cost:'模型费用', sent: '发送成功', failed: '发送失败', accepted: '供应商已接受', queued: '待发送', console: '本地控制台', tencent:'腾讯云 SES',resend: 'Resend 邮件服务', disabled: '未启用', register: '注册验证', reset_password: '密码重置', password_reset: '密码重置' };
const total = computed(() => mail.value?.events.reduce((count, row) => count + row.count, 0) ?? 0);
const sent = computed(() => mail.value?.events.filter(row => (row.status === 'sent' || row.status === 'accepted')).reduce((count, row) => count + row.count, 0) ?? 0);
const failed = computed(() => mail.value?.events.filter(row => row.status === 'failed').reduce((count, row) => count + row.count, 0) ?? 0);
async function refresh(at = offset.value) { await load(async () => { const [metrics, events] = await Promise.all([read<{
        mail: Mail;
    }>('/admin/dashboard/platform-metrics'), read<Page<Event>>('/admin/logs' + query({ kind: 'email', offset: at, limit: 20 }))]); mail.value = metrics.mail; items.value = events.items; nextOffset.value = events.nextOffset; offset.value = at; }); }
onMounted(() => refresh());
</script>
<template>
  <section class="data-page">
    <header class="data-heading">
      <div>
        <p class="eyebrow">
          MAIL OPERATIONS
        </p>
        <h1>
          邮件服务管理
        </h1>
        <p>
          配置发件邮箱、验证码和安全提醒，查看邮件投递记录。
        </p>
      </div>
      <button class="secondary-button" :disabled="loading" @click="revision++;refresh()">
        刷新邮件数据
      </button>
    </header>
    <AdminState :loading="loading" :error="error" @retry="refresh()"/>
    <MailServicePanel :refresh="revision" @changed="updated"/>
    <AlertMailPanel :refresh="revision+alertRevision"/>
    <template v-if="mail">
      <div class="admin-stats">
        <article class="glass-panel admin-stat">
          <span>
            近 {{mail.windowHours}} 小时投递事件
          </span>
          <strong>
            {{total}}
          </strong>
          <small>
            {{labels[mail.mode]??mail.mode}} · {{mail.ready?'配置可用':'未配置或不可用'}}
          </small>
        </article>
        <article class="glass-panel admin-stat">
          <span>
            已接受
          </span>
          <strong>
            {{sent}}
          </strong>
          <small>
            供应商已接受投递
          </small>
        </article>
        <article class="glass-panel admin-stat">
          <span>
            未确认接受
          </span>
          <strong>
            {{failed}}
          </strong>
          <small>
            含失败及结果待核对的提交
          </small>
        </article>
        <article class="glass-panel admin-stat">
          <span>
            未确认接受比例
          </span>
          <strong>
            {{total?(failed/total*100).toFixed(1)+'%':'暂无数据'}}
          </strong>
          <small>
            失败或待核对 / 投递事件
          </small>
        </article>
      </div>
      <section class="glass-panel admin-section">
        <h2>
          服务与限额
        </h2>
        <p class="admin-help">
          验证码的发送间隔与 IP 限流在系统设置中管理。告警邮件按提醒去重，结果不明时不自动重发。供应商接受后仍可能退信，收件箱送达情况尚未接入。
        </p>
        <div class="admin-actions">
          <RouterLink class="secondary-button" to="/admin/settings">
            管理邮件间隔与查看限流
          </RouterLink>
        </div>
      </section>
    </template>
    <section class="glass-panel admin-section">
      <h2>
        邮件投递日志
      </h2>
      <div v-if="items.length" class="admin-table-wrap">
        <table class="admin-table">
          <thead>
            <tr>
              <th>
                时间
              </th>
              <th>
                事件 ID
              </th>
              <th>
                用途
              </th>
              <th>
                结果
              </th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="row in items" :key="row.id">
              <td>
                {{date(row.createdAt)}}
              </td>
              <td class="admin-code">
                {{row.id}}
              </td>
              <td>
                {{labels[row.purpose]??row.purpose}}
              </td>
              <td>
                {{(row.purpose.startsWith('alert_')||row.purpose==='service_test')&&row.status==='failed'?'待核对':labels[row.status]??row.status}}
              </td>
            </tr>
          </tbody>
        </table>
      </div>
      <p v-else-if="!loading" class="admin-empty">
        暂无邮件投递记录。
      </p>
      <AdminPager :offset="offset" :next-offset="nextOffset" :loading="loading" @page="refresh"/>
    </section>
  </section>
</template>

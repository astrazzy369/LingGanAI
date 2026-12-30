<script setup lang="ts">
import {safetyLabel} from '../../../../shared/daily-safety'
import ChangeHistory from "./ChangeHistory.vue"
import { onMounted, ref } from 'vue';
import { useAdmin, query, date, type Page } from '../../services/admin';
import AdminState from './AdminState.vue';
import AdminPager from './AdminPager.vue';
interface Log {
    ip?:string; location?:string; browser?:string; os?:string; device?:string; fingerprint?:string; risk?:string;
    id: string;
    kind?: string;
    userId?: string;
    userEmail?: string|null;
    event?: string;
    purpose?: string;
    status?: string;
    source?: string;
    taskKind?: string;
    errorCode?: string | null;
    createdAt: number;
    adminUserId?: string;
    action?: string;
    targetId?: string;
    targetEmail?:string|null;
    metadata?: Record<string, unknown>;
    method?: string;
    route?: string;
    durationMs?: number;
}
const { loading, error, read, load } = useAdmin(), items = ref<Log[]>([]), kind = ref('auth'), q = ref(''), offset = ref(0), nextOffset = ref<number | null>(null);
async function refresh(at = offset.value) { await load(async () => { const data = await read<Page<Log>>((kind.value === 'audit' ? '/admin/audit-logs' : '/admin/logs') + query({ kind: kind.value === 'audit' ? undefined : kind.value, q: q.value.trim(), offset: at, limit: 20 })); items.value = data.items; nextOffset.value = data.nextOffset; offset.value = at; }); }
function metadata(row: Log) {
 if(row.action==='daily_safety_changed'&&row.metadata){
  const m=row.metadata
  return '全站 '+safetyLabel(m.globalMode,m.globalLimit)+' · 单用户 '+safetyLabel(m.userMode,m.userLimit)
 }
 return row.metadata ? Object.entries(row.metadata).filter(([, value]) => typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean').map(([key, value]) => key + ': ' + String(value)).join(' · ') : ''; }
onMounted(() => refresh());
</script>
<template>
  <section class="data-page">
    <header class="data-heading">
      <div>
        <p class="eyebrow">
          EVENTS & AUDIT
        </p>
        <h1>
          日志中心
        </h1>
        <p>
          查询认证、API、邮件、任务、清理与管理员操作记录。
        </p>
      </div>
    </header>
    <ChangeHistory/>
    <section class="glass-panel admin-section">
      <form class="admin-toolbar" @submit.prevent="refresh(0)">
        <label>
          日志分类
          <select v-model="kind" :disabled="loading" @change="refresh(0)">
            <option value="login">登录成功记录</option>
            <option value="auth">
              认证与安全
            </option>
            <option value="api">
              API 请求
            </option>
            <option value="email">
              邮件投递
            </option>
            <option value="task">
              AI 与媒体任务
            </option>
            <option value="cleanup">
              文件清理
            </option>
            <option value="audit">
              管理员审计
            </option>
          </select>
        </label>
        <label>
          记录查询
          <input v-model="q" placeholder="账号邮箱 / 记录 ID / 用户 ID / 目标 ID" maxlength="200">
        </label>
        <button class="secondary-button" :disabled="loading">
          查询日志
        </button>
      </form>
      <p class="admin-help">
        普通日志保留 30 天，管理员审计保留 180 天。只展示安全元数据；无密码、验证码、完整 Key 或用户正文。
      </p>
      <AdminState :loading="loading" :error="error" :empty="!items.length" @retry="refresh()"/>
      <div v-if="items.length" class="admin-table-wrap">
        <table class="admin-table">
          <thead>
            <tr>
              <th>
                时间 / 记录
              </th>
              <th>
                事件 / 操作
              </th>
              <th>
                用户 / 操作人
              </th>
              <th>
                状态 / 错误码
              </th>
              <th>
                安全摘要
              </th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="row in items" :key="row.id">
              <td>
                {{date(row.createdAt)}}
                <small class="admin-code">
                  {{row.id}}
                </small>
              </td>
              <td>
                {{row.event==='login'?'登录成功':row.action??row.event??row.method??row.kind}}
                <small>
                  {{row.purpose??row.taskKind??row.source??row.route}}
                </small>
              </td>
              <td class="admin-code">
                {{row.userEmail??row.adminUserId??row.userId??'—'}}
                <small v-if="row.userEmail">{{row.adminUserId??row.userId}}</small>
              </td>
              <td>
                {{row.status??'—'}}
                <small>
                  {{row.errorCode??''}}
                </small>
              </td>
              <td>
                {{row.targetEmail??row.targetId??''}}<small v-if="row.targetEmail">{{row.targetId}}</small>
                <small>
                  <template v-if="row.kind==='login'">
                    {{row.ip||'IP 未提供'}} · {{row.location||'地区未知'}}<br>
                    {{row.browser||'浏览器未知'}} {{row.os}} {{row.device}} · {{row.risk||'—'}}<br>
                    设备指纹 {{row.fingerprint||'未记录'}}
                  </template>{{metadata(row)}}
                </small>
                <span v-if="row.durationMs!==undefined">
                  {{row.durationMs}} ms
                </span>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
      <AdminPager :offset="offset" :next-offset="nextOffset" :loading="loading" @page="refresh"/>
    </section>
  </section>
</template>

<script setup lang="ts">
import {useAdminPanel} from '../../layouts/admin-menu'
const panel=useAdminPanel()
import DependencySecurity from './DependencySecurity.vue'
import RuntimeSettings from '../../components/RuntimeSettings.vue'
import RedfoxSettings from '../../components/RedfoxSettings.vue'
import ShortcutInstallationSettings from '../../components/ShortcutInstallationSettings.vue'
import { onMounted, ref } from 'vue';
import { useAdmin } from '../../services/admin';
import AdminState from './AdminState.vue';
interface Setting<T> {
    value: T;
    version: number;
}
interface Detail {
    registrationMode: Setting<string>;
    authLimits: Setting<{
        sendIntervalSeconds?: number;
    }>;
    downloadMaxDownloads: Setting<number>;
    uploadMaxBytes: Setting<number>;
    taskOpenLimit: Setting<number>;
    effectiveLimits: {
        key: string;
        value: number | string;
        source: string;
        editable: boolean;
        windowSeconds?: number;
    }[];
}
type Key = 'registrationMode' | 'authLimits' | 'downloadMaxDownloads' | 'uploadMaxBytes' | 'taskOpenLimit';
const { loading, busy, error, message, read, load, action, mutate } = useAdmin(), detail = ref<Detail>(), mode = ref('invite_only'), interval = ref(60), downloads = ref(1), uploadMib = ref(8), openTasks = ref(10), initialized = ref(false);
const limitLabels: Record<string, string> = { 'email.sendIntervalSeconds': '验证码重发间隔（秒）', 'email.perIp': '每 IP 验证码请求次数', 'login.perEmail': '每邮箱登录尝试次数', 'login.perIp': '每 IP 登录尝试次数', 'downloads.maxDownloads': '新下载授权默认次数', 'upload.maxBytes': '上传文件大小（字节）', 'tasks.openPerUser': '每用户同时打开的创作任务上限', 'video.activePerUser': '每用户同时进行的视频批次', 'image.hardMaxBytes': '图片文件硬上限（字节）', 'media.hardMaxBytes': '媒体文件硬上限（字节）', 'media.maxAttempts': '媒体任务最大尝试次数', 'uploads.maxImageBytes': '原图上传大小上限（字节）', 'uploads.hardMaxImageBytes': '原图上传硬上限（字节）', 'video.maxSourceImageBytes': '视频源图片大小上限（字节）', 'media.maxSourceVideoBytes': '媒体源视频大小上限（字节）', 'provider.activePerUser': '每用户同时进行的模型调用', 'media.deadlineSeconds': '媒体处理总时限（秒）', 'downloads.activeLinksPerUser': '每用户有效下载授权数量' };
function label(key: string) { return limitLabels[key] ?? key.replaceAll('.', ' / '); }
async function refresh(reset = false) { await load(async () => { detail.value = await read<Detail>('/admin/settings/detail'); if (reset || !initialized.value) {
    mode.value = detail.value.registrationMode.value;
    interval.value = detail.value.authLimits.value.sendIntervalSeconds ?? 60;
    downloads.value = detail.value.downloadMaxDownloads.value;
    uploadMib.value = (detail.value.uploadMaxBytes?.value ?? 8388608) / 1048576;
    openTasks.value = detail.value.taskOpenLimit?.value ?? 10;
    initialized.value = true;
} }); }
async function save(key: Key) { if (!detail.value)
    return; const values = { registrationMode: mode.value, authLimits: { ...detail.value.authLimits.value, sendIntervalSeconds: interval.value }, downloadMaxDownloads: downloads.value, uploadMaxBytes: Math.round(uploadMib.value * 1048576), taskOpenLimit: openTasks.value }; const names = { registrationMode: 'registration_mode', authLimits: 'auth_limits', downloadMaxDownloads: 'download_max_downloads', uploadMaxBytes: 'upload_max_bytes', taskOpenLimit: 'task_open_limit' }; await action(async () => { await mutate('/admin/settings', { key: names[key], value: values[key], expectedVersion: detail.value![key].version }); await refresh(); }, '设置已保存，已记录管理员审计'); }
onMounted(() => {if(panel.value.tab==='general')void refresh()});
</script>
<template>
  <section class="data-page">
    <header class="data-heading">
      <div>
        <p class="eyebrow">
          SYSTEM CONFIGURATION
        </p>
        <h1>
          {{panel.label}}
        </h1>
        <p v-if="panel.tab==='general'">
          版本检查保护并行修改，冲突时保留当前输入。
        </p>
      </div>
      <button v-if="panel.tab==='general'" class="secondary-button" :disabled="loading||busy" @click="refresh()">
        读取最新版本（保留输入）
      </button>
    </header>
    <DependencySecurity v-if="panel.tab==='dependencies'"/>
    <RuntimeSettings v-else-if="panel.tab==='runtime'"/>
    <RedfoxSettings v-else-if="panel.tab==='redfox'"/>
    <ShortcutInstallationSettings v-else-if="panel.tab==='shortcuts'"/>
    <template v-else>
    <AdminState :loading="loading" :error="error" :message="message" @retry="refresh()"/>
    <section v-if="detail" class="glass-panel admin-section">
      <h2>
        注册与访问
      </h2>
      <div class="admin-form">
        <form @submit.prevent="save('registrationMode')">
          <label>
            注册模式
            <select v-model="mode" :disabled="loading||busy">
              <option value="invite_only">
                仅邀请码注册
              </option>
              <option value="open">
                开放注册
              </option>
            </select>
          </label>
          <p class="admin-help">
            当前服务值：{{detail.registrationMode.value}} · v{{detail.registrationMode.version}}
          </p>
          <button class="secondary-button" :disabled="loading||busy">
            保存注册模式
          </button>
        </form>
        <form @submit.prevent="save('authLimits')">
          <label>
            验证码重发间隔（秒）
            <input v-model.number="interval" type="number" min="60" max="3600" required :disabled="loading||busy">
          </label>
          <p class="admin-help">
            当前服务值：{{detail.authLimits.value.sendIntervalSeconds??60}} 秒 · v{{detail.authLimits.version}}
          </p>
          <button class="secondary-button" :disabled="loading||busy">
            保存邮件间隔
          </button>
        </form>
        <form @submit.prevent="save('downloadMaxDownloads')">
          <label>
            新建下载授权默认次数
            <input v-model.number="downloads" type="number" min="1" max="100" required :disabled="loading||busy">
          </label>
          <p class="admin-help">
            当前服务值：{{detail.downloadMaxDownloads.value}} · v{{detail.downloadMaxDownloads.version}}。仅影响后续新建授权。
          </p>
          <button class="secondary-button" :disabled="loading||busy">
            保存下载次数
          </button>
        </form>
        <form v-if="detail.uploadMaxBytes" @submit.prevent="save('uploadMaxBytes')">
          <label>
            上传文件大小上限（MiB）
            <input v-model.number="uploadMib" type="number" min="1" max="8" step="0.5" required :disabled="loading||busy">
          </label>
          <p class="admin-help">
            当前服务值：{{detail.uploadMaxBytes.value/1048576}} MiB · v{{detail.uploadMaxBytes.version}}。硬上限 8 MiB。
          </p>
          <button class="secondary-button" :disabled="loading||busy">
            保存上传上限
          </button>
        </form>
        <form v-if="detail.taskOpenLimit" @submit.prevent="save('taskOpenLimit')">
          <label>
            每用户同时打开的创作任务上限
            <input v-model.number="openTasks" type="number" min="1" max="10" required :disabled="loading||busy">
          </label>
          <p class="admin-help">
            当前服务值：{{detail.taskOpenLimit.value}} · v{{detail.taskOpenLimit.version}}。允许 1–10。图片任务独立计数，其他创作任务合并计数，两组各自使用此上限。
          </p>
          <button class="secondary-button" :disabled="loading||busy">
            保存工作区任务上限
          </button>
        </form>
      </div>
    </section>
    <section v-if="detail" class="glass-panel admin-section">
      <h2>
        有效限制
      </h2>
      <p class="admin-help">
        以下为服务端实际限制。部署或代码管理的限制只读，未开放页面修改。
      </p>
      <div class="admin-table-wrap">
        <table class="admin-table">
          <thead>
            <tr>
              <th>
                限制
              </th>
              <th>
                当前值
              </th>
              <th>
                来源
              </th>
              <th>
                管理方式
              </th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="limit in detail.effectiveLimits.filter(item=>item.key!=='media.deadlineSeconds')" :key="limit.key">
              <td>
                {{label(limit.key)}}
              </td>
              <td>
                {{limit.value}}
                <small v-if="limit.windowSeconds">
                  窗口 {{limit.windowSeconds}} 秒
                </small>
              </td>
              <td>
                {{limit.editable?'管理员设置':'系统固定限制'}}
              </td>
              <td>
                {{limit.editable?'在上方修改':'只读'}}
              </td>
            </tr>
          </tbody>
        </table>
      </div>
      <RouterLink class="secondary-button" to="/admin/storage">
        管理文件保留期限
      </RouterLink>
    </section>
    </template>
  </section>
</template>

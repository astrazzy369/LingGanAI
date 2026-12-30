<script setup lang="ts">
import {confirmAction} from '../../services/decision'
import { computed, onMounted, ref, watch } from 'vue';
import { useAdmin, bytes, date, query } from '../../services/admin';
import AdminState from './AdminState.vue';
interface Policy {
    assetType: string;
    retentionMs: number;
    version: number;
    updatedAt: number | null;
}
interface Summary {
    assetType: string;
    files: number;
    bytes: number;
    expiredFiles: number;
    expiredBytes: number;
}
interface Preview {
    previewId: string;
    expiresAt: number;
    assetType: string;
    retentionMs: number;
    groups: number;
    files: number;
    bytes: number;
    expiringFiles: number;
    expiringBytes: number;
    shortening: boolean;
    extending: boolean;
    shortenedGroups: number;
    shortenedFiles: number;
    extendedGroups: number;
    extendedFiles: number;
    hasMore: boolean;
}
interface Cleanup {
    id: string;
    kind: 'cleanup' | 'bulk_policy';
    status: string;
    assetType: string;
    createdAt: number;
    updatedAt: number;
    groups: number | null;
    files: number | null;
    bytes: number | null;
    attempts: number | null;
    errorCode: string | null;
    deletedAt: number | null;
    deletedBytes: number | null;
    appliedGroups: number | null;
    appliedFiles: number | null;
    skippedGroups: number | null;
}
const { loading, busy, error, message, read, load, action, mutate } = useAdmin(), items = ref<Policy[]>([]), summary = ref<Summary[]>([]), assetType = ref('generated_image'), hours = ref(24), userId = ref(''), preview = ref<Preview>(), runs = ref<Cleanup[]>([]), cursor = ref<string | undefined>(), nextCursor = ref<string | null>(null), history = ref<(string | undefined)[]>([]), initialized = ref(false);
const labels: Record<string, string> = { generated_image: '生成图片', generated_video: 'Live 图与生成视频', product_original: '产品原图', reference_original: '参考原图', paired_media: 'Live 配对媒体', motion_photo: '动态照片' };
const affectedUsers = computed(() => userId.value.trim() ? '仅影响用户 ' + userId.value.trim() : '影响所有用户')
const policy = computed(() => items.value.find(row => row.assetType === assetType.value));
function choose() { if (policy.value)
    hours.value = policy.value.retentionMs / 3600000; preview.value = undefined; }
watch([assetType, hours, userId], () => { preview.value = undefined; });
async function loadPolicies() { const data = await read<{
    items: Policy[];
    summary: Summary[];
}>('/admin/storage/policies'); items.value = data.items; summary.value = data.summary; if (!initialized.value) {
    choose();
    initialized.value = true;
} }
async function loadRuns(at = cursor.value) { const data = await read<{
    items: Cleanup[];
    nextCursor: string | null;
}>('/admin/storage/cleanup-runs' + query({ cursor: at, limit: 20 })); runs.value = data.items; nextCursor.value = data.nextCursor; cursor.value = at; }
async function refresh() { await load(async () => { await Promise.all([loadPolicies(), loadRuns()]); }); }
async function save() { if (!policy.value)
    return; await action(async () => { await mutate('/admin/storage/policies', { assetType: assetType.value, retentionMs: Math.round(hours.value * 3600000), expectedVersion: policy.value!.version }, 'PUT'); await loadPolicies(); }, '新文件保留策略已保存，历史文件期限保持原快照'); }
async function makePreview() { preview.value = undefined; await action(async () => { preview.value = await mutate<Preview>('/admin/storage/preview-bulk-policy', { assetType: assetType.value, retentionMs: Math.round(hours.value * 3600000), ...(userId.value.trim() ? { userId: userId.value.trim() } : {}) }); await loadRuns(); }, '历史文件预览已生成，请核对影响后确认应用'); }
async function apply() { const current = preview.value; if (!current)
    return; if (!await confirmAction('应用历史文件策略？',affectedUsers.value + '，涉及 ' + current.groups + ' 个文件组、' + current.files + ' 个文件（' + bytes(current.bytes) + '）。缩短 ' + current.shortenedFiles + ' 个文件，延长 ' + current.extendedFiles + ' 个文件。' + (current.shortening ? '缩短后到期文件可能随后被清理，无法恢复。' : '仅仍有效的历史文件参与调整。'),'应用策略',current.shortening?'danger':'normal'))
    return; await action(async () => { const result = await mutate<{
    appliedGroups: number;
    appliedFiles: number;
    skippedGroups: number;
}>('/admin/storage/apply-bulk-policy', { previewId: current.previewId, confirm: true }, 'POST', true); preview.value = undefined; await Promise.all([loadPolicies(), loadRuns()]); message.value = '已应用 ' + result.appliedGroups + ' 组 / ' + result.appliedFiles + ' 个文件，跳过 ' + result.skippedGroups + ' 组'; }, ''); }
async function next() { if (!nextCursor.value)
    return; const previous = cursor.value; await load(async () => { await loadRuns(nextCursor.value!); history.value.push(previous); }); }
async function previous() { if (!history.value.length)
    return; const at = history.value[history.value.length - 1]; await load(async () => { await loadRuns(at); history.value.pop(); }); }
onMounted(refresh);
</script>
<template>
  <section class="data-page">
    <header class="data-heading">
      <div>
        <p class="eyebrow">
          STORAGE LIFECYCLE
        </p>
        <h1>
          存储策略
        </h1>
        <p>
          生成图片和 Live 图可分别设置期限。模板、上传原图和参考资料长期保存。
        </p>
      </div>
      <button class="secondary-button" :disabled="loading||busy" @click="refresh">
        读取最新版本（保留输入）
      </button>
    </header>
    <AdminState :loading="loading" :error="error" :message="message" @retry="refresh"/>
    <section class="glass-panel admin-section">
      <h2>
        文件容量与到期情况
      </h2>
      <div class="admin-table-wrap">
        <table v-if="summary.length" class="admin-table">
          <thead>
            <tr>
              <th>
                资产类别
              </th>
              <th>
                文件数量
              </th>
              <th>
                登记容量
              </th>
              <th>
                到期文件
              </th>
              <th>
                待清理容量
              </th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="row in summary" :key="row.assetType">
              <td>
                {{labels[row.assetType]??row.assetType}}
                <small v-if="row.assetType.endsWith('_original')"> · 长期保存</small>
              </td>
              <td>
                {{row.files}}
              </td>
              <td>
                {{bytes(row.bytes)}}
              </td>
              <td>
                {{row.expiredFiles}}
              </td>
              <td>
                {{bytes(row.expiredBytes)}}
              </td>
            </tr>
          </tbody>
        </table>
        <p v-else-if="!loading" class="admin-empty">
          暂无文件登记。
        </p>
      </div>
      <p class="admin-help">
        统计来自应用文件登记，不等同于 R2 平台账单容量。到期文件由清理任务处理。
      </p>
    </section>
    <section class="glass-panel admin-section">
      <h2>
        保留期限
      </h2>
      <form class="admin-form" @submit.prevent="save">
        <label>
          <span id="retention-asset-label">资产类别</span>
          <select aria-labelledby="retention-asset-label" v-model="assetType" :disabled="busy||loading" @change="choose">
            <option v-for="row in items" :key="row.assetType" :value="row.assetType">
              {{labels[row.assetType]??row.assetType}}
            </option>
          </select>
        </label>
        <label>
          保留小时数（1–720 小时）
          <input v-model.number="hours" type="number" min="1" max="720" step="1" required :disabled="busy||loading">
        </label>
        <p v-if="policy" class="admin-help">
          服务器当前值 {{policy.retentionMs/3600000}} 小时 · v{{policy.version}} · 更新于 {{date(policy.updatedAt)}}。期限从文件组创建时间计算；保存只影响新文件。
        </p>
        <button class="secondary-button" :disabled="busy||loading||!policy">
          保存新文件策略
        </button>
      </form>
      <hr style="border:0;border-top:1px solid #e5dbea;margin:24px 0">
      <h3>
        历史文件批量应用
      </h3>
      <div class="admin-form">
        <label>
          限定用户 ID（可选）
          <input v-model="userId" maxlength="200" placeholder="留空表示所有用户" :disabled="busy||loading">
        </label>
        <p class="admin-help">
          仅在预览确认后应用于仍有效历史文件，过期或已删除文件无法恢复。期限从文件组创建时计算，Live 图封面与视频一同处理；衍生文件不超过原视频期限。每次最多预览 500 组，预览有效期内确认。
        </p>
        <button class="secondary-button" :disabled="busy||loading||!policy||!Number.isFinite(hours)||hours<1||hours>720" @click="makePreview">
          预览历史文件影响
        </button>
      </div>
      <article v-if="preview" class="admin-warning" style="margin-top:22px">
        <h3>
          批量应用预览
        </h3>
        <p>
          <strong>{{ affectedUsers }}</strong>
        </p>
        <p>
          类别 {{labels[preview.assetType]??preview.assetType}} · 新期限 {{preview.retentionMs/3600000}} 小时
        </p>
        <p>
          {{preview.groups}} 组 · {{preview.files}} 个文件 · {{bytes(preview.bytes)}}；预计到期 {{preview.expiringFiles}} 个文件 / {{bytes(preview.expiringBytes)}}。
        </p>
        <p>
          预览到期：{{date(preview.expiresAt)}} · 缩短 {{preview.shortenedGroups}} 组 / {{preview.shortenedFiles}} 文件；延长 {{preview.extendedGroups}} 组 / {{preview.extendedFiles}} 文件。
        </p>
        <p v-if="preview.hasMore">
          仍有更多符合条件的文件组，应用本批后请重新预览。
        </p>
        <button class="secondary-button admin-danger" :disabled="busy||loading||!preview.groups||preview.expiresAt<=Date.now()" @click="apply">
          确认应用历史文件策略
        </button>
      </article>
    </section>
    <section class="glass-panel admin-section">
      <h2>
        清理与批量策略记录
      </h2>
      <div v-if="runs.length" class="admin-table-wrap">
        <table class="admin-table">
          <thead>
            <tr>
              <th>
                时间 / 类型
              </th>
              <th>
                类别 / 状态
              </th>
              <th>
                文件 / 容量
              </th>
              <th>
                处理结果
              </th>
              <th>
                错误码
              </th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="row in runs" :key="row.id">
              <td>
                {{date(row.updatedAt)}}
                <small>
                  {{row.kind==='cleanup'?'文件清理':'批量策略'}}
                </small>
              </td>
              <td>
                {{labels[row.assetType]??row.assetType}}
                <small>
                  {{row.status}}
                </small>
              </td>
              <td>
                {{row.files??'—'}} 个
                <small>
                  {{row.bytes===null?'—':bytes(row.bytes)}}
                </small>
              </td>
              <td v-if="row.kind==='cleanup'">
                重试 {{row.attempts??0}} 次
                <small>
                  {{row.deletedAt?'清理于 '+date(row.deletedAt):'尚未完成清理'}} · {{row.deletedBytes===null?'—':bytes(row.deletedBytes)}}
                </small>
              </td>
              <td v-else>
                应用 {{row.appliedGroups??0}} 组 / {{row.appliedFiles??0}} 文件
                <small>
                  跳过 {{row.skippedGroups??0}} 组
                </small>
              </td>
              <td>
                {{row.errorCode??'—'}}
              </td>
            </tr>
          </tbody>
        </table>
      </div>
      <p v-else-if="!loading" class="admin-empty">
        暂无清理或批量策略记录。
      </p>
      <nav class="admin-pager" aria-label="清理记录分页">
        <button class="secondary-button" :disabled="busy||loading||!history.length" @click="previous">
          上一页
        </button>
        <span>
          第 {{history.length+1}} 页
        </span>
        <button class="secondary-button" :disabled="busy||loading||!nextCursor" @click="next">
          下一页
        </button>
      </nav>
    </section>
  </section>
</template>

<script setup lang="ts">
import {confirmAction} from '../../services/decision'
import { onMounted, ref } from 'vue';
import { useAdmin, query, date, statusLabel, taskKindLabel, type AdminTask, type Page } from '../../services/admin';
import AdminState from './AdminState.vue';
import AdminPager from './AdminPager.vue';
import CopywritingDetail from './CopywritingDetail.vue'
import CreationDetail from './CreationDetail.vue'
const creationDetail=ref<InstanceType<typeof CreationDetail>>()
const diagnostics=ref<InstanceType<typeof CopywritingDetail>>()
const { loading, busy, error, message, read, load, action, mutate } = useAdmin(), items = ref<AdminTask[]>([]), status = ref(''), kind = ref(''), q = ref(''), offset = ref(0), nextOffset = ref<number | null>(null);
async function refresh(at = offset.value) { await load(async () => { const data = await read<Page<AdminTask>>('/admin/tasks' + query({ q: q.value.trim(), status: status.value, kind: kind.value, offset: at, limit: 20 })); items.value = data.items; nextOffset.value = data.nextOffset; offset.value = at; }); }
function canRetry(task: AdminTask) { return (task.source === 'media' || task.source === 'motion') && task.status === 'failed' || task.source === 'video' && task.status === 'queued'; }
async function retry(task: AdminTask) { if (!await confirmAction('恢复任务？','任务 '+task.id+' 将仅重新分发未提交视频，或重试失败的媒体处理；不会重新发起已提交的付费 AI 请求。','确认恢复'))
    return; await action(async () => { await mutate('/admin/tasks/' + encodeURIComponent(task.id) + '/retry', { kind: task.source, expectedUpdatedAt: task.updatedAt }, 'POST', true); await refresh(); }, '任务已提交安全恢复'); }
onMounted(() => refresh());
</script>
<template>
  <section class="data-page">
    <header class="data-heading">
      <div>
        <p class="eyebrow">
          TASK OPERATIONS
        </p>
        <h1>
          任务记录
        </h1>
        <p>
          查看任务状态、模型与错误码，不读取用户输入或私有作品。
        </p>
      </div>
    </header>
    <section class="glass-panel admin-section">
      <form class="admin-toolbar" @submit.prevent="refresh(0)">
        <label>
          任务 / 使用账号查询
          <input v-model="q" placeholder="UID / 账号邮箱 / 任务 ID / 用户 ID" maxlength="200">
        </label>
        <label>
          任务类别
          <select v-model="kind">
            <option value="">
              全部类别
            </option>
            <option value="note-images">图片生成</option>
            <option value="full-note">整篇生成</option>
            <option value="topics">热门标题</option>
            <option value="image">
              图片
            </option>
            <option value="text">
              文本
            </option>
            <option value="copywriting">
              文案
            </option>
            <option value="video">
              视频
            </option>
            <option value="media">
              媒体处理
            </option>
            <option value="motion">
              动态处理
            </option>
          </select>
        </label>
        <label>
          任务状态
          <select v-model="status">
            <option value="">
              全部状态
            </option>
            <option value="succeeded">
              成功
            </option>
            <option value="failed">
              失败
            </option>
            <option value="processing">
              处理中
            </option>
            <option value="queued">
              排队中
            </option>
            <option value="unknown_provider_state">
              状态未知
            </option>
          </select>
        </label>
        <button class="secondary-button" :disabled="loading||busy">
          查询任务
        </button>
      </form>
      <AdminState :loading="loading" :error="error" :message="message" :empty="!items.length" @retry="refresh()"/>
      <div v-if="items.length" class="admin-table-wrap">
        <table class="admin-table">
          <thead>
            <tr>
              <th>
                任务 / 使用账号
              </th>
              <th>
                类别 / 来源
              </th>
              <th>
                状态
              </th>
              <th>
                模型
              </th>
              <th>
                创建 / 完成
              </th>
              <th>
                错误码
              </th>
              <th>
                恢复
              </th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="task in items" :key="task.source+task.id">
              <td class="admin-code">
                {{task.id}}
                <small>
                  {{task.userEmail??task.userId}}
                </small>
              </td>
              <td>
                {{task.noteKind?{images:'图片生成','full-note':'整篇生成',topics:'热门标题'}[task.noteKind]:taskKindLabel[task.kind]??task.kind}}
                <small>
                  {{taskKindLabel[task.source]??task.source}}
                </small>
              </td>
              <td>
                <span class="admin-tag">
                  {{statusLabel[task.status]??task.status}}
                </span>
              </td>
              <td>
                {{task.modelId??'—'}}
              </td>
              <td>
                {{date(task.createdAt)}}
                <small>
                  {{date(task.completedAt)}}
                </small>
              </td>
              <td>
                {{task.errorCode??'—'}}
              </td>
              <td>
                <button v-if="task.noteKind" class="secondary-button" @click="creationDetail?.open(task.id)">任务详情</button>
                <button v-else-if="task.kind==='copywriting'&&task.source==='provider'" class="secondary-button" @click="diagnostics?.open(task.id)">任务详情</button>
                <button v-else-if="canRetry(task)"  class="secondary-button" :disabled="loading||busy" @click="retry(task)">
                  安全恢复
                </button>
                <span v-else class="admin-help">
                  —
                </span>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
      <CreationDetail ref="creationDetail"/>
      <CopywritingDetail ref="diagnostics"/>
      <AdminPager :offset="offset" :next-offset="nextOffset" :loading="loading||busy" @page="refresh"/>
    </section>
  </section>
</template>

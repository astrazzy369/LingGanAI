<script setup lang="ts">
import {providerLabel} from '../../../../shared/provider-display'
import {useAdminPanel} from '../../layouts/admin-menu'
const panel=useAdminPanel()
import { onMounted, ref } from 'vue';
import { useAdmin, query, date, type Page } from '../../services/admin';
import ModelDirectory from './ModelDirectory.vue'
import ModelLimits from './ModelLimits.vue'
import AdminState from './AdminState.vue';
import AdminPager from './AdminPager.vue';
interface Credential {
    id: string;
    userId: string;
    userEmail: string|null;
    provider: string;
    status: string;
    version: number;
    keyLast4: string | null;
    isDefault: boolean;
    lastTestedAt: number | null;
    modelsUpdatedAt: number | null;
    errorCode: string | null;
    modelCount: number;
    availableModelCount: number;
}
interface CachedModel {
    modelId: string;
    cachedBindings: number;
    availableBindings: number;
    updatedAt: number | null;
    capabilities: Record<string, {
        verified: number;
        unsupported: number;
        unverified: number;
    }>;
}
const capabilityNames: Record<string, string> = { text: '文本', vision: '识图', image_generation: '生图', image_edit: '图片编辑', video: '视频' };
const { loading, error, read, load } = useAdmin(), items = ref<Credential[]>([]), q=ref(''), models = ref<CachedModel[]>([]), offset = ref(0), nextOffset = ref<number | null>(null);
async function refresh(at = offset.value) { await load(async () => { const data = await read<Page<Credential> & {
    models: CachedModel[];
}>('/admin/providers' + query({ q:q.value.trim(),offset: at, limit: 20 })); items.value = data.items; models.value = data.models; nextOffset.value = data.nextOffset; offset.value = at; }); }
onMounted(() => {if(panel.value.tab==='status')void refresh()});
</script>
<template>
  <section class="data-page">
    <header class="data-heading">
      <div>
        <p class="eyebrow">
          PROVIDER OPERATIONS
        </p>
        <h1>
          {{panel.label}}
        </h1>
        <p v-if="panel.tab==='status'">
          供应商凭据状态与模型缓存汇总，密钥仅显示尾号。
        </p>
      </div>
      <RouterLink class="secondary-button" to="/admin/provider-keys">
        供应商与模型绑定
      </RouterLink>
    </header>
    <ModelLimits v-if="panel.tab==='access'"/>
    <template v-else-if="panel.tab==='directory'">
     <RouterLink to="/admin/models?tab=access">管理各创作功能允许使用的模型 →</RouterLink>
     <ModelDirectory/>
    </template>
    <template v-else>
    <p class="admin-help">
      接口测试与能力验证使用当前管理员自己的 Key。其他用户的凭据仅提供脱敏状态，缓存可用性不等同于能力探测结果。
    </p>
    <section class="glass-panel admin-section">
      <form class="admin-toolbar" @submit.prevent="refresh(0)">
        <h2>
          凭据与缓存状态
        </h2>
        <label>保存账号<input v-model="q" maxlength="200" placeholder="账号邮箱 / 用户 ID / 凭据 ID"></label>
        <button class="secondary-button" :disabled="loading">
          查询凭据
        </button>
      </form>
      <AdminState :loading="loading" :error="error" :empty="!items.length" @retry="refresh()"/>
      <div v-if="items.length" class="admin-table-wrap">
        <table class="admin-table">
          <thead>
            <tr>
              <th>
                保存账号 / 凭据
              </th>
              <th>
                状态 / 版本
              </th>
              <th>
                Key 尾号
              </th>
              <th>
                模型缓存
              </th>
              <th>
                最近探测 / 缓存更新
              </th>
              <th>
                错误码
              </th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="row in items" :key="row.id">
              <td class="admin-code">
                {{row.userEmail??row.userId}}
                <small>
                  {{providerLabel(row.provider)}} · {{row.id}}
                </small>
              </td>
              <td>
                {{row.status}}
                <small>
                  v{{row.version}} · {{row.isDefault?'默认 Key':'附加 Key'}}
                </small>
              </td>
              <td>
                {{row.keyLast4?'•••• '+row.keyLast4:'—'}}
              </td>
              <td>
                {{row.availableModelCount}} 可用 / {{row.modelCount}} 缓存
              </td>
              <td>
                {{date(row.lastTestedAt)}}
                <small>
                  {{date(row.modelsUpdatedAt)}}
                </small>
              </td>
              <td>
                {{row.errorCode??'—'}}
              </td>
            </tr>
          </tbody>
        </table>
      </div>
      <AdminPager :offset="offset" :next-offset="nextOffset" :loading="loading" @page="refresh"/>
    </section>
    <section class="glass-panel admin-section">
      <h2>
        模型缓存汇总
      </h2>
      <div class="admin-table-wrap">
        <table v-if="models.length" class="admin-table">
          <thead>
            <tr>
              <th>
                模型 ID
              </th>
              <th>
                缓存绑定
              </th>
              <th>
                可用绑定
              </th>
              <th>
                能力探测汇总
              </th>
              <th>
                更新时间
              </th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="row in models" :key="row.modelId">
              <td>
                {{row.modelId}}
              </td>
              <td>
                {{row.cachedBindings}}
              </td>
              <td>
                {{row.availableBindings}}
              </td>
              <td>
                <small v-for="(counts,key) in row.capabilities" :key="key">
                  {{capabilityNames[key]??key}}：通过 {{counts.verified}} / 不支持 {{counts.unsupported}} / 待确认 {{counts.unverified}}
                </small>
              </td>
              <td>
                {{date(row.updatedAt)}}
              </td>
            </tr>
          </tbody>
        </table>
        <p v-else class="admin-empty">
          暂无模型缓存。
        </p>
      </div>
      <div class="admin-actions">
        <RouterLink class="secondary-button" to="/admin/prompts?tab=catalog">
          登记人工核实的候选模型
        </RouterLink>
      </div>
    </section>
    </template>
  </section>
</template>

<script setup lang="ts">
import {confirmAction} from '../../services/decision'
import { onMounted, onBeforeUnmount, ref } from 'vue';
import { useAdmin, date, query, type Page } from '../../services/admin';
import InviteRedemptions from './InviteRedemptions.vue';
import AdminState from './AdminState.vue';
import AdminPager from './AdminPager.vue';
interface Invite {
    id: string;
    code_last4: string;
    max_uses: number;
    used_count: number;
    expires_at: number;
    revoked_at: number | null;
}
const { loading, busy, error, message, read, load, action, mutate } = useAdmin();
const items = ref<Invite[]>([]), freshCode = ref('');
const maxUses=ref(1),duration=ref(7),unit=ref<'minutes'|'hours'|'days'|'deadline'>('days'),deadline=ref('')
const minutesPerUnit={minutes:1,hours:60,days:1440}
const expanded=ref('')
const timeZone=Intl.DateTimeFormat().resolvedOptions().timeZone
const offset = ref(0), nextOffset = ref<number | null>(null);
async function refresh(at = offset.value) {
    await load(async () => {
        const result = await read<Page<Invite>>('/admin/invites' + query({ offset: at, limit: 20 }));
        items.value = result.items;
        offset.value = at;
        nextOffset.value = result.nextOffset;
    });
}
async function create() {
    freshCode.value = '';
    await action(async () => {
        const result = await mutate<{ code: string }>('/admin/invites', {
            maxUses: maxUses.value,
            ...(unit.value==='deadline'?{expiresAt:new Date(deadline.value).getTime()}:{expiresInMinutes:duration.value*minutesPerUnit[unit.value]}),
        });
        freshCode.value = result.code;
        await refresh(0);
    }, '邀请码已生成，完整代码仅显示本次');
}
async function revoke(invite: Invite) {
    if (!await confirmAction('撤销邀请码？','尾号为 ' + invite.code_last4 + ' 的邀请码将失效，撤销后无法恢复。','确认撤销','danger')) return;
    await action(async () => {
        await mutate('/admin/invites/' + encodeURIComponent(invite.id) + '/revoke', {}, 'POST', true);
        await refresh();
    }, '邀请码已撤销');
}
onMounted(() => refresh());
onBeforeUnmount(() => { freshCode.value = ''; });
</script>
<template>
  <section class="data-page">
    <header class="data-heading">
      <div>
        <p class="eyebrow">
          INVITATIONS
        </p>
        <h1>
          邀请码
        </h1>
        <p>
          手动生成的邀请码最长 30 天有效，完整代码仅显示一次。请让成员从本机首页进入注册。
        </p>
      </div>
    </header>
    <section class="glass-panel admin-section">
      <form class="admin-toolbar" @submit.prevent="create">
        <label>
          可用次数
          <input v-model.number="maxUses" type="number" min="1" max="1000" required>
        </label>
        <label>
          有效期方式
          <select v-model="unit">
            <option value="minutes">分钟</option><option value="hours">小时</option><option value="days">天</option><option value="deadline">指定截止时间</option>
          </select>
        </label>
        <label v-if="unit==='deadline'">
          截止时间（{{timeZone}}）
          <input v-model="deadline" type="datetime-local" required>
        </label>
        <label v-else>
          有效时长（{{ {minutes:'分钟',hours:'小时',days:'天'}[unit] }}）
          <input v-model.number="duration" type="number" min="1" :max="43200/minutesPerUnit[unit]" step="1" required>
        </label>
        <button class="primary" :disabled="busy||loading">
          生成邀请码
        </button>
      </form>
      <label v-if="freshCode" class="admin-form">
        新邀请码
        <input class="invite-code" :value="freshCode" readonly aria-label="新邀请码" @focus="($event.target as HTMLInputElement).select()">
        <span class="admin-help">
          离开页面后不可再次查看，请妥善复制给受邀用户。
        </span>
      </label>
      <AdminState :loading="loading" :error="error" :message="message" :empty="!items.length" @retry="refresh()"/>
      <div v-if="items.length" class="admin-table-wrap">
        <table class="admin-table">
          <thead>
            <tr>
              <th>
                邀请码尾号
              </th>
              <th>
                使用次数 / 使用账号
              </th>
              <th>
                到期时间
              </th>
              <th>
                状态
              </th>
              <th>
                操作
              </th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="invite in items" :key="invite.id">
              <td>
                •••• {{invite.code_last4}}
              </td>
              <td>
                {{invite.used_count}} / {{invite.max_uses}}
                <button v-if="invite.used_count" type="button" class="secondary-button" :aria-expanded="expanded===invite.id" @click="expanded=expanded===invite.id?'':invite.id">{{expanded===invite.id?'收起明细':'查看使用账号'}}</button>
                <small v-else>尚未使用</small>
                <InviteRedemptions v-if="expanded===invite.id" :id="invite.id"/>
              </td>
              <td>
                {{date(invite.expires_at)}}
              </td>
              <td>
                {{invite.revoked_at?'已撤销':invite.expires_at<=Date.now()?'已过期':invite.used_count>=invite.max_uses?'已用尽':'有效'}}
              </td>
              <td>
                <button class="secondary-button admin-danger" :disabled="busy||loading||!!invite.revoked_at" @click="revoke(invite)">
                  撤销
                </button>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
      <AdminPager :offset="offset" :next-offset="nextOffset" :loading="loading||busy" @page="refresh"/>
    </section>
  </section>
</template>

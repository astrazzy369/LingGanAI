<script setup lang="ts">
import {useRoute} from 'vue-router'
import {confirmAction} from '../../services/decision'
import { onMounted, ref, watchEffect } from 'vue';
import { useAdmin, query, date, statusLabel, type AdminUser, type Page } from '../../services/admin';
import AccountPermissions from './AccountPermissions.vue'
import AdminState from './AdminState.vue';
import AdminPager from './AdminPager.vue';
const { loading, busy, error, message, read, load, action, mutate } = useAdmin(), items = ref<AdminUser[]>([]), q = ref(String(useRoute().query.uid??'')), status = ref(''), offset = ref(0), nextOffset = ref<number | null>(null);
async function refresh(at = offset.value) { await load(async () => { const data = await read<Page<AdminUser>>('/admin/users' + query({ q: q.value.trim(), status: status.value, offset: at, limit: 20 })); items.value = data.items; nextOffset.value = data.nextOffset; offset.value = at; }); }
async function update(user: AdminUser, operation: 'disable' | 'enable' | 'revoke-sessions' | 'unlock-login') { const label = { 'unlock-login':'清除连续密码错误并解除密码限制', disable: '禁用账号并撤销其全部会话', enable: '恢复账号登录权限', 'revoke-sessions': '撤销全部会话' }[operation]; if (!await confirmAction(label+'？','操作账号为 '+user.email+'。',operation==='unlock-login'?'解除限制':operation==='enable'?'恢复登录':operation==='disable'?'禁用账号':'撤销会话',operation==='enable'?'normal':'danger'))
    return; await action(async () => { await mutate('/admin/users/' + encodeURIComponent(user.id) + '/' + operation, { expectedVersion: user.authVersion }, 'POST', true); await refresh(); }, '用户操作已完成并记录审计'); }
const selected=ref<AdminUser>()
const now=ref(Date.now())
// Refresh at the next entitlement change without polling the server.
watchEffect(cleanup=>{
  const users=selected.value?[...items.value,selected.value]:items.value
  const times=users.flatMap(u=>[u.cardPremiumUntil,u.membershipExpiresAt])
  const next=Math.min(...times.filter((v):v is number=>v!=null && v>now.value))
  if(!Number.isFinite(next))return
  const timer=setTimeout(()=>now.value=Date.now(),Math.min(2147483647,Math.max(0,next-Date.now())))
  cleanup(()=>clearTimeout(timer))
})
onMounted(() => refresh());
</script>
<template>
  <section class="data-page">
    <AccountPermissions v-if="selected" :user="selected" :now="now" @close="selected=undefined" @saved="refresh()"/>
    <header class="data-heading">
      <div>
        <p class="eyebrow">
          PEOPLE & ACCESS
        </p>
        <h1>
          用户管理
        </h1>
        <p>管理本机账号、访问权限和设备会话。</p>
      </div>
    </header>
    <section class="glass-panel admin-section">
      <form class="admin-toolbar" @submit.prevent="refresh(0)">
        <label>
          搜索账号
          <input v-model="q" maxlength="200" placeholder="UID / 邮箱 / 昵称 / 用户 ID">
        </label>
        <label>
          账号状态
          <select v-model="status">
            <option value="">
              全部状态
            </option>
            <option value="active">
              正常
            </option>
            <option value="disabled">
              已禁用
            </option>
            <option value="locked">
              已锁定
            </option>
          </select>
        </label>
        <button class="secondary-button" :disabled="loading||busy">
          查询用户
        </button>
      </form>
      <AdminState :loading="loading" :error="error" :message="message" :empty="!items.length" @retry="refresh()"/>
      <div v-if="items.length" class="admin-table-wrap">
        <table class="admin-table">
          <thead>
            <tr>
              <th>
                用户
              </th>
              <th>
                角色 / 状态
              </th>
              <th>
                注册时间
              </th>
              <th>
                最后登录
              </th>
              <th>
                有效会话
              </th>
              <th>
                操作
              </th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="user in items" :key="user.id">
              <td>
                {{user.email}}
                <div><small class="admin-code">UID {{user.uid||user.id}}</small></div>
              </td>
              <td>
                {{user.role==='admin'?'管理员':user.templateMaintainer?'标题维护员':'用户'}}
                <div><small>{{user.mfaEnabled?'2FA 已开启':'2FA 未绑定'}}</small></div>
                <button v-if="user.role==='user'" class="secondary-button" :disabled="loading||busy" @click="selected=user">权限设置{{user.blockedModules?.length?' · 限制 '+user.blockedModules.length+' 项':''}}</button>
                <small>
                  {{statusLabel[user.status]??user.status}} · v{{user.authVersion}}
                </small>
              </td>
              <td>
                {{date(user.createdAt)}}
              </td>
              <td>
                {{date(user.lastLoginAt)}}
              </td>
              <td>
                {{user.sessionCount}}
              </td>
              <td>
                <button class="secondary-button" :class="{'admin-danger':user.status==='active'}" :disabled="busy||loading||user.role==='admin'" @click="update(user,user.status!=='active'?'enable':'disable')">
                  {{user.status!=='active'?'解冻':'冻结'}}
                </button>
                <div v-if="user.passwordErrors && user.unlockAt">密码错误 {{user.passwordErrors}} / 10 · {{user.passwordErrors>=10?'解锁':'清零'}} {{date(user.unlockAt)}}
                  <button class="secondary-button" :disabled="busy||loading" @click="update(user,'unlock-login')">解除密码限制</button>
                </div>
                <button class="secondary-button" :disabled="busy||loading||user.role==='admin'" @click="update(user,'revoke-sessions')">
                  撤销会话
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
<style scoped>
.admin-table button.wallet-button{display:flex;align-items:center;gap:6px;margin:9px 0 0;padding:7px 13px;border-radius:8px;border:1px solid transparent;background:var(--lg-accent-fill);color:white;font-weight:700;font-size:13px;white-space:nowrap;cursor:pointer}
.wallet-button:hover{filter:brightness(1.1)}
</style>

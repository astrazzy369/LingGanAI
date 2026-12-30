<script setup lang="ts">
import { onUnmounted, watch } from 'vue'
import {useAuthStore} from './stores/auth'
import {cancelDecision} from './services/decision'
import {useRoute} from 'vue-router'
const route=useRoute()
const auth=useAuthStore()
watch([()=>auth.identityEpoch,()=>auth.privacyBlocked,()=>route.fullPath],cancelDecision,{flush:'sync'})
onUnmounted(cancelDecision)
import IconDefinitions from './components/IconDefinitions.vue'
import { useInterfaceStore } from './stores/interface'
const ui = useInterfaceStore()
const reloadPage = () => {
  if (ui.failedRoute) window.location.assign(ui.failedRoute)
  else window.location.reload()
}
let timer: ReturnType<typeof setTimeout> | undefined
watch(() => ui.notice, message => {
  clearTimeout(timer)
  if (message) timer = setTimeout(() => { ui.notice = '' }, 4000)
})
onUnmounted(() => clearTimeout(timer))
</script>

<template>
  <IconDefinitions />
  <div v-if="ui.navigating" class="route-progress" role="status" aria-label="正在打开页面" />
  <section v-if="auth.privacyBlocked" class="route-error glass-panel"><h1>账户身份已变更</h1><p>正在清空当前页面并重新确认身份…</p></section>
  <section v-else-if="ui.routeError" class="route-error glass-panel" role="alert">
    <h1>页面暂时未能加载</h1><p>请检查网络后重新打开页面。</p><button class="primary" @click="reloadPage">刷新重试</button>
  </section>
  <RouterView v-else />
  <div v-if="ui.notice" class="notice-toast" role="status">{{ ui.notice }}</div>
</template>

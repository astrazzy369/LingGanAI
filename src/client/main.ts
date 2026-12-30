import {enablePwa} from './pwa/client'
import {measureNavigation} from './services/route-performance'
import './modules/xhs-selection/styles.css'
import {installIdentitySync} from './services/identity-channel'
import {installNavigationTracking} from './services/navigation-attempts'
import { createApp } from 'vue'
import { createPinia } from 'pinia'
import App from './App.vue'
import { createStudioRouter } from './router'
import { useInterfaceStore } from './stores/interface'
import { useAuthStore } from './stores/auth'
import { installAuthGuards } from './router/guards'
import './styles/prototype-home.css'
import './styles/shared-shell.css'
import './styles/app.css'
import './styles/creation-studio.css'
import './styles/palette.css'
import './styles/studio-dark.css'
import './styles/home.css'
import './styles/studio-scroll.css'

const app = createApp(App)
const pinia = createPinia()
const router = createStudioRouter()
installNavigationTracking(router)
const ui = useInterfaceStore(pinia)
measureNavigation(router)
enablePwa(router)
installIdentitySync(useAuthStore(pinia))
router.beforeEach(() => { ui.navigating = true })
installAuthGuards(router,useAuthStore(pinia))
router.afterEach((to, _from, failure) => {
  ui.navigating = false
  if (failure) return
  ui.routeError = false
  ui.failedRoute = ''
  document.title = `${String(to.meta.title || '页面未找到')} · 灵感AI 社区版`
})
router.onError((_error, to) => {
  ui.navigating = false
  ui.failedRoute = to.fullPath
  ui.routeError = true
})
app.use(pinia).use(router).mount('#app')

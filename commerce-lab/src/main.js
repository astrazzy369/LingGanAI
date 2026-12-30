import '../../src/client/styles/studio-scroll.css'
import {createApp} from 'vue'
import './style.css'
import '../../src/client/styles/palette.css'
import './workspace-dark.css'
const phone=location.pathname.startsWith('/d/commerce/')
const entry=phone?import('./Receive.vue'):import('./Workspace.vue')
const session=phone?true:import('./studio.js').then(mod=>mod.signIn())
Promise.all([entry,session]).then(([mod,allowed])=>{
 if(allowed)createApp(mod.default).mount('#app')
}).catch(()=>{
 const retry=document.createElement('button')
 retry.textContent='加载失败，点击重新连接'
 retry.onclick=()=>location.reload()
 document.getElementById('app')?.replaceChildren(retry)
})

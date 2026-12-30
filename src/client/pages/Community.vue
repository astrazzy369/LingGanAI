<script setup lang="ts">
import {onMounted,onBeforeUnmount,ref} from 'vue'
import {useRouter} from 'vue-router'
import {useAuthStore} from '../stores/auth'

import {readCommunityState,type InstanceState} from '../services/community'
const router=useRouter(),auth=useAuthStore()
const info=ref<InstanceState>(),busy=ref(false),error=ref('')
const email=ref(''),password=ref(''),token=ref('')
const controller=new AbortController()
const steps=[
 ['先离线看示例','用管理员邮箱登录，进入工作台首页。打开「探索画廊」，选一份模板试着搭画布。'],
 ['接入自己的模型','在「API 与模型」按需填写地址、密钥和模型名。文字、图片和视频可以分开配置。'],
 ['确认费用再联网','设好调用上限，保存草稿。切换到联网模式后再生成，模型服务商可能收费。'],
]
async function load(){
 busy.value=true
 error.value=''
 try{
  const state=await readCommunityState(controller.signal)
  info.value=state
  if(state.initialized)await auth.refresh().catch(()=>{})
 }catch{error.value='无法连接本机服务，请检查启动终端后重试。'}
 finally{busy.value=false}
}
async function setup(){
 if(busy.value||!info.value||info.value.initialized)return
 busy.value=true;error.value=''
 try{
  const response=await fetch('/api/community/setup',{
   method:'POST',signal:controller.signal,headers:{'Content-Type':'application/json'},
   body:JSON.stringify({email:email.value.trim(),password:password.value,token:token.value.trim()}),
  })
  const result=await response.json().catch(()=>null)
  if(response.status===409){await load();return}
  if(!response.ok||result?.ok===false){
   error.value=result?.error?.message||result?.message||'创建失败，请检查终端口令及账号信息。'
   return
  }
  password.value='';token.value=''
  await router.replace({path:'/admin/login',query:{setup:'1'}})
 }catch{error.value='本机服务连接中断，请刷新页面查看初始化状态。'}
 finally{busy.value=false}
}
onMounted(load)
onBeforeUnmount(()=>{controller.abort();token.value='';password.value=''})
</script>
<template>
 <main class="welcome">
  <header><span class="brand-mark"/>灵感AI <small>社区版</small>
   <span v-if="info" class="mode">{{info.offline?'离线模式':'已允许外部调用'}}</span>
  </header>
  <div class="columns">
   <section class="guide">
    <h1>从一张参考图<br/>到一篇<span>完整笔记</span></h1>
    <ol>
     <li v-for="([title,body],i) in steps" :key="title"><b>0{{i+1}}</b><div><strong>{{title}}</strong><p>{{body}}</p></div></li>
    </ol>
   </section>
   <section class="setup" aria-labelledby="form-title">
    <template v-if="!info">
     <h2 id="form-title">{{busy?'正在连接本机服务…':'本机服务暂不可用'}}</h2>
     <button v-if="!busy" @click="load">重新连接</button>
    </template>
    <template v-else-if="info.initialized">
     <h2 id="form-title">本机工作台</h2>
     <p>{{info.offline?'可以整理作品、编辑 Skill 和配置模型。离线模式不会发送外部生成请求。':'使用个人 API 密钥生成时，模型供应商可能收费。请先确认模型单价与调用上限。'}}</p>
     <div v-if="auth.user" class="actions">
      <RouterLink class="go" to="/app/home">继续创作 →</RouterLink>
      <RouterLink to="/app/settings/models">API 与模型</RouterLink>
      <RouterLink v-if="auth.user.role==='admin'" to="/admin/dashboard">本机管理</RouterLink>
     </div>
     <div v-else class="actions">
      <RouterLink class="go" to="/admin/login">管理员登录 →</RouterLink>
      <RouterLink to="/login">本机用户登录</RouterLink>
      <RouterLink to="/register">使用邀请码注册</RouterLink>
     </div>
    </template>
    <template v-else>
     <h2 id="form-title">创建本机管理员</h2>
     <p>使用 Windows 安装包时，请回到「灵感 AI 社区版」控制台创建账号，无需复制口令。源码用户可从启动终端复制本次口令。</p>
     <form @submit.prevent="setup">
      <label>管理员邮箱<input v-model.trim="email" type="email" maxlength="254" autocomplete="username" placeholder="name@example.com" required/></label>
      <label>登录密码<input v-model="password" type="password" minlength="12" maxlength="20" autocomplete="new-password" placeholder="12–20 个字符" required/></label>
      <label>一次性初始化口令<input v-model.trim="token" type="password" autocomplete="off" spellcheck="false" placeholder="从启动窗口复制" required/></label>
      <button :disabled="busy||!token.trim()">{{busy?'正在创建…':'创建账号并前往登录 →'}}</button>
     </form>
    </template>
    <p v-if="error" role="alert">{{error}}</p>
   </section>
  </div>
  <footer><a href="/community-source.zip" download>下载本机版本源码 · AGPL-3.0-only</a></footer>
 </main>
</template>
<style scoped>
.welcome{min-height:100svh;overflow:auto;background:radial-gradient(ellipse at 75% 40%,#123543,transparent 48%),linear-gradient(145deg,#111b26,#0a0f17 65%);color:#eef8ff;padding:clamp(20px,5vh,64px) 6vw}
header,.columns{max-width:1160px;margin:auto;display:flex;align-items:center}
header{gap:10px;font-size:22px;font-weight:700}
small,.mode{border-radius:50px;background:#163947;color:#94edff;padding:5px 12px;font-size:13px}
.mode{margin-left:auto;font-weight:500}
.columns{justify-content:space-between;gap:6vw;min-height:75vh;padding:56px 0}
.guide{flex:1}
h1{font-size:clamp(40px,5vw,78px);letter-spacing:-.04em;line-height:1.2;margin:0 0 52px}
h1 span{color:#84e6f8}
ol{padding:0;display:grid;gap:24px}
li{display:flex;gap:18px}
li b{color:#7adefa;font-family:monospace;letter-spacing:.08em;font-size:16px;line-height:1.65}
strong{font-size:18px}
p{margin:6px 0 0;color:#b2c3d4;font-size:14px;line-height:1.75}
.setup{width:min(100%,440px);padding:clamp(24px,3vw,42px);border:1px solid #365062;border-radius:24px;background:#121e2be8;box-shadow:0 24px 90px #020c1970}
h2{font-size:26px;margin:0 0 12px}
form,.actions{display:grid;gap:18px;margin-top:32px}
label{display:grid;gap:8px;font-size:14px}
input,button,a{display:block;width:100%;min-height:46px;border-radius:10px;color:inherit;background:#0b1620;border:1px solid #385161;padding:12px 16px;font:inherit}
input:focus{outline:2px solid #8ceefa}
button,a{text-align:center;text-decoration:none;font-weight:600;cursor:pointer}
button,.go{color:#0a2230;background:#8ceefa;border:0}
button:disabled{opacity:.55;cursor:default}
a:hover,button:enabled:hover{filter:brightness(1.15)}
[role=alert]{color:#ffada7;margin-top:14px}
@media(max-width:820px){.columns{flex-direction:column-reverse;gap:56px;padding:40px 0}.guide{max-width:440px}h1{font-size:36px;margin-bottom:24px}header{font-size:18px;gap:6px}.mode,small{font-size:12px;padding:4px 8px}}
.welcome>footer{max-width:1160px;margin:0 auto}.welcome>footer a{display:inline-block;width:auto;min-height:0;background:transparent;border:none;padding:8px 0;color:#8ceefa;font-size:14px}
</style>

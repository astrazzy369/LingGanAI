<script setup lang="ts">
import {ref,watch,onBeforeUnmount} from 'vue'
import {moduleLabels} from '../../../../shared/module-access'
import {useRouter} from 'vue-router'
import {useAuthStore} from '../../stores/auth'
import {api} from '../../services/auth'
import DeviceManager from '../../components/DeviceManager.vue'

const auth=useAuthStore(),router=useRouter()
const days=ref(30),mail=ref<boolean>(),error=ref(''),busy=ref(false)
const panel=ref<'password'|'mfa'|''>('')
const current=ref(''),password=ref(''),confirmation=ref(''),totp=ref(''),qr=ref('')
let timer:ReturnType<typeof setTimeout>|undefined
function reset(){
 clearTimeout(timer)
 panel.value=''
 current.value=password.value=confirmation.value=totp.value=qr.value=error.value=''
}
onBeforeUnmount(reset)
watch(()=>auth.identityEpoch,async(_,__,cleanup)=>{
 reset()
 mail.value=undefined
 const controller=new AbortController()
 cleanup(()=>controller.abort())
 const signal=controller.signal
 if(!auth.user)return
 await Promise.all([
  api<{deviceEmail:boolean;deviceMemoryDays:number}>('/auth/config',{signal}).then(data=>{if(!signal.aborted){mail.value=data.deviceEmail;days.value=data.deviceMemoryDays??30}}).catch(()=>{})
 ])
},{immediate:true})
function open(section:'password'|'mfa'){
 const close=panel.value===section
 reset()
 if(!close)panel.value=section
}
async function submit(){
 if(busy.value)return
 const owner=auth.identityEpoch,csrf=auth.csrfToken
 busy.value=true;error.value=''
 try{
  if(panel.value==='password'){
   if(Array.from(password.value).length<8||Array.from(password.value).length>20)throw Error('新密码应为 8–20 个字符')
   if(password.value!==confirmation.value)throw Error('两次输入的密码不一致')
   if(password.value===current.value)throw Error('新密码需要与当前密码不同')
   await api('/auth/password/change',{method:'POST',body:{currentPassword:current.value,password:password.value},csrf})
  }else if(panel.value==='mfa'){
   const action=auth.user?.mfaEnabled?'disable':qr.value?'confirm':'start'
   const result=await api<{uri:string}>('/auth/mfa/'+action,{method:'POST',body:{currentPassword:current.value,totp:totp.value},csrf})
   if(action==='start'){
    const {default:QRCode}=await import('qrcode')
    const url=await QRCode.toDataURL(result.uri,{width:200,margin:3})
    if(owner!==auth.identityEpoch)return
    current.value='';qr.value=url
    timer=setTimeout(()=>{reset();error.value='二维码已过期，请重新绑定'},300000)
    return
   }
  }else return
  if(owner!==auth.identityEpoch)return
  const redirect=panel.value==='password'?'/login?passwordChanged=1':'/login?securityChanged=1'
  auth.clear(true)
  await router.replace(redirect)
 }catch(e){if(owner===auth.identityEpoch)error.value=e instanceof Error?e.message:'修改未完成'}
 finally{busy.value=false}
}
async function logout(){
 busy.value=true
 try{await auth.logout();window.location.replace('/')}catch{error.value='退出未完成，请重试'}finally{busy.value=false}
}
</script>
<template>
 <main v-if="auth.user" class="prefs">
  <header><h1>设置</h1><button :disabled="busy" @click="logout">退出登录</button></header>
  <section class="overview">
   <div class="identity"><strong class="avatar">{{auth.user.email[0]?.toUpperCase()}}</strong><div><h2>{{auth.user.email}}</h2><p>{{auth.user.role==='admin'?'本机管理员':'本机用户'}}</p></div></div>
  </section>
  <div class="columns">
   <section class="block">
    <h2>账号安全</h2>
    <div class="row"><div><strong>身份验证器 · 2FA</strong><p>{{auth.user.role==='admin'?'管理员使用本机登录方式':auth.user.mfaEnabled?'登录时需输入验证器动态码':'自愿开启，为密码增加一层验证'}}</p></div>
     <span v-if="auth.user.role==='admin'" class="chip">{{auth.user.mfaEnabled?'已绑定':'未绑定'}}</span>
     <button v-else :disabled="busy" @click="open('mfa')">{{panel==='mfa'?'取消':auth.user.mfaEnabled?'解除绑定':'绑定验证器'}}</button></div>
    <form v-if="panel==='mfa'" @submit.prevent="submit">
     <label v-if="!qr">当前密码<input v-model="current" type="password" required autocomplete="current-password"></label>
     <template v-if="qr"><p>用身份验证器扫描下方二维码，再输入动态码确认。二维码 5 分钟内有效，请勿分享。</p><img :src="qr" alt="身份验证器绑定二维码"></template>
     <label v-if="qr||auth.user.mfaEnabled">动态验证码<input v-model="totp" inputmode="numeric" autocomplete="one-time-code" pattern="[0-9]{6}" maxlength="6" required></label>
     <p>绑定或解除后所有设备都需重新登录。绑定后请使用下一组动态码。</p>
     <button class="accent" :disabled="busy">{{busy?'处理中…':auth.user.mfaEnabled?'确认解除绑定':qr?'确认绑定':'生成绑定二维码'}}</button>
    </form>
    <div class="row"><div><strong>新设备邮箱验证</strong><p>{{mail===true?'首次在新浏览器登录时自动发送验证码，已验证浏览器记住 '+days+' 天':mail===false?'当前未启用新设备邮箱验证':'正在检查邮件服务'}}</p></div><span class="chip">{{mail==null?'—':mail?'已启用':'未启用'}}</span></div>
    <div class="row"><div><strong>登录密码</strong><p>修改后所有设备需重新登录</p></div><button :disabled="busy" @click="open('password')">{{panel==='password'?'取消':'修改密码'}}</button></div>
    <form v-if="panel==='password'" @submit.prevent="submit">
     <label>当前密码<input id="current-password" v-model="current" type="password" autocomplete="current-password" required maxlength="256"></label>
     <label>新密码<input id="new-password" v-model="password" type="password" placeholder="8–20 个字符" autocomplete="new-password" required maxlength="256"></label>
     <label>确认新密码<input id="confirm-password" v-model="confirmation" type="password" autocomplete="new-password" required maxlength="256"></label>
     <button class="accent" :disabled="busy">修改密码并重新登录</button>
    </form>
    <p v-if="error" role="alert">{{error}}</p>
   </section>
   <section class="block"><h2>本机服务</h2>
    <RouterLink class="row" to="/app/settings/models"><div><strong>API 与模型</strong><p>管理个人密钥、模型绑定和每日调用上限</p></div><span>→</span></RouterLink>
    <RouterLink v-if="auth.user.role==='admin'" class="row" to="/admin/dashboard"><strong>管理后台</strong><span>→</span></RouterLink>
    <div v-else class="modules"><small>已开放功能</small><div><span v-for="key in auth.user.modules" :key="key" class="chip">{{moduleLabels[key]}}</span><p v-if="!auth.user.modules?.length">暂无可用模块</p></div></div>
   </section>
  </div>
  <DeviceManager :key="auth.identityEpoch"/>
 </main>
</template>
<style scoped>
.prefs{width:min(1100px,100%);margin:auto;padding:20px 0 48px;display:grid;gap:18px;color:var(--lg-text)}
.prefs>*{min-width:0}
header,.overview,.identity,.credits,.row{display:flex;align-items:center;justify-content:space-between;gap:14px}
h1,h2,p{margin:0}h1{font-size:25px}h2{font-size:18px;overflow-wrap:anywhere}p,small{color:var(--lg-muted);font-size:13px;line-height:1.6}p{margin-top:5px}
.overview,.block,.prefs :deep(.device-panel){padding:24px;border-radius:18px;background:var(--lg-surface);border:1px solid var(--lg-line)}
.overview{padding:26px 30px;background:linear-gradient(112deg,var(--lg-raised),var(--lg-surface) 65%,var(--lg-tint));flex-wrap:wrap}
.avatar{display:grid;place-items:center;width:52px;height:52px;flex:none;border-radius:16px;color:white;background:linear-gradient(130deg,var(--lg-accent-fill),var(--lg-accent-fill));font-size:22px}
.credits strong{font-size:30px}.credits span{color:var(--lg-accent);font-size:13px}
.columns{display:grid;grid-template-columns:1.25fr 1fr;gap:18px;align-items:start}
.block{min-width:0;padding-bottom:10px}.block h2{padding-bottom:15px}
.row,.modules{padding:16px 0;border-top:1px solid var(--lg-line);font-size:14px}
.row>span,.row>button{flex:none}
a{text-decoration:none;color:inherit}a:hover,.prefs button:hover{color:var(--lg-accent)}
button{border:1px solid var(--lg-line);background:var(--lg-field);border-radius:9px;padding:8px 14px;cursor:pointer;font-size:13px;color:var(--lg-text)}
button.accent,button.accent:hover{background:var(--lg-ice);color:var(--lg-inverse);border:none}
.chip{background:var(--lg-raised);color:var(--lg-accent);padding:5px 9px;border-radius:8px;font-size:12px}
.modules div{display:flex;flex-wrap:wrap;gap:6px;margin-top:8px}
form,label{display:grid;gap:8px}form{padding:16px;border-radius:12px;background:var(--lg-raised);font-size:13px}form img{justify-self:center;max-width:100%}
input{box-sizing:border-box;width:100%;min-width:0;padding:10px;border:1px solid var(--lg-line);border-radius:8px;background:var(--lg-field)}
p[role=alert]{color:var(--lg-accent);padding:10px}
@media(max-width:950px){.columns{grid-template-columns:1fr}.overview,.block{padding:17px}.identity{min-width:0}.prefs{padding-top:8px}}
</style>

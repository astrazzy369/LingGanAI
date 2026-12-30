<script setup lang="ts">
import { computed,watch,onMounted,onUnmounted,ref } from 'vue'
import { useRoute,useRouter } from 'vue-router'
import AuthShell from './AuthShell.vue'
import { useAuthStore } from '../stores/auth'
import { api,ApiError,safeReturnPath } from '../services/auth'
const props=defineProps<{mode:'login'|'register'|'reset'|'admin'}>()
const auth=useAuthStore(),route=useRoute(),router=useRouter()
const email=ref(''),password=ref(''),confirmation=ref(''),code=ref(''),inviteCode=ref(''),totp=ref('')
const busy=ref(false),error=ref(''),status=ref(''),cooldown=ref(0),completed=ref(false)
const config=ref({localAdminPasswordOnly:false,registrationMode:'invite_only',emailAvailable:false,localEmail:false}),configReady=ref(false)
const title=computed(()=>({login:'登录',register:'注册',reset:'找回密码',admin:'管理员登录'}[props.mode]))
const action=computed(()=>({login:'登录',register:'创建账户',reset:'重置密码',admin:'管理员登录'}[props.mode]))
const mailStep=ref(false),totpStep=ref(false)
watch([email,password],()=>{mailStep.value=false;totpStep.value=false;totp.value='';if(!needsCode.value)code.value=''})
const needsCode=computed(()=>props.mode==='register'||props.mode==='reset')
const deadline=ref(0),remaining=ref(0),limitText=ref('')
watch(email,()=>{if(limitText.value.includes('密码'))deadline.value=remaining.value=0})
const timer=setInterval(()=>{remaining.value=Math.max(0,Math.ceil((deadline.value-Date.now())/1000));if(cooldown.value>0)cooldown.value--},1000)
const controller=new AbortController()
onUnmounted(()=>{clearInterval(timer);controller.abort();password.value='';confirmation.value='';totp.value=''})
onMounted(async()=>{
 if(props.mode==='admin'&&route.query.setup==='1')status.value='本机管理员已创建，请使用刚才的邮箱和密码登录。'
 if(route.query.securityChanged==='1')status.value='安全设置已更新，请重新登录。如已绑定验证器，请使用下一组动态码。'
 if(route.query.passwordChanged==='1')status.value='密码已修改，请用新密码重新登录。'
 try{config.value=await api('/auth/config',{signal:controller.signal});configReady.value=true}catch(e){error.value=e instanceof Error?e.message:'账户服务暂时不可用'}})
async function sendCode(){
 error.value='';status.value='';busy.value=true
 try{
  const result=await api<{accepted:boolean;retryAfter:number}>(props.mode==='register'?'/auth/register/request-code':'/auth/password/forgot/request-code',{method:'POST',body:{email:email.value,inviteCode:inviteCode.value}})
  cooldown.value=result.retryAfter;status.value=config.value.localEmail?'请向本机管理员获取验证码。后台运行时请在「5.检查运行环境」中输入 C。':'如果符合条件，验证码将发送至该邮箱，请检查收件箱。'
 }catch(e){error.value=e instanceof Error?e.message:'发送未完成';if(e instanceof ApiError&&e.retryAfter)cooldown.value=e.retryAfter}finally{busy.value=false}
}
async function submit(resend=false){
 if(remaining.value||busy.value)return
 error.value='';status.value=''
 if(needsCode.value&&password.value!==confirmation.value){error.value='两次输入的密码不一致';return}
 const length=Array.from(password.value).length
 if(length<8||length>(props.mode==='login'||props.mode==='admin'?128:20)){error.value='密码长度应为 8–20 个字符';return}
 busy.value=true
 try{
  if(props.mode==='reset'){
   await api('/auth/password/forgot/reset',{method:'POST',body:{email:email.value,code:code.value,password:password.value}})
   auth.clear();completed.value=true;password.value='';confirmation.value='';status.value='密码已重置，所有原有会话已失效，请重新登录。'
  }else{
   // Updating the session unmounts the guest dialog before this await resumes.
   // Honor only the original destination while its route and account still match.
   const origin=router.currentRoute.value,owner=email.value.trim().toLowerCase()
   const next=safeReturnPath(route.query.redirect,props.mode==='admin')
   if(props.mode==='register')await auth.register({email:email.value,password:password.value,code:code.value,inviteCode:inviteCode.value},controller.signal)
   else await auth.login({email:email.value,password:password.value,admin:props.mode==='admin',totp:resend?'':totp.value,emailCode:resend?'':code.value},controller.signal)
   if(router.currentRoute.value!==origin||controller.signal.aborted&&(origin.path!=='/app/home'||auth.user?.email?.toLowerCase()!==owner))return
   password.value='';confirmation.value='';totp.value=''
   await router.replace(next)
  }
 }catch(e){
  if(e instanceof ApiError&&e.status===429&&e.retryAfter&&!needsCode.value){
   limitText.value=e.message;remaining.value=e.retryAfter;deadline.value=Date.now()+1000*e.retryAfter
  }else if(e instanceof ApiError&&['LOGIN_TOTP','LOGIN_EMAIL','LOGIN_BOTH'].includes(e.code)){
   mailStep.value=e.code!=='LOGIN_TOTP'||mailStep.value
   totpStep.value=e.code!=='LOGIN_EMAIL'
   if(mailStep.value){code.value='';if(e.retryAfter)cooldown.value=e.retryAfter}
   totp.value=''
   if(e.message.includes('错误'))error.value=e.message
   else status.value=e.message
  }else{error.value=e instanceof Error?e.message:'操作未完成';totp.value=''}
 }finally{busy.value=false}
}
</script>
<template><AuthShell :title="title" :description="mode==='admin'?'使用本机管理员账号进入管理中心。':'回到自己的灵感空间，继续每一次创作。'">
 <form v-if="!completed" class="auth-form" @submit.prevent="submit()">
  <label for="auth-email">邮箱</label><input id="auth-email" v-model="email" type="email" autocomplete="username" maxlength="254" required>
  <template v-if="mode==='register'&&config.registrationMode!=='open'"><label for="auth-invite">邀请码</label><input id="auth-invite" v-model="inviteCode" autocomplete="off" maxlength="128" required></template>
  <template v-if="needsCode"><label for="auth-code">邮箱验证码</label><div class="auth-code-row"><input id="auth-code" v-model="code" inputmode="numeric" autocomplete="one-time-code" pattern="[0-9]{6}" maxlength="6" required><button type="button" class="auth-code-button" :disabled="busy||cooldown>0||!email||!configReady||!config.emailAvailable||(mode==='register'&&config.registrationMode!=='open'&&!inviteCode)" @click="sendCode">{{cooldown>0?`${cooldown} 秒后重发`:'获取验证码'}}</button></div><p v-if="configReady&&!config.emailAvailable" class="auth-help">邮件服务尚未启用，请稍后再试。</p><p v-if="config.localEmail" class="auth-help">本机不发送邮件。管理员可用「5.检查运行环境」查看验证码，前台启动时请查看原终端。</p></template>
  <label for="auth-password">{{mode==='reset'?'新密码':'密码'}}</label><input id="auth-password" v-model="password" type="password" :autocomplete="mode==='login'||mode==='admin'?'current-password':'new-password'" maxlength="256" required>
  <template v-if="needsCode"><label for="auth-confirm">确认密码</label><input id="auth-confirm" v-model="confirmation" type="password" autocomplete="new-password" maxlength="256" required></template>
  <template v-if="mailStep"><label for="device-email">新设备邮箱验证码</label>
   <div class="auth-code-row"><input id="device-email" v-model="code" required pattern="[0-9]{6}" inputmode="numeric" autocomplete="one-time-code" maxlength="6"><button type="button" class="auth-code-button" :disabled="busy||cooldown>0" @click="code='';submit(true)">{{cooldown?cooldown+' 秒后重发':'重新发送'}}</button></div>
  </template>
  <template v-if="(mode==='admin'&&!config.localAdminPasswordOnly)||totpStep"><label for="auth-totp">{{mailStep?'身份验证器动态验证码':'动态验证码'}}</label><input id="auth-totp" v-model="totp" inputmode="numeric" autocomplete="one-time-code" pattern="[0-9]{6}" maxlength="6" required></template>
  <p v-if="remaining" class="auth-error">{{limitText}}，还需 {{Math.floor(remaining/60)}} 分 {{remaining%60}} 秒解锁</p><p v-if="error" class="auth-error" role="alert">{{error}}</p><p v-if="status" class="auth-status" role="status">{{status}}</p>
  <button class="primary" type="submit" :disabled="busy||remaining>0">{{busy?'正在处理…':mailStep||totpStep?'验证并登录':action}}</button>
 </form>
 <template v-else><p class="auth-status" role="status">{{status}}</p><RouterLink class="primary" to="/login">前往登录</RouterLink></template>
 <RouterLink v-if="mode==='login'" class="subtle-link admin-login-link" to="/admin/login">管理员入口</RouterLink>
</AuthShell></template>

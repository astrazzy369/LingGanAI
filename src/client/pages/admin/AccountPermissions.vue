<script setup lang="ts">
import {discardChanges,confirmAction} from '../../services/decision'
import {computed,onMounted,ref} from 'vue'
import {moduleLabels,modules,allowedModules,type MemberModule,defaultPolicy} from '../../../../shared/module-access'
import {useAdmin,type AdminUser} from '../../services/admin'
const {user,now}=defineProps<{user:AdminUser;now:number}>()
const emit=defineEmits<{close:[];saved:[]}>()
const {busy,error,message,loading,action,mutate}=useAdmin()
const dialog=ref<HTMLDialogElement>(),policy=ref(defaultPolicy)
const blocked=ref<MemberModule[]>([...user.blockedModules])
const current=computed(()=>user)
const permitted=computed(()=>policy.value?allowedModules(current.value,policy.value,now):[])
const changed=computed(()=>modules.some(m=>blocked.value.includes(m)!==user.blockedModules.includes(m)))
const active=ref(!!user.templateMaintainer),version=ref(user.templateVersion)
const path='/admin/users/'+encodeURIComponent(user.id)
onMounted(()=>{
 dialog.value?.showModal()
})
async function close(){
 if(!busy.value&&(!changed.value||await discardChanges('本次调整的模块权限还没有保存。')))emit('close')
}
async function maintenance(){
 const enabled=!active.value
 if(!await confirmAction(enabled?'开通标题维护权限？':'收回标题维护权限？',enabled?'允许 '+user.email+' 在前台添加热门标题？该权限不包含精选模板管理。':'收回 '+user.email+' 的标题维护权限？已发布内容仍然保留。',enabled?'确认开通':'确认收回',enabled?'normal':'danger'))return
 await action(async()=>{
  const result=await mutate<{enabled:boolean;version:number}>(path+'/template-maintenance',{enabled,expectedVersion:version.value},'POST',true)
  active.value=result.enabled
  version.value=result.version
  emit('saved')
 },'标题维护权限已更新')
}
async function save(){
 const disabled=blocked.value.map(key=>moduleLabels[key]).join('、')
 if(!await confirmAction('更新模块权限？',user.email+' · '+(disabled?'将停用 '+disabled:'所有模块将跟随本机设置。'),'更新权限'))return
 await action(async()=>{
  await mutate(path+'/permissions',{blockedModules:blocked.value,expectedVersion:user.permissionsVersion},'POST',true)
  emit('saved');emit('close')
 },'模块权限已更新')
}
</script>
<template>
 <dialog ref="dialog" aria-labelledby="permission-title" @cancel.prevent="close">
  <header><h2 id="permission-title">账号权限设置</h2><button aria-label="关闭权限设置" @click="close">×</button></header>
  <main>
   <section class="summary"><strong>{{user.email}}</strong></section>
   <div class="line"><div><b>身份验证器 · 2FA</b><p>用户可在前台设置中自行绑定或解除</p></div><em>{{user.mfaEnabled?'已绑定':'未绑定'}}</em></div>
   <div class="line"><div><b>热门标题添加权限</b><p>仅可在前台添加热门标题。精选模板仅管理员可新增、编辑或删除。</p></div>
    <button class="grant" :disabled="busy||(!active&&user.status!=='active')" @click="maintenance">{{active?'收回标题维护':'开通标题维护'}}</button>
   </div>
   <p v-if="active&&!blocked.includes('titles')&&permitted.includes('titles')" class="note">前台刷新后可见添加热门标题入口。</p>
   <p v-else-if="active&&policy" class="note">热门标题不可用期间，标题维护也暂停。</p>
   <div class="line"><div><b>前台模块权限</b><p>默认跟随本机设置。停用只影响此账号。</p></div><button :disabled="busy||!blocked.length" @click="blocked=[]">恢复跟随</button></div>
   <label v-for="key in modules" :key="key">
    <span>{{moduleLabels[key]}}<small>{{blocked.includes(key)?'本账号已停用':!policy?'读取中':permitted.includes(key)?'可用':'暂无权限'}}</small></span>
    <select :value="blocked.includes(key)?'off':'inherit'" :disabled="busy||loading" @change="($event.target as HTMLSelectElement).value==='off'?blocked.push(key):blocked=blocked.filter(m=>m!==key)">
     <option value="inherit">跟随本机设置</option><option value="off">单独停用</option>
    </select>
   </label>
   <p role="alert" v-if="error">{{error}}</p><p role="status" v-else-if="message">{{message}}</p>
  </main>
  <footer><button :disabled="busy" @click="close">关闭</button><button class="primary-action" :disabled="busy||!changed||!policy" @click="save">保存模块权限</button></footer>
 </dialog>
</template>
<style scoped>
dialog{width:min(530px,94vw);padding:0;border:0;border-radius:20px;box-shadow:0 25px 100px #28243d38;color:var(--lg-text);max-height:92dvh;font-size:14px}
dialog[open]{display:flex;flex-direction:column}
dialog::backdrop{background:#27233e61;backdrop-filter:blur(3px)}
header,footer,.line,label{display:flex;justify-content:space-between;align-items:center;gap:12px}
header,footer{padding:15px 22px;border-bottom:1px solid var(--lg-line)}
h2{margin:0;font-size:19px}header button{border:0;font-size:23px;padding:0 6px}
main{padding:15px 22px;overflow-y:auto}
.summary{padding:16px;border-radius:12px;background:linear-gradient(104deg,var(--lg-raised),var(--lg-tint));overflow-wrap:anywhere}
.line{margin-top:16px}.line+.line{border-top:1px solid var(--lg-line);padding-top:16px}
p,small{display:block;color:var(--lg-muted);font-size:12px;margin:5px 0 0}
p[role=alert]{color:var(--lg-accent)}.note,p[role=status]{color:var(--lg-accent)}
em{font-style:normal;background:var(--lg-raised);color:var(--lg-accent);padding:5px 9px;border-radius:8px;flex:none}
button,select{background:var(--lg-field);border:1px solid var(--lg-line);padding:8px 12px;border-radius:9px;font:inherit;cursor:pointer;flex:none}
.grant{color:var(--lg-accent);border-color:var(--lg-edge)}
button:disabled{opacity:.48;cursor:default}
label{padding:10px 0;border-bottom:1px solid var(--lg-line)}
footer{border-top:1px solid var(--lg-line);justify-content:flex-end}
.primary-action{color:white;background:var(--lg-accent-fill);border-color:transparent}
</style>

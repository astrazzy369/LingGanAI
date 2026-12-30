<script setup lang="ts">
import { computed, onUnmounted, ref, watch } from 'vue'
import { mailDefaults, vendorNames, type MailConfig, type MailStatus } from '../../../shared/mail-service'
import { date, useAdmin } from '../../services/admin'

const props = defineProps<{refresh:number}>()
const emit = defineEmits<{changed:[published:boolean]}>()
const { read, mutate } = useAdmin()
const path = '/admin/mail-service'
const modes:Record<string,string> = {...vendorNames,disabled:'未启用',console:'本地控制台'}
const state = ref<MailStatus>()
const draft = ref<MailConfig>({...mailDefaults})
const busy = ref(false), received = ref(false), error = ref(''), notice = ref('')
const now = ref(Date.now())
const timer = setInterval(()=>{now.value=Date.now()},1000)
onUnmounted(()=>clearInterval(timer))
const remaining = computed(()=>Math.max(0,Math.ceil(((state.value?.retryAt??0)-now.value)/1000)))
const dirty = computed(()=>JSON.stringify(draft.value)!==JSON.stringify(state.value?.draft))
const current = computed(()=>JSON.stringify(draft.value)===JSON.stringify(state.value?.active))
const problem = computed(()=>{
  const s=state.value, d=draft.value
  if(!s)return ''
  if(!d.from)return '请填写发件邮箱'
  if(!s.bindings[d.provider])return d.provider==='tencent'?'未绑定腾讯云 SES 发信凭据':d.provider==='cloudflare'?'尚未绑定 Cloudflare EMAIL 服务':'尚未配置服务端 RESEND_API_KEY'
  if(!s.verifiedDomain)return '服务端尚未配置已验证的发件域名'
  if(d.from.split('@')[1]?.toLowerCase()!==s.verifiedDomain)return '请使用 @'+s.verifiedDomain+' 的邮箱'
  if(!s.version||dirty.value)return '请先保存草稿'
  return ''
})
async function run(action:'load'|'save'|'test'|'publish'='load'){
  if(busy.value)return
  busy.value=true
  error.value=notice.value=''
  try{
    const version=state.value?.version
    const result=action==='load'?await read<MailStatus>(path):
      action==='save'?await mutate<MailStatus>(path,{version,draft:draft.value},'PUT'):
      await mutate<MailStatus>(path+'/'+action,action==='test'?{version}:{version,received:received.value})
    state.value=result
    draft.value={...result.draft}
    received.value=false
    now.value=Date.now()
    if(action==='save')notice.value='草稿已保存。当前发信和登录策略保持不变。'
    if(action==='publish')notice.value='已启用新配置。请核对下方安全与消费提醒的开关。'
    if(action==='test'||action==='publish')emit('changed',action==='publish')
  }catch(e){error.value=e instanceof Error?e.message:'操作失败，请重新读取配置'}
  finally{busy.value=false}
}
watch(()=>props.refresh,()=>{if(!state.value||!dirty.value)void run()},{immediate:true})
</script>
<template>
  <section class="glass-panel admin-section service">
    <div class="heading">
      <h2>发信服务与登录验证</h2>
      <span v-if="state" class="badge">{{dirty?'未保存':current?'已生效':state.version?'草稿已保存':'使用环境配置'}}</span>
    </div>
    <p role="alert" v-if="error">{{error}} <button class="secondary-button" :disabled="busy" @click="run()">重新读取</button></p>
    <template v-if="state">
      <div class="live">
        <strong>当前使用</strong>
        <span>{{modes[state.mode]??state.mode}} {{state.mode==='cloudflare'||state.mode==='resend'||state.mode==='tencent'?state.sender:''}}</span>
        <span v-if="state.active">验证码 {{state.active.codeMinutes}} 分钟 · {{state.active.deviceEmail?'记住设备 '+state.active.deviceMemoryDays+' 天':'新设备验证已关闭'}}</span>
      </div>
      <form @submit.prevent="run('save')">
        <fieldset :disabled="busy">
          <div class="columns">
            <div>
              <h3>发件设置</h3>
              <section v-if="state.sesBudget" class="ses-status" aria-label="邮件和证书监控">
                <h3>腾讯云 SES · 免费额度</h3>
                <p :class="{warn:!state.sesBudget.enabled||state.sesBudget.failed||state.sesBudget.safe<=90}" role="status">{{ !state.sesBudget.enabled?'暂停发送':state.sesBudget.failed?'对账异常':state.sesBudget.safe<=90?'余量偏低':'正常' }} · 当前可发 {{state.sesBudget.enabled?state.sesBudget.safe:0}} 封</p>
                <p>腾讯云记录 {{state.sesBudget.reported}} 封 · 估算剩余 {{state.sesBudget.remaining}} / 1,000 封</p>
                <p>本站占用 {{state.sesBudget.used}} 封（含未知） · 未匹配 {{state.sesBudget.outside}} 封</p>
                <small>按消息 ID 去重，非账单余额。预留 10 封，超过 1 小时未对账暂停发送。最近成功 {{state.sesBudget.ok?date(state.sesBudget.ok):'暂无'}}</small>
                <h3>源站证书与 DNS</h3>
                <p v-if="!state.sesBudget.cert?.valid||Date.now()-state.sesBudget.cert.at>10800000" class="warn">监控异常，请核对定时器和令牌。</p>
                <p v-for="c in state.sesBudget.cert?.items" :key="c.name" :class="{warn:c.expires-Date.now()<=2592000000}">{{c.name}} · {{date(c.expires)}} 到期</p>
              </section>
              <label>发信服务商
                <select v-model="draft.provider">
                  <option v-for="(name,key) in vendorNames" :key="key" :value="key">{{name}}</option>
                </select>
              </label>
              <label>发件邮箱
                <input v-model.trim="draft.from" placeholder="studio@example.com" maxlength="254" type="email" autocomplete="off">
              </label>
              <small>{{state.bindings[draft.provider]?'已配置通道':'通道未配置'}} · {{state.verifiedDomain?'发件域名 '+state.verifiedDomain:'未配置已验证域名'}}</small>
              <details><summary>如何配置发信服务</summary>
                <p v-if="draft.provider==='tencent'">请在本机服务端绑定已审核的发件地址和模板。额度用尽将暂停发送。</p><p v-else>请在服务端{{draft.provider==='cloudflare'?'绑定 Cloudflare EMAIL':'设置密钥 RESEND_API_KEY'}}。在所选平台完成域名验证后，设置 EMAIL_FROM 和 EMAIL_DOMAIN_VERIFIED=true。发件邮箱须与 EMAIL_FROM 同域。</p>
              </details>
            </div>
            <div>
              <h3>验证码策略</h3>
              <label>验证码有效期（分钟）
                <input v-model.number="draft.codeMinutes" required type="number" min="1" max="30" step="1">
              </label>
              <small>1–30 分钟，适用于注册、找回密码和新设备登录。</small>
              <label class="check"><input v-model="draft.deviceEmail" type="checkbox">新设备登录时发送邮箱验证码</label>
              <label v-if="draft.deviceEmail">记住已验证的浏览器（天）
                <input v-model.number="draft.deviceMemoryDays" required type="number" min="1" max="90" step="1">
              </label>
              <small>{{draft.deviceEmail?'可记住 1–90 天。':''}}管理员登录仍需身份验证器。</small>
            </div>
          </div>
          <div class="controls">
            <button type="submit" class="primary-button" :disabled="!!state.version&&!dirty">保存草稿</button>
            <button type="button" class="secondary-button" :disabled="!!problem||remaining>0" @click="run('test')">{{remaining?remaining+' 秒后可重发':'发送测试邮件'}}</button>
            <button type="button" class="secondary-button" :disabled="!!problem||current||!state.canPublish||!received||!state.test||now-state.test.at>=86400000" @click="run('publish')">启用已保存配置</button>
          </div>
          <small v-if="draft.provider!==state.mode">切换服务商后，安全与消费邮件提醒将关闭，请按需重新开启。</small>
          <small>保存草稿不会发信。测试仅发送至当前管理员邮箱，确认收到后方可启用。</small>
          <p v-if="problem" class="hint">{{problem}}，暂时无法测试或启用。</p>
          <template v-else-if="state.test">
            <p>{{date(state.test.at)}} · {{state.test.status==='accepted'?'服务商已接受，请核对收件箱和垃圾邮件':state.test.status==='pending'?'等待投递结果，请稍后刷新':'未确认投递，请核对服务商记录。系统不会自动重发。'}}</p>
            <label class="check" v-if="state.canPublish&&!current&&now-state.test.at<86400000"><input v-model="received" type="checkbox">我已在邮箱收到这封测试邮件</label>
            <small v-else-if="!current&&state.test.status==='accepted'">请由当前管理员在 24 小时内重新测试后启用。</small>
          </template>
          <p role="status" v-if="notice">{{notice}}</p>
        </fieldset>
      </form>
    </template>
    <p v-else-if="busy">正在读取发信配置…</p>
  </section>
</template>
<style scoped>
.ses-status{padding:14px;border:1px solid #3a5057;background:#101c22;color:#c3dadd;border-radius:12px;line-height:1.6}
.ses-status h3{color:#7be1ef;margin:10px 0}
.ses-status .warn{color:#ffbf70;font-weight:700}
.service{font-size:14px;color:var(--lg-text);min-width:0;overflow-wrap:anywhere}
.heading,.live,.controls,.check{display:flex;align-items:center;flex-wrap:wrap;gap:10px}
.heading{justify-content:space-between}
.heading h2,fieldset,h3{margin:0;padding:0;border:0;min-width:0}
.live{margin:16px 0 20px;padding:12px 16px;background:var(--lg-raised);border-radius:12px;gap:8px 20px}
.badge{background:var(--lg-tint);border-radius:20px;color:var(--lg-accent);padding:5px 12px;font-size:13px}
.columns{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(290px,100%),1fr));gap:22px 36px}
.columns>div{min-width:0}
label{display:grid;gap:7px;margin-top:14px;font-weight:500}
input:not([type=checkbox]),select{box-sizing:border-box;width:100%;height:40px;background:var(--lg-field);border:1px solid var(--lg-line);border-radius:9px;padding:0 12px;font:inherit;color:inherit;min-width:0}
input[type=checkbox]{width:17px;height:17px;accent-color:var(--lg-accent);margin:0}
small,p,details{display:block;line-height:1.6;color:var(--lg-secondary);margin:8px 0 0}
summary,.check{cursor:pointer}
summary,[role=status]{color:var(--lg-accent)}
.controls{padding-top:17px;margin-top:20px;border-top:1px solid var(--lg-line)}
.controls button{width:auto;min-height:40px;padding:0 18px;font-size:14px}
.controls button:disabled{opacity:.52;cursor:not-allowed}
.hint{color:var(--lg-warn)}
[role=alert]{color:var(--lg-accent)}
</style>

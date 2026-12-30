<script setup lang="ts">
import {ref,watch,computed} from 'vue'
import {useAdmin,date} from '../../services/admin'
type Topic='login'|'usage'|'cost'
type Channel='cloudflare'|'resend'|'tencent'|'simulation'|'off'
type MailState=Record<Topic,boolean>&{
 version:number;channel:Channel;savedChannel:Channel;examples:Record<Topic,string>
 events:{topic:Topic;status:string;at:number}[]
}
const props=defineProps<{refresh:number}>()
const types:{key:Topic;label:string;detail:string}[]=[
 {key:'login',label:'异常登录',detail:'新设备、登录地区变化 · 仅本人'},
 {key:'usage',label:'模型用量',detail:'达到预警比例或触顶 · 本人及管理员'},
 {key:'cost',label:'模型费用',detail:'达到预估金额或计价不完整 · 按范围通知'},
]
const channels={cloudflare:'Cloudflare 正式邮件',tencent:'腾讯云 SES',resend:'Resend 正式邮件',simulation:'本地演练',off:'通道未就绪'}
const states:Record<string,string>={accepted:'供应商已接受',simulated:'已模拟',unknown:'待核对',sending:'提交中',skipped:'已跳过'}
const {read,mutate}=useAdmin()
const state=ref<MailState>(),busy=ref(false),error=ref(''),notice=ref(''),sample=ref<Topic>('login')
const path='/admin/alert-mail'
const switched=computed(()=>state.value&&state.value.savedChannel!==state.value.channel&&state.value.savedChannel!=='off')
async function update(save=false){
 if(busy.value)return
 busy.value=true;error.value='';notice.value=''
 try{
  const settings=state.value
  if(save&&settings){
   const {login,usage,cost,version,channel}=settings
   state.value=await mutate<MailState>(path,{login,usage,cost,version,channel},'PUT')
   notice.value=channel==='simulation'?'演练设置已保存，不会发送真实邮件。':'邮件设置已保存。'
  }else state.value=await read<MailState>(path)
 }catch(e){error.value=e instanceof Error?e.message:'设置读取失败'}
 finally{busy.value=false}
}
watch(()=>props.refresh,()=>update(),{immediate:true})
</script>
<template>
 <section class="glass-panel admin-section mail-policy">
  <div class="bar"><h2>安全与消费邮件提醒</h2><span v-if="state" :class="{live:state.channel==='cloudflare'||state.channel==='resend'||state.channel==='tencent'}">{{channels[state.channel]}}</span></div>
  <p v-if="error" role="alert">{{error}} <button class="secondary-button" @click="update()">重新读取</button></p>
  <template v-if="state">
   <p v-if="switched" class="hint">投递通道已变化，通知已暂停。请核对下方开关并重新保存。</p>
   <p v-if="state.channel==='simulation'">本地仅模拟投递，结果可在下方查看。接通正式邮件后需重新确认设置。</p>
   <p v-else-if="state.channel==='off'">发信服务尚未就绪。请核对发信服务、发件地址和已验证域名。站内提醒正常运行。</p>
   <p v-else>仅发送给已验证的有效账号邮箱。全站和计价不完整提醒仅管理员接收。启用后不会补发历史提醒。</p>
   <div class="options">
    <label v-for="item in types" :key="item.key" :class="{enabled:state[item.key]}">
     <input type="checkbox" v-model="state[item.key]" :disabled="busy||(state.channel==='off'&&!state[item.key])">
     <span><b>{{item.label}}</b><small>{{item.detail}}</small></span>
    </label>
   </div>
   <div class="bar">
    <button class="primary-button" type="button" :disabled="busy" @click="update(true)">保存邮件提醒设置</button>
    <RouterLink to="/admin/monitoring">设置用量和费用阈值 →</RouterLink>
   </div>
   <p v-if="notice" role="status">{{notice}}</p>
   <details>
    <summary>预览邮件示例</summary>
    <div class="tabs"><button v-for="item in types" :key="item.key" type="button" class="secondary-button" :aria-pressed="sample===item.key" @click="sample=item.key">{{item.label}}</button></div>
    <pre>{{state.examples[sample]}}</pre>
   </details>
   <details>
    <summary>近期提醒投递 · {{state.events.length}} 条</summary>
    <p>最多展示最近 20 条。待核对表示未取得明确的接受结果，不会自动重复投递。</p>
    <div v-for="(entry,i) in state.events" :key="i" class="event">
     <time>{{date(entry.at)}}</time><span>{{types.find(t=>t.key===entry.topic)?.label}}</span><b>{{states[entry.status]}}</b>
    </div>
    <p v-if="!state.events.length">暂无提醒投递记录。</p>
   </details>
  </template>
 </section>
</template>
<style scoped>
.mail-policy{min-width:0;font-size:14px;color:var(--lg-text)}
.bar,.tabs,.event{display:flex;align-items:center;gap:12px;flex-wrap:wrap}
.bar{justify-content:space-between;margin-bottom:14px}
.bar h2{margin:0}
.bar span{padding:5px 11px;border-radius:20px;background:var(--lg-tint);color:var(--lg-accent);font-weight:600}
.bar .live{background:var(--lg-raised);color:var(--lg-good)}
.bar a{color:var(--lg-accent);text-decoration:none}
.options{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(235px,100%),1fr));gap:12px;margin:16px 0}
.options label{display:flex;align-items:flex-start;gap:10px;border:1px solid var(--lg-line);padding:16px;border-radius:14px;cursor:pointer;background:var(--lg-surface)}
.options .enabled{background:var(--lg-raised);border-color:var(--lg-accent)}
input[type=checkbox]{width:17px;height:17px;accent-color:var(--lg-accent);flex:none;margin:1px 0}
small,p{display:block;color:var(--lg-secondary);margin:6px 0;line-height:1.6}
.hint,[role=alert]{color:var(--lg-accent)}
details{border-top:1px solid var(--lg-line);padding:14px 0 0;margin-top:12px}
summary{cursor:pointer;font-weight:600}
.tabs{margin:12px 0}
button[aria-pressed=true]{color:var(--lg-accent);border-color:var(--lg-accent)}
pre{white-space:pre-wrap;overflow-wrap:anywhere;padding:16px;border-radius:12px;background:var(--lg-raised);font:inherit;line-height:1.6}
.event{border-top:1px solid var(--lg-line);padding:10px 0}
.event b{margin-left:auto}
</style>

<script setup lang="ts">
import {onBeforeUnmount,onMounted,ref} from 'vue'
import {api} from '../../services/auth'
import {useAuthStore} from '../../stores/auth'
type Budget={dailyLimit:number;used:number;remaining:number}
const auth=useAuthStore(),controller=new AbortController()
const budget=ref<Budget>(),draft=ref<number|string>(''),busy=ref(false),message=ref(''),error=ref('')
async function update(save:boolean){
 if(busy.value)return
 const dailyLimit=draft.value
 if(save&&(typeof dailyLimit!=='number'||!Number.isInteger(dailyLimit)||dailyLimit<0||dailyLimit>10000)){
  error.value='请填写 0 到 10000 之间的整数。'
  return
 }
 busy.value=true;error.value='';message.value=''
 try{
  const result=await api<Budget>('/providers/budget',{signal:controller.signal,...(save?{method:'PUT',body:{dailyLimit},csrf:auth.csrfToken}:{})})
  budget.value=result
  draft.value=result.dailyLimit
  if(save)message.value='调用上限已保存。'
 }catch(e){error.value=e instanceof Error?e.message:'暂时无法读取个人调用上限。'}
 finally{busy.value=false}
}
onMounted(()=>update(false))
onBeforeUnmount(()=>controller.abort())
</script>
<template>
 <section class="api-budget">
  <div>
   <strong>个人调用上限</strong>
   <span v-if="budget">今天已用 {{budget.used}} 次 · 剩余 {{budget.remaining}} 次</span>
   <p>北京时间零点重置。模型生成和能力实测按调用次数计，失败也计次，一项任务可能调用多次。填 0 可禁用。实际费用请查看供应商账单。</p>
  </div>
  <form v-if="budget" @submit.prevent="update(true)">
   <label>每天 <input v-model.number="draft" type="number" min="0" max="10000" step="1" required :disabled="busy" aria-label="每日调用上限"/> 次</label>
   <button class="secondary-button" :disabled="busy||draft===budget.dailyLimit">保存上限</button>
  </form>
  <button v-else-if="error" class="secondary-button" :disabled="busy" @click="update(false)">重新读取上限</button>
  <p v-if="message" role="status">{{message}}</p>
  <p v-if="error" role="alert">{{error}}</p>
 </section>
</template>
<style scoped>
.api-budget{display:flex;flex-wrap:wrap;align-items:center;gap:16px;margin:20px 0;border:1px solid var(--lg-line,#40464a);border-radius:14px;padding:18px;background:var(--lg-tint,#191c21)}
.api-budget div{flex:1 1 340px}
.api-budget span{color:var(--lg-accent);margin-left:12px}
.api-budget p{margin:6px 0 0;font-size:13px;line-height:1.65;color:var(--lg-muted)}
.api-budget form{display:flex;align-items:center;gap:12px}
.api-budget input{width:92px;text-align:center;background:var(--lg-tint);border:1px solid var(--lg-line,#40464a);padding:8px;border-radius:8px}
.api-budget [role=alert]{color:var(--lg-danger)}
</style>

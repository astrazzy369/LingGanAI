<script setup lang="ts">
import {ref} from 'vue'
import {date,useAdmin} from '../../services/admin'
interface Entry {id:string;email:string;createdAt:number;operation:string;summary:string;target:string;ip:string;browser:string;fingerprint:string;status:number|null}
const {read}=useAdmin()
const items=ref<Entry[]>([]),error=ref(''),busy=ref(false),offset=ref(0),more=ref(false)
async function refresh(at=0){
 busy.value=true;error.value=''
 try{
  const page=await read<{items:Entry[];more:boolean}>('/admin/changes?offset='+at)
  items.value=page.items;more.value=page.more;offset.value=at
 }catch{error.value='操作记录读取失败'}
 finally{busy.value=false}
}
function toggle(e:Event){if((e.target as HTMLDetailsElement).open)void refresh()}
</script>
<template>
 <details class="glass-panel admin-section" @toggle="toggle">
  <summary>管理员二次确认记录</summary>
  <p class="admin-help">保留 180 天，登录设备信息保留 30 天。待核对表示尚未记录最终响应，重试前请先查看实际业务结果。</p>
  <p v-if="error">{{error}}</p>
  <p v-if="!items.length&&!busy&&!error">暂无已确认操作</p>
  <div v-for="row in items" :key="row.id" class="change-line">
   <strong>{{row.operation}} · {{row.status===null?'待核对':row.status<300?'成功':'未完成 '+row.status}}</strong>
   <div>{{row.target}}　{{row.summary}}</div>
   <small>{{date(row.createdAt)}} · {{row.email}} · {{row.ip||'IP 未提供'}} {{row.browser}} {{row.fingerprint}} · 请求 {{row.id}}</small>
  </div>
  <button class="secondary-button" :disabled="busy||!offset" @click="refresh(offset-20)">上一页</button>
  <button class="secondary-button" :disabled="busy||!more" @click="refresh(offset+20)">下一页</button>
 </details>
</template>
<style scoped>
summary{font-weight:650;cursor:pointer}
.change-line{border-top:1px solid var(--lg-line);padding:14px 0;overflow-wrap:anywhere;line-height:1.65}
small{color:var(--lg-secondary)}
</style>

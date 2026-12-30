<script setup lang="ts">
import {onMounted,onUnmounted,ref} from 'vue'
import {useAdmin} from '../../services/admin'

type Disk={
 total:number;used:number;reserved:number;available:number;percent:number;threshold:number;headroom:number;at:number
 assets:{bytes:number;count:number}
 releases:null|{at:number;currentBytes:number;historyBytes:number;rollback:string[]}
}
const {read}=useAdmin()
const sample=ref<Disk|null>(),failed=ref(false),busy=ref(false)
const sizes=(n:number)=>(n/1073741824).toFixed(2)+' GiB'
const time=(n:number)=>new Date(n).toLocaleString('zh-CN',{hour12:false})
const states:Record<number,string>={0:'正常',70:'关注',75:'预警',80:'紧急',85:'已限制写入',90:'已暂停写入'}
let timer:ReturnType<typeof setInterval>
async function refresh(){
 if(busy.value)return
 busy.value=true
 try{
  sample.value=(await read<{disk:Disk|null}>('/admin/dashboard/protection?storage=1')).disk
  failed.value=false
 }catch{failed.value=true}finally{busy.value=false}
}
onMounted(()=>{
 void refresh()
 timer=setInterval(()=>{if(!document.hidden)void refresh()},60000)
})
onUnmounted(()=>clearInterval(timer))
</script>

<template>
 <section v-if="sample||failed" class="glass-panel disk" :class="{warn:(sample?.threshold??0)>=70,high:(sample?.threshold??0)>=80}">
  <header><h3>磁盘容量</h3><strong v-if="sample">{{states[sample.threshold]}} · {{(Math.floor(sample.percent*100)/100).toFixed(2)}}%</strong>
   <button class="secondary-button" :disabled="busy" @click="refresh">刷新容量</button>
  </header>
  <p v-if="failed" role="alert">容量读取失败，请重新读取。上一次采样可能已过期。</p>
  <template v-if="sample">
   <div class="track" aria-hidden="true"><i :style="{width:sample.percent+'%'}"/><span v-for="p in [70,75,80,85]" :key="p" :style="{left:p+'%'}"/></div>
   <p :role="sample.threshold?'alert':'status'">两站共用磁盘 · {{time(sample.at)}} · {{sample.threshold>=85?'保护已生效，请立即检查存储和上传服务。':'距离 85% 写入保护还可用 '+sizes(sample.headroom)}}</p>
   <dl>
    <div><dt>总容量</dt><dd>{{sizes(sample.total)}}</dd></div>
    <div><dt>已用空间</dt><dd>{{sizes(sample.used)}}</dd></div>
    <div><dt>系统预留</dt><dd>{{sizes(sample.reserved)}}</dd></div>
    <div><dt>实际可用</dt><dd>{{sizes(sample.available)}}</dd></div>
    <div><dt>本站素材 · {{sample.assets.count}} 个对象</dt><dd>{{sizes(sample.assets.bytes)}}</dd></div>
    <div><dt>本站运行版本</dt><dd>{{sample.releases?sizes(sample.releases.currentBytes):'—'}}</dd></div>
    <div><dt>本站历史版本</dt><dd>{{sample.releases?sizes(sample.releases.historyBytes):'—'}}</dd></div>
   </dl>
   <small>每分钟更新。用量包含系统预留，70% 提醒，75% 预警，80% 紧急，85% 暂停普通写入及任务领取，90% 暂停所有接口写入。</small>
   <small v-if="sample.releases">版本占用统计于 {{time(sample.releases.at)}} · 可回滚至 {{sample.releases.rollback.join('、')}}</small>
   <small v-else>版本占用等待发布核验。</small>
  </template>
 </section>
</template>
<style scoped>
.disk{--tone:#73e0ef;padding:20px;margin:16px 0}.disk.warn{--tone:#ffc564}.disk.high{--tone:#ff8187}
header{display:flex;align-items:center;gap:14px;flex-wrap:wrap}h3{margin:0}button{margin-left:auto}
strong,.warn p{color:var(--tone)}.track{height:8px;background:#8883;border-radius:6px;position:relative;margin:18px 0 10px}
i{display:block;height:100%;background:var(--tone);border-radius:inherit}.track span{position:absolute;top:-2px;height:12px;width:2px;background:#fff9}
dl{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(160px,100%),1fr));gap:10px}
dl div{padding:14px;background:#8881;border-radius:10px}dt,small{opacity:.78;font-size:13px}dd{margin:6px 0 0;font-size:19px;font-weight:600}
small{display:block;line-height:1.8}
</style>

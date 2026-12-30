<script setup lang="ts">
import {computed,onBeforeUnmount,ref} from 'vue'
import {api} from '../services/auth'
import {confirmAction} from '../services/decision'
import {getVideo,terminalVideo,videoStatus,type LiveProgressRow} from '../services/videos'
import {useAuthStore} from '../stores/auth'

const props=defineProps<{rows:LiveProgressRow[];locked?:boolean}>()
const emit=defineEmits<{refresh:[]}>()
const auth=useAuthStore(),now=ref(Date.now()),pending=ref(''),message=ref('')
const timer=setInterval(()=>now.value=Date.now(),5000)
let active=true
onBeforeUnmount(()=>{active=false;clearInterval(timer)})
const running=(r:LiveProgressRow)=>!terminalVideo(r.status)&&r.status!=='queued'
const paused=(r:LiveProgressRow)=>r.status==='queued'&&r.errorCode==='VIDEO_BATCH_PAUSED'
const busy=computed(()=>props.rows.some(running))
const counts=computed(()=>{
 const list=props.rows,other=list.filter(r=>terminalVideo(r.status)&&!['failed','succeeded'].includes(r.status)).length
 return ['成功 '+list.filter(r=>r.status==='succeeded').length,'处理中 '+list.filter(running).length,
  '排队 '+list.filter(r=>r.status==='queued').length,'失败 '+list.filter(r=>r.status==='failed').length,...(other?['其他 '+other]:[])].join(' · ')
})
const reasons:Record<string,string>={LIVE_REWRITE_FAILED:'英文动作改写未完成，未提交视频。',LIVE_VISION_FAILED:'识图与动作规划未完成，未提交视频',INVALID_VIDEO_OUTPUT:'文件校验失败',VIDEO_STORAGE_FAILED:'保存失败',VIDEO_PROFILE_MISMATCH:'规格不符',MEDIA_PROCESSING_FAILED:'媒体处理失败',VIDEO_CONTENT_UNAVAILABLE:'下载中断',VIDEO_READ_FAILED:'读取中断'}
function phase(row:LiveProgressRow){
 if(paused(row))return '连续两条交付异常，已暂停'
 if(row.status==='succeeded')return row.needsEdit||('editSource' in row&&row.editSource)?'待剪辑':'已完成'
 if(row.status==='failed')return (row.upstreamDone?'上游已完成 · ':'')+(reasons[row.errorCode??'']??'处理失败')
 if(row.status==='polling'&&row.upstreamDone)return '上游已完成 · 正在取回原片'
 if(row.status==='polling'&&row.errorCode)return '读取中断 · 正在自动恢复'
 if(row.status==='polling')return '上游生成中'+(row.progress?' '+row.progress+'%':'')
 if(row.status==='saving')return '正在校验并保存'
 return videoStatus[row.status]??'等待更新'
}
function elapsed(row:LiveProgressRow){
 const seconds=Math.max(0,Math.floor((now.value-(row.createdAt??now.value))/1000))
 return Math.floor(seconds/60)+'分'+seconds%60+'秒'
}
async function act(row:LiveProgressRow){
 if(pending.value||props.locked||busy.value)return
 const owner=auth.user?.id,epoch=auth.identityEpoch,id=row.id,resume=paused(row)
 pending.value=id;message.value=''
 try{
  const fresh=await getVideo(id)
  if(!active||auth.identityEpoch!==epoch)return
  if(!resume&&!fresh.canRecoverOutput){emit('refresh');return}
  const note=resume?'仅继续尚未提交的任务，可能产生供应商费用。':'只取回已生成的视频，不会重新生成。'
  const action=resume?'继续排队':'恢复原片'
  if(!await confirmAction(action,note,action)||!active||auth.user?.id!==owner||auth.identityEpoch!==epoch||!props.rows.some(r=>r.id===id))return
  await api('/video-jobs/'+id+(resume?'/resume-batch':'/recover-output'),{method:'POST',csrf:auth.csrfToken,body:{}})
  if(active)emit('refresh')
 }catch(e){message.value=e instanceof Error?e.message:'状态暂时无法确认，请刷新原记录。'}
 finally{pending.value=''}
}
</script>
<template>
 <section v-if="rows.length" class="live-status" aria-label="Live 图逐张进度">
  <header><b>{{counts}}</b><button type="button" class="text-button" :disabled="!!pending" @click="emit('refresh')">刷新进度</button></header>
  <div v-for="(row,i) in rows" :key="row.id" class="member">
   <strong>第 {{i+1}} 张</strong>
   <span :class="{warn:paused(row)||row.status==='failed'}">{{phase(row)}}</span>
   <small v-if="!terminalVideo(row.status)&&row.createdAt">已等待 {{elapsed(row)}}</small>
   <small v-if="row.updatedAt&&row.status!=='queued'">更新于 {{new Date(row.updatedAt).toLocaleTimeString('zh-CN',{hour12:false})}}</small>
   <button v-if="paused(row)||row.status==='failed'&&row.upstreamDone&&reasons[row.errorCode??'']" type="button" class="text-button"
    :disabled="locked||!!pending||busy" @click="act(row)">{{paused(row)?'继续排队':busy?'待当前视频结束后恢复':'恢复原片'}}</button>
  </div>
  <p v-if="message" role="alert" class="warn">{{message}}</p>
 </section>
</template>
<style scoped>
.live-status{margin:10px 0;padding:10px 14px;border:1px solid var(--lg-line);border-radius:10px;font-size:13px}
.live-status header,.member{display:flex;gap:5px 12px;flex-wrap:wrap;align-items:center;justify-content:space-between}
.member{padding:6px 0;border-top:1px solid var(--lg-line);justify-content:flex-start}
.live-status header{padding-bottom:7px}
.member span{margin-right:auto}
.member small{color:var(--lg-muted);font-size:12px;font-variant-numeric:tabular-nums}
.warn{color:var(--lg-danger)}
</style>

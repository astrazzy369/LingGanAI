<script setup lang="ts">
import { computed } from 'vue'
import { useRoute,useRouter } from 'vue-router'
import IntentEvidence from '../components/IntentEvidence.vue'
import PageHeader from '../components/PageHeader.vue'
import ResourceState from '../components/ResourceState.vue'
import { selectionApi } from '../services/api'
import { useResource } from '../composables/resource'
const route=useRoute(),router=useRouter(),base='/app/tools/xhs-selection'
const choices=useResource(signal=>selectionApi.commentNotes(signal))
const selected=computed(()=>String(route.params.noteId||choices.data.value?.[0]?.id||''))
const taskId=computed(()=>route.query.task===undefined?'':typeof route.query.task==='string'?route.query.task:'__invalid__')
const comments=useResource(async signal=>selected.value?selectionApi.comments(selected.value,signal,taskId.value):null,()=>selected.value+':'+taskId.value)
const labels:Record<string,string>={not_requested:'尚未采集',queued:'已排队',submitted:'已提交',submitting:'正在提交',waiting_visible:'等待结果可见',processing:'处理中',polling:'查询中',completed:'已完成',partial:'部分完成',failed:'采集失败',uncertain:'提交结果不确定',deferred_budget_limit:'预算延期',blocked_circuit:'已熔断',expired:'提交窗口已过期'}
const task=computed(()=>comments.data.value?.task)
const dateTime=(at:number|null|undefined)=>at?new Date(at).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai',hour12:false}):'—'
const emptyMessage=computed(()=>task.value?.status==='completed'?'任务已完成，供应商返回0条评论':task.value?.status==='partial'?'任务部分完成，当前没有可展示的有效评论':['failed','uncertain','blocked_circuit'].includes(task.value?.status??'')?'评论任务未成功，当前没有可展示结果':task.value?'任务尚未产生可展示的评论':'该笔记尚未采集评论')
function changeNote(event:Event){void router.push(base+'/comments/'+(event.target as HTMLSelectElement).value)}
function changeTask(event:Event){void router.replace({query:{task:(event.target as HTMLSelectElement).value}})}
function reload(){void comments.reload();void choices.reload()}
</script>
<template>
<section class="xhs-module">
  <PageHeader title="评论分析" description="查看后台已保存的评论与异步任务，为选品假设寻找更多线索。"><button class="xr-button" @click="reload">读取已存状态</button></PageHeader>
  <div v-if="comments.data.value" class="xr-sample-note"><span>{{comments.data.value.note.sample?'样例 · 规则统计':task?'真实评论任务':'真实笔记 · 评论尚未采集'}}</span>本页只读取已保存评论与任务状态，不提交采集任务，也不轮询供应商。</div>
  <section class="xr-panel xr-section">
    <div class="xr-comment-selectors">
      <label>选择笔记<select aria-label="选择评论笔记" :value="selected" @change="changeNote"><option v-if="comments.data.value&&!choices.data.value?.some(n=>n.id===selected)" :value="selected">{{comments.data.value.note.title||'未提供标题'}}</option><option v-for="n in choices.data.value" :key="n.id" :value="n.id">{{n.title||'未提供标题 · '+n.id.slice(-6)}}</option></select></label>
      <label v-if="comments.data.value?.tasks.length">评论任务<select aria-label="选择评论任务" :value="task?.id??''" @change="changeTask"><option v-for="item in comments.data.value.tasks" :key="item.id" :value="item.id">{{item.rank_date}} · {{labels[item.status]||'未知状态'}}</option></select></label>
    </div>
    <ResourceState :loading="comments.loading.value||choices.loading.value" :error="comments.error.value||choices.error.value" @retry="reload"/>
    <template v-if="comments.data.value&&!comments.loading.value">
      <div class="xr-comment-summary"><div><span class="xr-tag" :class="{error:['failed','uncertain'].includes(task?.status??'')}">{{labels[task?.status||'not_requested']||'未知状态'}}</span><h2>{{comments.data.value.note.title||'未提供标题'}}</h2>
        <p v-if="task?.status==='waiting_visible'">预计可用时间：{{dateTime(task.visible_after_time)}}（北京时间）；后台到期后按窗口检查。</p>
        <p v-if="task?.error_message_safe" class="xr-error">{{task.error_message_safe}}<span v-if="task.status==='failed'">。任务失败不代表没有评论。</span></p>
        <p>已保存 {{comments.data.value.comments.length}} 条 · 请求 {{task?.requested_count??'—'}} 条 · 最近采集 {{dateTime(comments.data.value.comments[0]?.fetched_at)}}</p>
      </div><RouterLink class="xr-button" :to="base+'/notes/'+selected">查看笔记 ↗</RouterLink></div>
      <dl v-if="task" class="xr-comment-task-facts"><div><dt>对应榜单日期</dt><dd>{{task.rank_date}}</dd></div><div><dt>提交时间（北京）</dt><dd>{{dateTime(task.submitted_at)}}</dd></div><div><dt>下次可检查时间（北京）</dt><dd>{{dateTime(task.next_poll_at)}}</dd></div><div><dt>结果完成时间（北京）</dt><dd>{{dateTime(task.completed_at)}}</dd></div></dl>
      <IntentEvidence v-if="comments.data.value.comments.length" :analysis="comments.data.value.analysis"/>
      <div class="xr-comments"><article v-for="(c,index) in comments.data.value.comments" :key="c.id"><span class="xr-comment-index">{{String(index+1).padStart(2,'0')}}</span><div><p>{{c.content}}</p><small>{{c.source_created_at||'—'}} <span>赞 {{c.like_count??'—'}} · 回复 {{c.reply_count??'—'}} · 采集 {{dateTime(c.fetched_at)}}</span></small></div></article></div>
      <ResourceState :empty="!comments.data.value.comments.length" :message="emptyMessage"/>
    </template>
    <ResourceState v-else-if="!choices.loading.value&&!choices.error.value&&!selected" :empty="true" message="暂无可供查看的笔记"/>
  </section>
</section>
</template>

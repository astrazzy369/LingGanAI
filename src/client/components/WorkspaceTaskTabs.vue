<script setup lang="ts">
import {nextTick,onMounted,ref,watch} from 'vue'
import type {BusinessRecord} from '../services/business'
import StudioIcon from './StudioIcon.vue'
const props=defineProps<{items:BusinessRecord[];activeId?:string;busy:boolean;dirty:boolean;cached:boolean}>()
const emit=defineEmits<{select:[task:BusinessRecord];close:[task:BusinessRecord];create:[];history:[]}>()
const list=ref<HTMLElement>(),add=ref<HTMLButtonElement>(),keyboardTarget=ref('')
const kinds:Record<string,{label:string;icon:string}>={images:{label:'图片',icon:'image'},copywriting:{label:'文案',icon:'book'},'full-note':{label:'整篇',icon:'note'},live:{label:'Live',icon:'video'},topics:{label:'标题',icon:'flame'}}
async function reveal(){
 await nextTick();const selected=list.value?.querySelector<HTMLButtonElement>('[role="tab"][aria-selected="true"]')
 selected?.scrollIntoView({block:'nearest',inline:'nearest'})
 if(!props.busy&&keyboardTarget.value===props.activeId){selected?.focus({preventScroll:true});keyboardTarget.value=''}
}
watch(()=>[props.activeId,props.busy,props.items.map(item=>item.id).join('|')],reveal,{flush:'post'})
onMounted(reveal)
async function focusActive(){await nextTick();if(props.busy)return;const target=list.value?.querySelector<HTMLButtonElement>('[role="tab"][aria-selected="true"]')??add.value;target?.focus({preventScroll:true})}
defineExpose({focusActive})
function navigate(event:KeyboardEvent,index:number){
 if(props.busy||!['ArrowLeft','ArrowRight','Home','End'].includes(event.key)||!props.items.length)return
 event.preventDefault();const length=props.items.length,next=event.key==='Home'?0:event.key==='End'?length-1:(index+(event.key==='ArrowRight'?1:-1)+length)%length
 if(props.items[next].id===props.activeId)return
 keyboardTarget.value=props.items[next].id;emit('select',props.items[next])
}
</script>
<template>
 <nav class="workspace-taskbar" aria-label="多任务栏">
  <div ref="list" class="workspace-task-tabs" role="tablist" aria-label="已打开的创作任务">
   <div v-for="(task,index) in items" :key="task.id" role="presentation" class="workspace-task-wrap" :class="{active:activeId===task.id}" :data-kind="task.kind">
    <button type="button" role="tab" :id="'workspace-task-tab-'+task.id" :aria-controls="'workspace-task-panel-'+task.id" class="workspace-task-tab" :aria-selected="activeId===task.id" :tabindex="activeId===task.id||!activeId&&index===0?0:-1" :disabled="busy" :title="(kinds[task.kind]?.label??'创作')+' · '+task.name" @click="emit('select',task)" @keydown="navigate($event,index)">
     <span class="workspace-task-icon"><StudioIcon :name="kinds[task.kind]?.icon??'layers'"/></span><span class="workspace-task-name">{{task.name}}</span>
     <span class="workspace-task-state" :class="{pending:activeId===task.id&&dirty}" :aria-label="activeId===task.id&&dirty?(cached?'本地已暂存，等待保存':'未保存'):'草稿已保存'"/>
    </button>
    <button type="button" class="workspace-task-close" :aria-label="'关闭 '+task.name" title="关闭标签，后台生成会继续" :disabled="busy" @click="emit('close',task)"><StudioIcon name="close"/></button>
   </div>
   <span v-if="!items.length" class="workspace-task-empty">暂无打开的任务</span>
  </div>
  <button ref="add" type="button" class="workspace-task-add" aria-label="新建创作任务" title="新建当前所选类型的创作任务" :disabled="busy" @click="emit('create')">+</button>
  <button type="button" class="workspace-task-history" :disabled="busy" @click="emit('history')"><StudioIcon name="history"/>已关闭任务</button>
 </nav>
</template>

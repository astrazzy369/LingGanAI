<script setup lang="ts">
import {confirmAction} from '../../services/decision'
import {computed,onMounted,ref} from 'vue'
import {useRoute} from 'vue-router'
import {classify,modelGroups,groupKeys,type Directory,type DirectoryItem,type ModelGroup,type Rule} from '../../../../shared/model-groups'
import {api} from '../../services/auth'
import {useAuthStore} from '../../stores/auth'
const emit=defineEmits<{loaded:[items:DirectoryItem[]]}>()
const auth=useAuthStore(),route=useRoute(),data=ref<Directory>(),busy=ref(false),error=ref(''),notice=ref('')
const capNames:Record<string,string>={text:'文本生成',vision:'识图分析',image_generation:'图片生成',image_edit:'图片编辑',video:'视频生成'}
const sources={admin:'管理员指定',verified:'能力验证',rule:'自定义规则',builtin:'自动识别',pending:'待分类',conflict:'能力冲突'}
const states={active:'可用',offline:'已下架',inactive:'暂无来源'}
const filters={all:'全部模型',pending:'待分类',today:'今日新增',text:'文本与识图',images:'图片',video:'视频',offline:'已下架'}
type Filter=keyof typeof filters
const filter=ref<Filter>(route.query.filter==='pending'?'pending':route.query.filter==='today'?'today':'all'),search=ref(''),page=ref(0)
const view=ref<'models'|'rules'>('models'),active=ref<DirectoryItem>(),group=ref<ModelGroup>('text'),caps=ref<string[]>([])
const ruleIndex=ref<number>(),target=ref<ModelGroup>('images'),include=ref(''),exclude=ref(''),priority=ref(100),enabled=ref(true)
const editing=computed(()=>!!active.value||ruleIndex.value!==undefined)
const matches=computed(()=>{
 const today=Math.floor((Date.now()+28800000)/86400000)*86400000-28800000
 return data.value?.items.filter(m=>{
  if(!(m.id+' '+m.name).toLowerCase().includes(search.value.toLowerCase().trim()))return false
  switch(filter.value){
   case 'today':return m.discoveredAt>=today
   case 'all':return true
   case 'pending':return !m.classification.group&&m.state==='active'
   case 'offline':return m.state==='offline'
   default:return filter.value===m.classification.group
  }
 })??[]
})
function cancel(){
 active.value=undefined;ruleIndex.value=undefined;notice.value='';error.value=''
}
function switchGroup(g:ModelGroup){group.value=g;caps.value=[...modelGroups[g].purposes]}
function edit(m:DirectoryItem){
 cancel();active.value=m
 const g=m.classification.group??'text'
 switchGroup(g)
 if(m.classification.purposes)caps.value=m.classification.purposes.slice()
}
function editRule(i=-1){
 cancel();ruleIndex.value=i
 const rule=data.value?.rules[i]
 target.value=rule?.group??'images';include.value=rule?.include.join('，')??'';exclude.value=rule?.exclude.join('，')??''
 priority.value=rule?.priority??100;enabled.value=rule?.enabled??true
}
const split=(s:string)=>s.split(/[,，\n]/).map(x=>x.trim()).filter(Boolean)
const draft=computed<Rule>(()=>({group:target.value,include:split(include.value),exclude:split(exclude.value),priority:priority.value,enabled:enabled.value}))
const preview=computed(()=>data.value?.items.filter(m=>classify(m.id,m.name,null,[],[{...draft.value,enabled:true}]).source==='rule')??[])
async function changeTransport(event:Event,modelId:string|null){
 const el=event.target as HTMLSelectElement,transport=el.value
 el.value=(modelId===null?data.value?.transport?.default:data.value?.transport?.models[modelId])??(modelId===null?'json':'inherit')
 await load({modelId,transport})
}
async function load(body?:Record<string,unknown>){
 if(busy.value)return
 busy.value=true;error.value='';notice.value=''
 try{
  const result=await api<Directory>('/admin/model-classification',body?{method:'PUT',csrf:auth.csrfToken,body:{expectedVersion:data.value?.version,...body}}:{})
  data.value=result;emit('loaded',result.items)
  cancel()
  page.value=Math.min(page.value,Math.max(0,Math.ceil(matches.value.length/10)-1))
  if(body)notice.value=body.transport?'传输方式已保存，下次文字请求生效。已发送的请求保持原方式。':'已保存，用户下次读取模型列表时生效'
 }catch(e){error.value=e instanceof Error?e.message:'分类库加载失败'}finally{busy.value=false}
}
async function changeRule(action:'save'|'remove'|'toggle',i=ruleIndex.value!){
 const rules=data.value!.rules.slice()
 if(action==='remove'){
  if(!await confirmAction('删除分类规则？','删除后，模型分类将不再使用这条规则。','删除规则','danger'))return
  rules.splice(i,1)
 }else if(action==='toggle')rules[i]={...rules[i],enabled:!rules[i].enabled}
 else if(i===-1)rules.push(draft.value)
 else rules[i]=draft.value
 void load({rules})
}
onMounted(()=>load())
</script>
<template>
<section class="glass-panel admin-section directory">
 <div class="bar"><h2>全局模型分类库</h2>
  <button class="secondary-button" :disabled="busy||editing" @click="load()">刷新分类库</button>
 </div>
 <p class="data-help">同一模型 ID 只收录一次。分类按管理员指定、已验证能力、自定义规则、内置规则的顺序判断。更新分类不会发起付费探测。</p>
 <div v-if="data" class="counts">
  <button v-for="k in (['all','today','pending','offline'] as const)" :key="k" :disabled="busy||editing" :class="{pending:k==='pending'&&data.stats.pending}" @click="view='models';filter=k;search='';page=0">
   {{filters[k]}} <b>{{k==='all'?data.items.length:data.stats[k]}}</b>
  </button>
 </div>
 <div v-if="error" role="alert">{{error}}</div><p v-if="notice" role="status">{{notice}}</p>
 <fieldset v-if="data" :disabled="busy">
  <div class="bar">
   <nav><button :disabled="editing" :aria-pressed="view==='models'" @click="view='models'">模型分类</button>
    <button :disabled="editing" :aria-pressed="view==='rules'" @click="view='rules'">自定义规则 · {{data.rules.length}}</button></nav>
   <div v-if="view==='models'" class="row">
    <select v-model="filter" aria-label="筛选模型分类" :disabled="editing" @change="page=0"><option v-for="(label,key) in filters" :key="key" :value="key">{{label}}</option></select>
    <input v-model="search" :disabled="editing" placeholder="搜索模型 ID 或名称" type="search" @input="page=0">
   </div>
   <button v-else class="primary" :disabled="editing||data.rules.length>=100" @click="editRule()">＋ 新增规则</button>
  </div>
  <template v-if="view==='models'">
   <div class="transport-bar">
    <label>文字模型默认传输方式
     <select :value="data.transport?.default??'json'" :disabled="editing" @change="changeTransport($event,null)">
      <option value="json">非流式</option><option value="sse">流式</option>
     </select>
    </label>
    <small>适用于文案、识图与规划。单独设置的模型优先，同一模型 ID 对全部账号生效。</small>
   </div>
   <div v-if="active" class="editor">
    <b>编辑分类 · {{active.id}}</b>
    <nav><button v-for="g in groupKeys" :key="g" :aria-pressed="g===group" @click="switchGroup(g)">{{modelGroups[g].label}}</button></nav>
    <div class="row"><label v-for="p in modelGroups[group].purposes" :key="p"><input v-model="caps" type="checkbox" :value="p">{{capNames[p]}}</label></div>
    <small>勾选可用能力。更改将作用于全部账号，未开放的用途将停止提供该模型。不会替用户更换默认模型。</small>
    <div class="row"><button class="primary" :disabled="!caps.length" @click="load({modelId:active.id,override:{group,purposes:caps}})">保存分类与能力</button>
     <button class="secondary-button" @click="cancel">取消</button>
     <button v-if="active.classification.source==='admin'" class="text-button" @click="load({modelId:active.id,override:null})">恢复自动分类</button></div>
   </div>
   <template v-else>
    <div class="scroll"><table>
     <thead><tr><th>模型 ID / 名称</th><th>模型分类</th><th>管理员开放 / 已验证能力</th><th>文字传输方式</th><th>分类来源</th><th>状态</th><th>操作</th></tr></thead>
     <tbody><tr v-for="m in matches.slice(page*10,page*10+10)" :key="m.id">
      <td>{{m.id}}<small v-if="m.name!==m.id">{{m.name}}</small></td>
      <td><span class="chip" :class="m.classification.group??'pending'">{{m.classification.group?modelGroups[m.classification.group].label:'待分类'}}</span></td>
      <td>{{(m.classification.purposes??m.verified).map(p=>capNames[p]).join('、')||'尚未验证'}}</td>
      <td><select v-if="m.classification.group==='text'" :aria-label="m.id+' 文字传输方式'" :disabled="editing"
        :value="data.transport?.models[m.id]??'inherit'" @change="changeTransport($event,m.id)">
        <option value="inherit">跟随默认 · {{data.transport?.default==='sse'?'流式':'非流式'}}</option>
        <option value="json">非流式</option><option value="sse">流式</option>
       </select><span v-else>—</span></td>
      <td>{{sources[m.classification.source]}}</td><td>{{states[m.state]}}</td>
      <td><button class="action" :aria-label="'编辑分类 '+m.id" @click="edit(m)">{{m.classification.group?'编辑':'立即分类'}}</button></td>
     </tr></tbody>
    </table></div>
    <p v-if="!matches.length" class="data-help">{{filter==='pending'?'当前没有待分类的模型。':'未找到匹配的模型。'}}</p>
    <div class="bar"><small>共 {{matches.length}} 个模型 · 仅统计当前来源的成功验证，不替代各密钥的能力探测。</small>
     <div v-if="matches.length>10" class="row"><button class="secondary-button" :disabled="!page" @click="page--">上一页</button>{{page+1}} / {{Math.ceil(matches.length/10)}}<button class="secondary-button" :disabled="(page+1)*10>=matches.length" @click="page++">下一页</button></div>
    </div>
   </template>
  </template>
  <template v-else>
   <p class="data-help">按模型 ID 或名称匹配，忽略大小写。任一关键词命中即可，命中排除词则跳过。优先级数字越大越先匹配，相同优先级按列表顺序。</p>
   <form v-if="ruleIndex!==undefined" class="editor" @submit.prevent="changeRule('save')">
    <div class="row"><label>目标分类<select v-model="target"><option v-for="g in groupKeys" :key="g" :value="g">{{modelGroups[g].label}}</option></select></label>
     <label>优先级<input v-model.number="priority" required type="number" min="0" max="999"></label>
     <label><input v-model="enabled" type="checkbox">启用规则</label></div>
    <label>匹配关键词<input v-model="include" required placeholder="用逗号分隔，如 paint, draw"></label>
    <label>排除关键词<input v-model="exclude" placeholder="可选，如 video"></label>
    <small>关键词匹配 {{preview.length}} 个模型 {{preview.slice(0,4).map(m=>m.id).join(' · ')}}。已指定分类和已验证能力优先。</small>
    <div class="row"><button class="primary" :disabled="!draft.include.length">保存规则</button><button type="button" class="secondary-button" @click="cancel">取消</button></div>
   </form>
   <div v-else-if="data.rules.length" class="scroll"><table>
    <thead><tr><th>优先级</th><th>分类</th><th>匹配关键词</th><th>排除关键词</th><th>状态</th><th>操作</th></tr></thead>
    <tbody><tr v-for="(r,i) in data.rules" :key="i"><td>{{r.priority}}</td><td>{{modelGroups[r.group].label}}</td><td>{{r.include.join('、')}}</td><td>{{r.exclude.join('、')||'—'}}</td><td>{{r.enabled?'已启用':'已停用'}}</td>
     <td><div class="row"><button class="action" @click="editRule(i)">编辑</button><button class="action" @click="changeRule('toggle',i)">{{r.enabled?'停用':'启用'}}</button><button class="action" @click="changeRule('remove',i)">删除</button></div></td>
    </tr></tbody>
   </table></div>
   <p v-else class="data-help">还没有自定义规则。遇到同系列的新模型，可添加一条规则统一归类。</p>
  </template>
 </fieldset>
 <p v-else-if="busy">正在读取分类库…</p>
</section>
</template>
<style scoped>
.directory{min-width:0;margin-top:16px;--accent:var(--lg-accent)}
.directory fieldset{min-width:0;border:0;padding:0;margin:0}
.bar,.row,nav,label{display:flex;gap:10px;align-items:center;flex-wrap:wrap}.bar{justify-content:space-between}.bar h2{margin:0}
.counts{display:grid;grid-template-columns:repeat(4,1fr);gap:10px;margin:16px 0}
.counts button{display:flex;align-items:center;justify-content:space-between;padding:14px 18px;border:1px solid var(--lg-line);background:var(--lg-field);color:var(--lg-secondary);border-radius:12px;flex-wrap:wrap}
.counts b{font-size:22px;line-height:1.25}.directory button{cursor:pointer}.directory button:disabled{cursor:default;opacity:.6}
nav{gap:4px;border-radius:10px;padding:4px;background:var(--lg-raised)}
nav button,.action{font:inherit;font-size:14px;background:none;border:0;color:var(--lg-secondary);padding:7px 12px;border-radius:7px}
nav button[aria-pressed=true]{color:var(--accent);background:var(--lg-field);box-shadow:0 1px 4px #48396e20;font-weight:600}
.directory input:not([type=checkbox]),select{min-width:0;border:1px solid var(--lg-line);padding:9px 12px;border-radius:9px;background:var(--lg-field);color:inherit}
.directory input[type=checkbox]{accent-color:var(--accent)}.editor{display:grid;gap:16px;background:var(--lg-raised);padding:20px;margin:16px 0;border-radius:14px;overflow-wrap:anywhere}.editor nav{justify-self:start}.editor label>input:not([type=checkbox]){flex:1}
.transport-bar{display:flex;gap:10px 20px;flex-wrap:wrap;align-items:center;margin-top:14px}.transport-bar select{margin-left:8px}.directory td select{font-size:13px;padding:7px}
.scroll{overflow:auto;margin:14px 0}.directory table{width:100%;min-width:730px;text-align:left;border-collapse:collapse;font-size:14px}
.directory th,.directory td{padding:11px 8px;border-bottom:1px solid var(--lg-line);overflow-wrap:anywhere;max-width:230px}.directory th{font-size:13px;color:var(--lg-muted);background:var(--lg-raised)}
.action{padding:4px;color:var(--accent);font-weight:600}.action:hover{text-decoration:underline}
.chip{display:inline-block;border-radius:6px;padding:4px 9px;font-size:13px;background:var(--lg-raised);color:var(--lg-accent)}.images{background:var(--lg-tint);color:var(--lg-accent)}.video{background:var(--lg-raised);color:var(--lg-good)}
.directory .pending{background:var(--lg-tint);color:var(--lg-warn)}.directory small{display:block;color:var(--lg-muted)}.directory [role=alert]{color:var(--lg-accent)}
@media(max-width:850px){.counts{grid-template-columns:1fr 1fr}.directory input[type=search]{max-width:100%}}
</style>

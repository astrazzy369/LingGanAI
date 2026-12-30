<script setup lang="ts">
import {ref,onBeforeUnmount,watch} from 'vue'
import {api} from '../services/auth'
import {useAuthStore} from '../stores/auth'
import {confirmAction} from '../services/decision'
type TextFields={title:string;body:string;author:string;topics:string[]}
type Row={id:string;version:number;origin:string;rule:number;current:TextFields;original:TextFields|null;previous:TextFields|null;proposed:TextFields;issues:string[];changed:boolean;inferred:boolean}
const props=defineProps<{id?:string}>(),emit=defineEmits<{saved:[]}>()
const auth=useAuthStore(),rows=ref<Row[]>([]),busy=ref(false),msg=ref(''),offset=ref(0),more=ref(false),panel=ref<HTMLDialogElement>(),chosen=ref<Row>(),draft=ref<TextFields>(),tags=ref('')
const mixed=ref(false),share=ref('')
const ctl=new AbortController()
onBeforeUnmount(()=>ctl.abort())
watch(()=>auth.user?.id,()=>{ctl.abort();panel.value?.close();rows.value=[];chosen.value=undefined;draft.value=undefined})
async function run(fn:()=>Promise<void>){
 if(busy.value)return
 busy.value=true;msg.value=''
 try{await fn()}catch(e){msg.value=e instanceof Error?e.message:'操作未完成，请刷新核对'}finally{busy.value=false}
}
const post=(id:string,action:string,version?:number,data?:TextFields)=>api<Row>('/notes/text',{method:'POST',body:{id,action,version,data,share:action==='web'?share.value:undefined},csrf:auth.csrfToken,signal:ctl.signal})
async function list(n=offset.value){
 const result=await api<{items:Row[];more:boolean}>('/admin/points/note-quality?offset='+n+'&mixed='+Number(mixed.value),{signal:ctl.signal})
 rows.value=result.items;more.value=result.more;offset.value=n
}
function fill(v:TextFields){draft.value={...v};tags.value=v.topics.join('、')}
async function open(id:string){
 const row=await post(id,'preview')
 share.value='';chosen.value=row;fill(row.current);panel.value?.showModal()
}
async function web(r:Row){
 const v=await post(r.id,'web',r.version)
 fill(v.proposed);msg.value='已读取公开页建议，请核对后保存。'
}
async function save(r:Row,action:string){
 const data=draft.value&&{...draft.value,topics:tags.value.split(/[、\n]/).map(v=>v.trim().replace(/^#/,'')).filter(Boolean)}
 await post(r.id,action,r.version,data)
 panel.value?.close();emit('saved')
 if(!props.id)await list()
 msg.value='已保存，可重新打开回退'
}
async function batch(){
 const items=rows.value.filter(r=>r.changed&&!r.inferred)
 if(!items.length||!await confirmAction('整理本页笔记？','将按预览整理本人 '+items.length+' 篇笔记，跳过需推断的标题，不改图片。','确认整理'))return
 let done=0
 for(const r of items){try{await post(r.id,'organize',r.version);done++}catch{break}}
 await list();msg.value='已整理 '+done+' / '+items.length+' 篇'+(done===items.length?'':'，已停止，请重新核对版本')
}
const text=(d:TextFields)=>[d.title||'无标题',d.author||'未取得作者',d.body||'无独立正文',d.topics.map(t=>'#'+t).join(' ')].join('\n')
</script>
<template>
<button v-if="id" type="button" class="secondary-button" :disabled="busy" @click.stop="run(()=>open(id!))">整理 / 补全 / 编辑图文</button>
<details v-else class="hd-log review" @toggle="($event.target as HTMLDetailsElement).open&&!rows.length&&run(()=>list())">
 <summary>笔记文字质量 · 解析检查与历史修复</summary>
 <p>仅检查本人导入记录 · 每页 10 篇 · 仅整理文字。推断分段需逐篇核对。</p>
 <div class="tools"><button :disabled="busy" @click="mixed=!mixed;run(()=>list(0))">{{mixed?'显示全部':'筛选图文混排'}}</button><button :disabled="busy||!offset"  @click="run(()=>list(offset-10))">上一页</button>第 {{offset/10+1}} 页<button :disabled="busy||!more" @click="run(()=>list(offset+10))">下一页</button><button :disabled="busy||!rows.some(r=>r.changed&&!r.inferred)" @click="run(batch)">批量整理本页确定项</button></div>
 <article v-for="r in rows" :key="r.id"><b>{{r.current.title.slice(0,45)||'无标题'}}</b><p>{{r.origin}} · {{r.issues.join(' / ')||'字段齐全'}} {{r.inferred?' · 需核对分段':''}}</p>
 <div v-if="r.changed" class="pair"><pre>{{text(r.current)}}</pre><pre>{{text(r.proposed)}}</pre></div>
 <button :disabled="busy" @click="run(()=>open(r.id))">查看与修复</button></article>
</details>
<small v-if="msg&&!panel?.open" role="status">{{msg}}</small>
<Teleport to="body"><dialog ref="panel" class="review" @cancel="busy&&$event.preventDefault()">
 <template v-if="chosen&&draft">
 <h3>整理笔记图文</h3><p>{{chosen.origin}} · 整理规则 v{{chosen.rule}} · {{chosen.issues.join(' / ')||'字段齐全'}}</p>
 <input v-model="share" aria-label="同篇分享链接" placeholder="可选，粘贴同篇笔记的新分享链接后免费补全">
 <div class="tools"><button :disabled="busy" @click="fill(chosen.proposed)">{{chosen.inferred?'使用推断分段':'重新整理图文'}}</button><button :disabled="busy" @click="run(()=>web(chosen!))">免费补全笔记信息</button></div>
 <div class="pair"><section><b>当前内容</b><pre>{{text(chosen.current)}}</pre>
 <details v-if="chosen.original"><summary>原始文字</summary><pre>{{text(chosen.original)}}</pre></details>
 <details v-if="chosen.previous"><summary>上一版</summary><pre>{{text(chosen.previous)}}</pre></details>
 </section><section><b>保存预览</b>
 <label>标题<input v-model="draft.title"></label><label>作者昵称<input v-model="draft.author" placeholder="未取得，待补充"></label>
 <label>正文<textarea v-model="draft.body" rows="6"/></label><label>话题，用顿号分隔<textarea v-model="tags" rows="2"/></label></section></div>
 <p role="status">{{busy?'处理中…':msg||'仅修改本人笔记，不改变图片。'}}</p>
 <div class="tools"><button v-if="chosen.previous" :disabled="busy" @click="fill(chosen.previous)">载入上一版</button><button :disabled="busy" @click="panel?.close()">取消</button><button class="apply" :disabled="busy" @click="run(()=>save(chosen!,'edit'))">保存修改</button></div>
 </template>
</dialog></Teleport>
</template>
<style scoped>
dialog.review{margin:auto;width:min(800px,94vw);max-height:88vh;overflow:auto;padding:24px;background:#191a20;color:#eee;border:1px solid #40404b;border-radius:18px;box-shadow:0 20px 70px #0009}
dialog::backdrop{background:#030409b5}.review p,small{color:#9bbbc6;font-size:13px;overflow-wrap:anywhere}.tools,.pair{display:flex;gap:12px;align-items:center;flex-wrap:wrap;margin:14px 0}.pair{align-items:flex-start}.pair>*{flex:1 1 245px;min-width:0}.review pre{white-space:pre-wrap;overflow-wrap:anywhere;font:inherit;max-height:240px;overflow:auto;background:#111218;color:#ddd;border-radius:10px;padding:12px}.review label{display:block;font-size:13px;margin-top:10px}.review input,.review textarea,.review button{background:#262831;border:1px solid #484951;color:#eee;padding:9px;border-radius:8px}.review input,.review textarea{display:block;width:100%;margin-top:5px}.review button:enabled:hover{border-color:#78e0e9}.review button:disabled{opacity:.45}.review .apply{background:#86ebef;color:#102024}.review article{display:block;padding:14px 0;border-top:1px solid #373843}
</style>

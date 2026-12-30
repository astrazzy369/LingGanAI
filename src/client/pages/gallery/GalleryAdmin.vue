<script setup lang="ts">
import {computed,ref,onMounted,onUnmounted,watch} from 'vue'
import {api} from '../../services/auth'
import {useAuthStore} from '../../stores/auth'
import {videos} from '../../../../commerce-lab/video-profiles.mjs'
import {isImage,diagnostics,fixedImage,mediaSource,videoSettings,type GalleryDetail,type GalleryItem,type GalleryDoc} from '../../../../shared/gallery'
const auth=useAuthStore(),path='/admin/gallery'
const statuses={live:'已上架',hidden:'已下架',draft:'草稿',archived:'已归档'}
const rows=ref<GalleryItem[]>([]),selected=ref<string[]>([]),status=ref(''),search=ref(''),category=ref('')
const current=ref<GalleryDetail>(),history=ref<{revision:number;editor:string;created:number}[]>([])
const index=ref(0),busy=ref(false),notice=ref(''),raw=ref(''),preview=ref('')
const kinds={image:'图片',video:'视频',text:'文本',audio:'音频'}
const addKind=ref<keyof typeof kinds>('image'),source=ref(-1)
const node=computed(()=>current.value?.doc.nodes[index.value])
const h3Sections=[
 ['subject_definitions','主体与参考素材',4],['summary','镜头摘要',3],['retention_analysis','保留与变化',5],
 ['detailed_description','分镜与动作',12],['overall_soundscape','现场声音',3],['non_diegetic_music','配乐',2]
] as const
// Keep the structured fields editable while a section is temporarily empty.
// Preserve any extra attributes when updating the complete JSON.
const h3Fields=computed<Record<string,string>|null>(()=>{
 try{
  const data=JSON.parse(node.value?.h3Script||'')
  if(h3Sections.every(([key])=>typeof data?.[key]==='string'))return data
 }catch{}
 return null
})
function setSection(key:string,event:Event){
 if(node.value&&h3Fields.value)node.value.h3Script=JSON.stringify({...h3Fields.value,[key]:(event.target as HTMLTextAreaElement).value},null,2)
}
const doc=computed(()=>current.value?.doc)
const filterNode=ref(''),onlyErrors=ref(false)
const report=computed(()=>doc.value?diagnostics(doc.value).blocked:[])
const statusOf=(i:number)=>{
 const d=doc.value!,n=d.nodes[i]
 if(report.value[i])return report.value[i]
 if(n.placeholder)return '空位 · 不执行'
 if(n.reviewedText)return '沿用原片分析'
 if(fixedImage(d,i))return '沿用成品 · 原连线或描述不全'
 if(mediaSource(d,i)||n.k==='image'&&!n.txt&&!d.edges.some(e=>e[1]===i))return '素材'
 if(n.k==='video')return videos[videoSettings(d,i).model]?.label
 return n.adaptation?'已适配':'正常'
}
const choices=computed(()=>doc.value?.nodes.map((n,i)=>({i,n,state:statusOf(i)})).filter(({n,i,state})=>
 (!onlyErrors.value||report.value[i])&&[i+1,n.t,kinds[n.k],n.txt,n.content,n.h3Script,n.adaptation,state].join(' ').toLowerCase().includes(filterNode.value.trim().toLowerCase())))
const downstream=computed(()=>doc.value?.edges.filter(([a])=>a===index.value).map(([,b])=>b)||[])
const file=computed(()=>node.value&&doc.value?.media[node.value.mi])
function moveInput(i:number){
 const links=upstream.value,edges=doc.value?.edges
 if(!edges||i<=0)return
 const before=links[i-1].i,next=links[i].i
 const saved=edges[before]
 edges[before]=edges[next]
 edges[next]=saved
}
function setVideoParam(key:string,e:Event){
 const n=node.value
 if(!n)return
 const params=n.settings.params??={}
 params[key]=(e.target as HTMLInputElement).value
}
const filtered=computed(()=>rows.value.filter(t=>(!status.value||t.status===status.value)&&(!category.value||t.category===category.value)&&t.title.toLowerCase().includes(search.value.trim().toLowerCase())))
const categories=computed(()=>[...new Set(rows.value.map(t=>t.category))])
const media=(f:string)=>'/api/v1/admin/gallery?file='+f
const post=<T,>(body:unknown,q='')=>api<T>(path+q,{method:'POST',csrf:auth.csrfToken,body})
async function run(fn:()=>Promise<void>){
 if(busy.value)return
 busy.value=true;notice.value=''
 try{await fn()}catch(e){notice.value=(e as Error).message}finally{busy.value=false}
}
async function list(){rows.value=await api<GalleryItem[]>(path);selected.value=[]}
onMounted(()=>run(list))
function show(t:GalleryDetail){
 filterNode.value='';onlyErrors.value=false;current.value=t;index.value=0;source.value=-1;preview.value=t.cover;raw.value=''
}
function edit(id:string){
 run(async()=>{
  if(!id){
   history.value=[]
   show({title:'',category:categories.value[0]||'',description:'',price:0,revision:0,rank:0,featured:0,status:'draft',id:'',cover:'',doc:{nodes:[{k:'image',x:0,y:0,w:300,h:300,settings:{},t:'图片',txt:'',content:'',mi:-1,original:-1}],media:[],edges:[],notes:[]},issues:[]} as unknown as GalleryDetail)
   return
  }
  const url=path+'?id='+id
  history.value=await api(url+'&history=1')
  show(await api(url))
 })
}
function restore(rev:number){
 run(async()=>{
  const t=current.value!
  const old=await api<GalleryDetail>(path+'?id='+t.id+'&revision='+rev)
  show({...old,revision:t.revision})
  notice.value='已载入版本 '+rev+'，请核对内容和上架状态，保存后才会生效。'
 })
}
function duplicate(){
 const t=current.value!
 show({...t,id:'',title:t.title+' 副本',revision:0,status:'draft',featured:0})
 history.value=[]
}
watch(index,()=>{source.value=-1})
function appendNode(){
 const d=doc.value!,k=addKind.value
 d.nodes.push({k,t:kinds[k],settings:{},x:node.value!.x+520,y:node.value!.y,w:310,h:300,txt:'',content:'',mi:-1,original:-1})
 index.value=d.nodes.length-1
}
function removeNode(){
 const d=doc.value!,i=index.value
 if(d.nodes.length<=1)return
 d.nodes.splice(i,1)
 d.edges=d.edges.filter(([a,b])=>a!==i&&b!==i).map(([a,b])=>[a>i?a-1:a,b>i?b-1:b])
 index.value=Math.max(0,i-1);source.value=-1
}
function removeMedia(){
 const d=doc.value!,i=d.media.indexOf(preview.value)
 if(i<0||preview.value===current.value?.cover)return
 if(d.nodes.some(n=>n.mi===i||n.original===i)){notice.value='这份素材仍有节点引用，请先替换节点素材或原始素材。';return}
 for(const n of d.nodes){
  if(n.mi>i)n.mi--
  if(n.original>i)n.original--
 }
 d.media.splice(i,1);preview.value=current.value!.cover
}
const upstream=computed(()=>doc.value?.edges.map(([a,b],i)=>({a,b,i})).filter(e=>e.b===index.value)||[])
function connect(){
 const a=source.value,b=index.value
 if(a<0||a===b||upstream.value.some(e=>e.a===a))return
 doc.value!.edges.push([a,b]);source.value=-1
}
function applyJson(){
 const value=JSON.parse(raw.value) as GalleryDoc
 if(!Array.isArray(value?.nodes)||!value.nodes.length||value.edges?.some(e=>!Array.isArray(e)||!value.nodes[e[0]]||!value.nodes[e[1]])||value.notes?.some(n=>!n)||value.media?.some(m=>typeof m!=='string')||!Array.isArray(value.media)||!Array.isArray(value.edges)||!Array.isArray(value.notes)||value.nodes.some(n=>!n?.settings||typeof n.txt!=='string'||typeof n.content!=='string'||!(n.k in kinds)))throw Error('请检查节点、连线、素材和便签')
 current.value!.doc=value;index.value=0;raw.value=''
}
function save(){run(async()=>{
 if(raw.value)applyJson()
 const result=await post<{revision:number}>({action:'save',item:current.value})
 current.value=undefined;await list();notice.value='已保存版本 '+result.revision
})}
function batch(next:string){run(async()=>{
 const group=rows.value.filter(t=>selected.value.includes(t.id)).map(({id,revision})=>({id,revision}))
 const n=await post<number>({action:'batch',rows:group,status:next})
 await list();notice.value='已更新 '+n+' 份'+(n!==group.length?'，其余有版本变化，请刷新核对':'')
})}
type ProcessRow={file:string;state:'ready'|'pending'|'running'|'failed';attempts:number;compressed:number;bytes:number;error:string}
const processing=ref<ProcessRow[]>([]),problem=ref(''),inspect=ref(false)
const states={ready:'已就绪',pending:'排队中',running:'处理中',failed:'处理失败'}
const outstanding=computed(()=>processing.value.filter(r=>r.state!=='ready'))
const mb=(n:number)=>(n/1e6).toFixed(2)+' MB'
const currentJob=computed(()=>processing.value.find(r=>r.file===preview.value))
let timer:ReturnType<typeof setTimeout>|undefined,disposed=false
async function progress(){
 clearTimeout(timer)
 try{
  processing.value=await api<ProcessRow[]>(path+'?processing=1')
  problem.value=''
 }catch{problem.value='暂时无法读取预览进度'}
 if(!disposed&&outstanding.value.some(r=>r.state!=='failed'))timer=setTimeout(progress,6000)
}
function retryPreview(file:string){
 run(async()=>{await post({action:'retryPreview',file});await progress()})
}
onMounted(progress)
onUnmounted(()=>{disposed=true;clearTimeout(timer)})
function upload(event:Event){
 const el=event.target as HTMLInputElement,f=el.files?.[0];el.value=''
 if(!f)return
 run(async()=>{
  if(f.size>20*1024*1024)throw Error('请上传 20 MB 以内的素材')
  const data=await new Promise<string>((resolve,reject)=>{const r=new FileReader();r.onload=()=>resolve(String(r.result).split(',')[1]);r.onerror=reject;r.readAsDataURL(f)})
  const hash=await post<string>({action:'upload',data,name:f.name},'?upload=1')
  const t=current.value!
  if(!t.doc.media.includes(hash))t.doc.media.push(hash)
  if(!t.cover&&isImage(hash))t.cover=hash
  preview.value=hash
  await progress()
 })
}
</script>
<template>
<section class="ga">
 <header><h2>探索画廊 <small>{{current?'模板编辑':rows.length+' 份模板'}}</small></h2>
 <template v-if="current"><button @click="current=undefined;notice=''" :disabled="busy">返回列表</button><button @click="duplicate" v-if="current.id&&!raw">另存为副本</button><button class="gaMain" :disabled="busy" @click="save">保存模板</button></template>
 <button v-else class="gaMain" @click="edit('')">＋ 新增模板</button></header>
 <div class="tools">
  <button @click="inspect=!inspect;progress()">素材预览 · 已就绪 {{processing.length-outstanding.length}} / {{processing.length}} {{inspect?'收起':'查看进度'}}</button>
  <small v-if="problem">{{problem}}</small>
  <small v-else-if="current&&currentJob">当前素材 · {{states[currentJob.state]}}　原件 {{mb(currentJob.bytes)}} · 预览 {{mb(currentJob.compressed)}}</small>
 </div>
 <div v-if="inspect" class="processList">
  <div v-for="r in processing" :key="r.file" class="tools">
   <code :title="r.file">{{r.file.slice(0,12)}}.{{r.file.split('.')[1]}}</code>
   <span>{{states[r.state]}} · {{mb(r.bytes)}} → {{mb(r.compressed)}} {{r.error}}</span>
   <button v-if="r.state==='failed'||r.state==='pending'" :disabled="busy" @click="retryPreview(r.file)">重新处理</button>
  </div>
 </div>
 <p v-if="notice||busy"  role="status">{{busy?'正在处理…':notice}}</p>
 <template v-if="!current">
 <div class="tools"><input type="search" v-model="search" placeholder="搜索模板名称"><select v-model="category"><option value="">全部分类</option><option v-for="c in categories" :key="c">{{c}}</option></select>
 <select v-model="status"><option value="">全部状态</option><option v-for="(v,k) in statuses" :key="k" :value="k">{{v}}</option></select>
 <span>已选 {{selected.length}} / {{filtered.length}}</span><button @click="selected=filtered.map(t=>t.id)">选中筛选结果</button><button @click="selected=[]">清空</button>
 <button v-for="(v,k) in statuses" :key="k" :disabled="!selected.length||busy" @click="batch(k)">批量{{v.replace('已','')}}</button></div>
 <div class="table"><table><thead><tr><th></th><th>模板</th><th>分类</th><th>状态</th><th>解锁</th><th>推荐 / 排序</th><th>收藏</th><th>解锁人数</th><th>套用</th><th></th></tr></thead>
 <tbody><tr v-for="t in filtered" :key="t.id"><td><input type="checkbox" v-model="selected" :value="t.id"></td><td><button class="title" @click="edit(t.id)"><img :src="media(t.cover)+'&thumb=1'" loading="lazy">{{t.title}}</button></td><td>{{t.category}}</td><td>{{statuses[t.status]}}</td><td>免费</td><td>{{t.featured}} / {{t.rank}}</td><td>{{t.likes}}</td><td>{{t.opens}}</td><td>{{t.uses}}</td><td><button @click="edit(t.id)">编辑</button></td></tr></tbody></table></div>
 </template>
 <div v-else-if="doc" class="split">
 <fieldset :disabled="busy||!!raw">
 <h3>基本信息</h3>
 <label>模板名称<input maxlength="60" v-model="current.title"></label>
 <label>分类<input list="categories" maxlength="32" v-model="current.category"><datalist id="categories"><option v-for="c in categories" :key="c">{{c}}</option></datalist></label>
 <label>说明<textarea v-model="current.description" rows="3" maxlength="2000"/></label>
 <div class="pair"><label>发布状态<select v-model="current.status"><option v-for="(v,k) in statuses" :key="k" :value="k">{{v}}</option></select></label>
 </div>
 <small>本机模板免费解锁，解锁后可重复使用。</small>
 <div class="pair"><label>轮播优先级，0 为关闭<input type="number" v-model.number="current.featured" min="0"></label><label>列表排序，越大越靠前<input type="number" v-model.number="current.rank" min="0"></label></div>
 <h3>封面与素材</h3>
 <img class="sample" v-if="isImage(preview)" :src="media(preview)"><video class="sample" controls v-else-if="preview.endsWith('mp4')" :src="media(preview)"/><audio v-else-if="preview" controls :src="media(preview)"/>
 <div class="tools"><button :class="{gaMain:preview===m}" v-for="(m,i) in doc.media" :key="m" @click="preview=m">{{i+1}} {{m===current.cover?'封面':m.split('.')[1]}}</button></div>
 <button v-if="isImage(preview)&&preview!==current.cover" @click="current.cover=preview">设为封面</button>
 <button v-if="preview&&preview!==current.cover" @click="removeMedia">移出本模板</button>
 <label>新增素材 · PNG / JPG / MP4 / MP3，最大 20 MB<input type="file" accept="image/png,image/jpeg,audio/mpeg,video/mp4" @change="upload"></label>
 </fieldset>
 <div><fieldset :disabled="busy||!!raw" v-if="node">
 <h3>工作流 · {{doc.nodes.length}} 个节点 · {{doc.edges.length}} 条连线</h3>
 <div class="tools"><select v-model="addKind"><option v-for="(name,key) in kinds" :key="key" :value="key">{{name}}</option></select><button @click="appendNode">＋ 添加节点</button><button :disabled="doc.nodes.length===1" @click="removeNode">移除当前节点</button></div>
 <select v-model="index"><option v-for="(n,i) in doc.nodes" :key="i" :value="i">{{i+1}} · {{kinds[n.k]}} · {{n.t}}</option></select>
 <div class="tools"><input v-model="filterNode" type="search" placeholder="按编号、名称、提示词查找节点"><button :class="{gaMain:onlyErrors}" @click="onlyErrors=!onlyErrors">仅看异常 {{report.filter(Boolean).length}}</button></div>
 <nav class="nodeList" aria-label="工作流节点列表">
  <button v-for="{i,n,state} in choices" :key="i" :aria-current="i===index" @click="index=i"><b>{{i+1}} · {{kinds[n.k]}} · {{n.t}}</b><small :class="{warn:report[i]}">{{state}}</small></button>
  <small v-if="!choices?.length">没有符合条件的节点</small>
 </nav>
 <h3>节点 {{index+1}} · {{node.t}}</h3>
 <p :class="{warn:report[index]}">{{statusOf(index)}}</p>
 <div class="tools" v-if="upstream.length||downstream.length"><button v-for="e in upstream" :key="'a'+e.i" @click="index=e.a">上游 {{e.a+1}} ↖</button><button v-for="b in downstream" :key="'b'+b" @click="index=b">下游 {{b+1}} ↘</button></div>
 <template v-if="file"><img class="sample" v-if="isImage(file)" :src="media(file)" alt="当前节点示例"><video class="sample" v-else-if="file.endsWith('.mp4')" controls preload="metadata" :src="media(file)"/><audio v-else controls :src="media(file)"/></template>
 <label>适配说明<textarea v-model="node.adaptation" rows="2" maxlength="2000"/></label>
 <label v-if="node.k==='text'"><input type="checkbox" v-model="node.reviewedText">使用已核对的原视频分析（示例内容），更换原片后请重新核对</label>
 <label v-if="node.placeholder||node.mi<0&&!node.txt&&!upstream.length&&!downstream.length"><input type="checkbox" v-model="node.placeholder">仅保留空位</label>
 <div class="pair"><label>原稿宽度<input v-model.number="node.w" type="number"></label><label>原稿高度<input v-model.number="node.h" type="number"></label></div>
 <div class="pair"><label>横坐标<input v-model.number="node.x" type="number"></label><label>纵坐标<input v-model.number="node.y" type="number"></label></div>
 <div class="tools"><select v-model="source"><option :value="-1">选择上游节点</option><template v-for="(n,i) in doc.nodes" :key="i"><option v-if="i!==index&&!upstream.some(e=>e.a===i)" :value="i">{{i+1}} · {{n.t}}</option></template></select><button :disabled="source<0" @click="connect">连接到当前节点</button></div>
 <div class="tools" v-if="upstream.length"><template v-for="(e,j) in upstream" :key="e.i"><button v-if="j" @click="moveInput(j)" title="向前移动一位">← 前移</button><button @click="doc.edges.splice(e.i,1)">{{j+1}} · 上游 {{e.a+1}} · {{doc.nodes[e.a].t}} ×</button></template></div>
 <button v-if="node.orderConflict" @click="delete node.orderConflict">已核对参考图顺序，确认使用当前顺序</button>
 <template v-if="node.k==='video'">
  <small>视频模板保存画面规格与动作要求，使用时按个人视频模型检查兼容性。</small>
  <label>离线视频规格<select v-model="node.settings.model"><option :value="undefined">自动匹配</option><option v-for="(v,k) in videos" :key="k" :value="k">{{v.label}} · {{v.min}}–{{v.max}} 秒 · {{v.resolutions.join(' / ')}}</option></select></label>
  <label>视频时长（秒）<input type="number" min="4" max="45" :value="node.settings.params?.duration" @input="setVideoParam('duration',$event)"></label>
 </template>
 <template v-if="node.k==='image'||node.k==='video'">
  <div class="pair"><label>清晰度<input placeholder="如 720p 或 1K" :value="node.settings.params?.resolution" @input="setVideoParam('resolution',$event)"></label><label>画幅<input placeholder="9:16" :value="node.settings.params?.ratio" @input="setVideoParam('ratio',$event)"></label></div>
 </template>
 <small v-if="node.k==='image'">1K 对应标准档，2K 和 4K 对应高清档。实际尺寸以画布模型为准。</small>
 <label>节点名称<input v-model="node.t"></label>
 <label>完整提示词 / 文本<textarea v-model="node.txt" rows="7"/></label>
 <fieldset v-if="node.k==='video'" class="h3-editor">
  <legend>MiniMax H3 英文执行稿 · 文戏 / 武戏</legend>
  <small>H3 规格使用英文稿，其他规格保留上方原稿。修改中文、时长或素材顺序后，请同步核对分镜及素材编号。</small>
  <template v-if="h3Fields">
   <label v-for="[key,title,lines] in h3Sections" :key="key">{{title}}
    <textarea :value="h3Fields[key]" :rows="lines" @input="setSection(key,$event)"/>
   </label>
  </template>
  <details :open="!h3Fields">
   <summary>完整执行稿 · JSON / 英文描述</summary>
   <textarea aria-label="完整英文执行稿" v-model="node.h3Script" rows="12" maxlength="16000" placeholder="可填写六段式参考生成 JSON 或英文描述"/>
  </details>
  <small :class="{warn:(node.h3Script?.length||0)>16000}">{{node.h3Script?.length||0}} / 16000 字符</small>
 </fieldset>
 <label>示例内容<textarea v-model="node.content" rows="3"/></label>
 <label v-if="node.k!=='text'">节点素材<select v-model="node.mi"><option :value="-1">无</option><option v-for="(m,i) in doc.media" :key="i" :value="i">{{i+1}} · {{m.split('.')[1]}}</option></select></label>
 <label v-if="node.k!=='text'">原始素材<select v-model="node.original"><option :value="-1">无</option><option v-for="(m,i) in doc.media" :key="i" :value="i">{{i+1}} · {{m.split('.')[1]}}</option></select></label>
 <details><summary>查看本节点完整参数</summary><pre>{{JSON.stringify(node,null,2)}}</pre><small>可通过下方高级编辑修改完整工作流。</small></details>
 <label>原模型标识<input v-model="node.settings.modelId"></label>
 <button @click="doc.notes.push({x:node.x,y:node.y,text:''})">＋ 添加便签</button>
 <label v-for="(n,i) in doc.notes" :key="i">便签 {{i+1}}<textarea v-model="n.text"/><button @click="doc.notes.splice(i,1)">移除便签</button></label>
 </fieldset>
 <fieldset><h3>高级编辑</h3>
 <small>完整 JSON 包含节点、模型参数、位置、素材、连线和便签。节点与素材索引从 0 开始。</small>
 <button v-if="!raw" @click="raw=JSON.stringify(doc,null,2)">编辑完整工作流</button>
 <template v-else><textarea v-model="raw" rows="18"/><button @click="run(async()=>applyJson())">应用到表单</button><button @click="raw=''">放弃 JSON 修改</button></template>
 </fieldset>
 <fieldset v-if="history.length" :disabled="busy||!!raw"><h3>版本历史</h3><div v-for="r in history" :key="r.revision" class="tools"><span>V{{r.revision}} · {{new Date(r.created).toLocaleString()}} · {{r.editor}}</span><button @click="restore(r.revision)">载入此版</button></div></fieldset>
 </div>
 </div>
</section>
</template>
<style scoped>
.ga{max-width:1600px;margin:auto;padding:20px;color:var(--text,#e6edf5)}
header,.tools,.title{display:flex;align-items:center;gap:10px;flex-wrap:wrap}header{margin-bottom:12px}header h2{margin-right:auto}.tools,fieldset>*{margin-bottom:14px}
button,select,input,textarea,fieldset{color:inherit;background:#1e222b;border:1px solid #ffffff24;border-radius:9px;padding:10px;max-width:100%}button{cursor:pointer}button:hover,.ga p{color:#76e4f7}button:disabled{opacity:.5;cursor:default}button.gaMain{color:#091822;background:#82e6f9;font-weight:bold}
.table{overflow:auto}table{border-collapse:collapse;width:100%;white-space:nowrap}th,td{padding:10px;text-align:left;border-bottom:1px solid #ffffff15}.title{background:none;border:0;text-align:left;white-space:normal;flex-wrap:nowrap;min-width:190px;padding:0}.title img{width:48px;height:56px;object-fit:cover;border-radius:6px}
.split,.pair{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:16px}fieldset{padding:20px;min-width:0;background:#161a21;margin:0 0 14px}label{display:grid;gap:7px;min-width:0}label>*,textarea,fieldset>select{width:100%;min-width:0}small{display:block;font-weight:400;font-size:14px;opacity:.8}.sample{width:100%;height:250px;object-fit:contain;background:#0b0d12;border-radius:12px}
.nodeList{display:grid;gap:6px;max-height:200px;overflow:auto;grid-template-columns:repeat(auto-fit,minmax(170px,1fr))}
.ga .nodeList button{display:grid;gap:4px;text-align:left;min-width:0;height:auto;padding:9px;white-space:normal;overflow-wrap:anywhere}
.ga .nodeList button[aria-current=true]{border-color:#7de5f7;background:#19323a}
.ga .warn{color:#ffbd76}.ga pre{white-space:pre-wrap;overflow-wrap:anywhere;max-height:340px;overflow:auto}
.h3-editor summary{cursor:pointer;color:#82e6f9;margin-bottom:10px}
.h3-editor textarea{line-height:1.6;resize:vertical}
.ga input[type=checkbox]{width:auto}
.processList{max-height:300px;overflow:auto;padding:10px;background:#131416;border-radius:12px}
@media(max-width:950px){.split{grid-template-columns:1fr}.ga{padding:8px}}
</style>

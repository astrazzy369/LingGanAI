<script setup>
import DeliveryBadge from '../../src/client/components/DeliveryBadge.vue'
import {confirmAction} from '../../src/client/services/decision'
import CanvasDots from './CanvasDots.vue'
import {VueFlow,MarkerType,Position,Handle,useVueFlow} from '@vue-flow/core'
import '@vue-flow/core/dist/style.css'
import '@vue-flow/core/dist/theme-default.css'
import {projectIds,kind,derived,titleOf,active,renderedPhotos,sourceLimit} from '../core.mjs'
import {ref,computed,watch,nextTick} from 'vue'
import {ArrowLeft,ZoomIn,ZoomOut,Scan,Undo2,Redo2,Workflow,Search,Copy,Trash2,Unlink,RefreshCw,Layers} from 'lucide-vue-next'
const props=defineProps(['project','persist','disabled'])
const p=computed(()=>props.project)
const emit=defineEmits(['back','open','update','branch','edit','history','delivery','node','freeze','market','redo'])
const panel=ref(''),flowName=ref(''),category=ref('电商上新'),choice=ref([]),cover=ref(''),image=ref(1),nodeType=ref('poster')
const outputIds=computed(()=>slots.value.filter(k=>kind(k)!=='image'&&active(p.value,k)&&!links.value[k]))
function freeze(){
 flowName.value='';cover.value='';choice.value=outputIds.value.filter(k=>p.value.order.includes(k))
 panel.value='freeze'
}
function add(){
 image.value=kind(selected.value)==='image'?Number(selected.value.split('-')[1]):choices.value[0]
 panel.value='add'
}
const nodes=ref([]),selected=ref('product'),search=ref(''),undoStack=ref([]),redoStack=ref([]),message=ref(''),pending=ref([]),socket=ref(0)
const {zoomIn,zoomOut,fitView,setCenter,viewport,dimensions}=useVueFlow()
const mini=computed(()=>{
 const x=nodes.value.map(n=>n.position.x),y=nodes.value.map(n=>n.position.y)
 const {zoom,x:dx,y:dy}=viewport.value
 const w=dimensions.value.width/zoom,h=dimensions.value.height/zoom
 return {box:[Math.min(...x)-38,Math.min(...y)-38,Math.max(...x)-Math.min(...x)+279,Math.max(...y)-Math.min(...y)+156].join(' '),x:-dx/zoom,y:-dy/zoom,w,h}
})
function navigate(e){
 const pt=new DOMPoint(e.clientX,e.clientY).matrixTransform(e.currentTarget.getScreenCTM().inverse())
 setCenter(pt.x,pt.y,{zoom:viewport.value.zoom,duration:180})
}
const links=ref({}),baseline=ref('')
const busy=computed(()=>props.disabled||!!p.value.running)
const slots=computed(()=>projectIds(p.value))
const value=computed(()=>active(p.value,selected.value))
const choices=computed(()=>Array.from({length:sourceLimit(p.value)},(_,i)=>i+1).filter(n=>!p.value.config.counts[0]||active(p.value,'image-'+n)?.file))
const inputOf=id=>links.value[id]||renderedPhotos(p.value,id)
const name=id=>id==='product'?p.value.config.name:id==='delivery'?'交付清单':titleOf(id)
const shown=id=>{
 const v=active(p.value,id)
 if(id==='product')return p.value.config.sources[0]?'/api/v1/commerce/file/'+p.value.config.sources[0]:'/api/v1/commerce/assets/demo0.jpg'
 return v?.file?'/api/v1/commerce/file/'+(v.cover||v.file):''
}
const downstream=id=>slots.value.filter(k=>derived(k)&&inputOf(k).some(n=>n&&'image-'+n===id))
const changed=id=>derived(id)&&!!active(p.value,id)&&(!!links.value[id]||Object.entries(active(p.value,id).refs||{}).some(([k,f])=>active(p.value,k)?.file!==f))
const affected=computed(()=>slots.value.filter(changed))
const valid=id=>inputOf(id).every(Boolean)
const current=computed(()=>nodes.value.find(n=>n.id===selected.value))
const preview=computed(()=>shown(selected.value))
const currentTitle=computed(()=>name(selected.value))
const edges=computed(()=>{
 const rows=[]
 function link(a,b,j){
   const focus=a===selected.value||b===selected.value
   const color=focus?'#b01c43':'#c5beda'
   rows.push({id:a+'-'+b+'-'+j,source:a,target:b,markerEnd:MarkerType.ArrowClosed,style:{stroke:color,strokeWidth:focus?2:1.3,opacity:focus?1:.72},animated:focus&&changed(b)})
 }
 for(const id of slots.value){
   if(!derived(id)||!p.value.config.counts[0])link('product',id,0)
   else [...new Set(inputOf(id))].forEach((n,i)=>{if(n)link('image-'+n,id,i)})
   if(p.value.order.includes(id)&&[id,'delivery'].includes(selected.value))link(id,'delivery',0)
 }
 return rows
})
function arrange(useSaved=false){
 const cols=[['product'],slots.value.filter(id=>kind(id)==='image'),slots.value.filter(id=>kind(id)==='detail'),slots.value.filter(id=>!['image','detail'].includes(kind(id))),['delivery']]
 const depth=Math.max(...cols.map(c=>c.length))
 nodes.value=cols.flatMap((col,i)=>col.map((id,j)=>({
   id,type:'asset',data:{key:id},position:useSaved&&p.value.graph?.[id]?{...p.value.graph[id]}:{x:i*267,y:107*(j+(depth-col.length)/2)}
 })))
}
function state(){
 return JSON.stringify({layout:Object.fromEntries(nodes.value.map(n=>[n.id,{x:Math.round(n.position.x),y:Math.round(n.position.y)}])),wiring:links.value})
}
function restore(raw){
 const data=JSON.parse(raw)
 for(const node of nodes.value)node.position=data.layout[node.id]
 links.value=data.wiring
 pending.value=affected.value.filter(valid)
}
function init(){
 arrange(true);links.value=JSON.parse(JSON.stringify(p.value.wiring||{}))
 undoStack.value=[];redoStack.value=[];baseline.value=state()
 pending.value=affected.value.filter(valid)
 if(!nodes.value.some(n=>n.id===selected.value))select('product')
}
init()
watch(()=>slots.value.join(','),(_,old)=>{
 init()
 const added=slots.value.find(id=>p.value.branches?.[id]&&!old.split(',').includes(id))
 if(added)select(added)
 nextTick(fit)
})
watch(()=>p.value.running,(now,old)=>{if(old&&!now){init();message.value=''} })
watch(()=>slots.value.map(id=>p.value.slots[id]?.current).join(','),()=>{
 if(!p.value.running){links.value=JSON.parse(JSON.stringify(p.value.wiring||{}));pending.value=affected.value.filter(valid);baseline.value=state();undoStack.value=[];redoStack.value=[]}
})
function select(id){selected.value=id;socket.value=0;message.value=''}
function focus(id){
 select(id);const pos=current.value?.position
 if(pos)setCenter(pos.x+103,pos.y+39,{zoom:1,duration:220})
}
function locate(){
 const word=search.value.trim().toLowerCase()
 const id=nodes.value.find(n=>(name(n.id)+(n.id==='product'?p.value.config.sku:'')).toLowerCase().includes(word))?.id
 if(id)focus(id);else message.value='没有找到对应节点'
}
function fit(){fitView({padding:.045,duration:180})}
async function commit(history=true){
 const raw=state()
 if(raw===baseline.value)return true
 if(busy.value)return false
 try{
   await props.persist(JSON.parse(raw))
   if(history){undoStack.value.push(baseline.value);if(undoStack.value.length>40)undoStack.value.shift();redoStack.value=[]}
   baseline.value=raw;message.value='变更已保存，成品保持原版'
   return true
 }catch(e){restore(baseline.value);message.value=e.message;return false}
}
async function travel(from,to){
 if(!from.length||busy.value)return
 const original=baseline.value
 restore(from[from.length-1])
 if(await commit(false)){from.pop();to.push(original)}
}
function wire(id,position,n){
 if(busy.value)return
 if(!derived(id)||!active(p.value,id)||!p.value.config.counts[0]){
   message.value='请从已采用的主图连接到已完成的详情、海报、实况或视频。';return
 }
 const photos=[...inputOf(id)]
 if(position<0||position>=photos.length)return
 photos[position]=n
 const original=renderedPhotos(p.value,id)
 if(photos.every((v,j)=>v===original[j]))delete links.value[id]
 else links.value[id]=photos
 pending.value=affected.value.filter(valid)
 commit()
}
function connect({source,target}){
 if(kind(source)!=='image'||!active(p.value,source)){message.value='从主图右侧连接点开始拖动';return}
 if(selected.value!==target)select(target)
 wire(target,socket.value,Number(source.split('-')[1]))
}
function clear(id){delete links.value[id];pending.value=pending.value.filter(x=>changed(x));commit()}
async function branch(remove=false){
 const id=selected.value
 if(remove&&!await confirmAction('删除画布副本？','删除「'+name(id)+'」？此副本将从本项目和待交付清单移除，已保存的交付版本不受影响。','删除副本','danger'))return
 emit('branch',id,remove)
}
function open(id){
 if(id==='delivery')emit('delivery')
 else if(active(p.value,id))emit('open',id)
}
function update(list){
 const accepted=list.filter(id=>changed(id)&&valid(id))
 if(accepted.length)emit('update',accepted)
}
function reset(){arrange();commit();nextTick(fit)}
</script>
<template>
<section class="board">
 <div class="boardTop">
  <button @click="emit('back')"><ArrowLeft/>快速创作</button>
  <div class="finder"><Search/><input v-model="search" placeholder="查找节点或款号" @keydown.enter="locate"></div>
  <button title="撤销布局或连线" :disabled="busy||!undoStack.length" @click="travel(undoStack,redoStack)"><Undo2/></button>
  <button title="恢复布局或连线" :disabled="busy||!redoStack.length" @click="travel(redoStack,undoStack)"><Redo2/></button>
  <button @click="add" :disabled="busy||p.state==='draft'">＋ 添加节点</button>
  <button @click="freeze" :disabled="busy||!outputIds.length">保存工作流</button>
  <button @click="emit('market')" :disabled="busy">技能市场</button>
  <button @click="reset" :disabled="busy"><Workflow/>自动整理</button>
  <small>{{p.running?'本机处理中…':disabled?'保存中…':message||'布局和连线自动保存'}}</small>
  <button class="primary" @click="emit('delivery')" :disabled="busy||!p.order.length">交付清单 · {{p.order.length}}</button>
 </div>
 <div class="desk">
  <CanvasDots :viewport="viewport"/>
 <VueFlow v-model:nodes="nodes" :edges="edges" :nodes-draggable="!busy" :nodes-connectable="!busy" :min-zoom="0.12" :selection-key-code="'Shift'" :delete-key-code="null"
   @nodes-initialized="fit" @connect="connect" @node-click="e=>select(e.node.id)" @node-double-click="e=>open(e.node.id)" @node-drag-stop="()=>commit()" @node-context-menu="e=>{e.event.preventDefault();select(e.node.id)}">
   <template #node-asset="{id}">
    <div class="assetNode" :class="{picked:selected===id,changed:changed(id)}">
     <Handle v-if="id!=='product'" type="target" :position="Position.Left" :connectable="derived(id)"/>
     <DeliveryBadge v-if="active(p,id)?.file&&!active(p,id).durations" canvas mini :image="active(p,id).file"/>
     <img loading="lazy" decoding="async" v-if="shown(id)" :src="shown(id)" draggable="false" alt=""><span v-else class="assetIcon"><Layers/></span>
     <div><b>{{name(id)}}</b><small v-if="id==='product'">{{p.config.sku}}</small>
      <small v-else-if="id==='delivery'">已选 {{p.order.length}} 项</small>
      <small v-else>{{active(p,id)?'V'+(p.slots[id].current+1):'待制作'}}{{changed(id)?(valid(id)?' · 待更新':' · 缺少输入'):p.branches?.[id]?' · 独立副本':''}}</small></div>
     <Handle v-if="id!=='delivery'" type="source" :position="Position.Right" :connectable="kind(id)==='image'"/>
    </div>
   </template>
 </VueFlow>
 <svg class="mini" :viewBox="mini.box" aria-label="缩略导航，点击定位" @click="navigate">
   <rect v-for="n in nodes" :key="n.id" :x="n.position.x" :y="n.position.y" width="203" height="80" rx="14" :fill="n.id===selected?'#c62046':changed(n.id)?'#df9746':'#c4bada'"/>
   <rect :x="mini.x" :y="mini.y" :width="mini.w" :height="mini.h" fill="#8071ac0f" stroke="#8169b3" stroke-width="10"/>
 </svg>
 <div class="navTools"><button aria-label="缩小" @click="zoomOut()"><ZoomOut/></button><button @click="fit"><Scan/>适应画布</button><button aria-label="放大" @click="zoomIn()"><ZoomIn/></button><button @click="focus(selected)">定位所选</button></div>
 </div>
 <aside class="inspector" v-if="panel">
  <div class="bar"><h2>{{panel==='add'?'添加节点':'保存工作流'}}</h2><button @click="panel=''">返回</button></div>
  <template v-if="panel==='add'">
   <select v-model="nodeType" aria-label="节点类型"><option value="poster">宣传海报</option><option value="detail">详情页</option><option value="note">笔记文案</option><option value="movie">宣传视频</option><option value="live">实况样片</option></select>
   <select v-if="nodeType!=='note'" v-model.number="image" aria-label="连接图片"><option v-for="n in choices" :value="n">{{p.config.counts[0]?'主图':'实拍'}} {{n}}</option></select>
   <small>根据本款资料本地制作。视频从所选图片开始，最多取四张。成品独立保存，默认不加入交付。</small>
   <button :disabled="busy||nodeType!=='note'&&!image" class="primary" @click="panel='';emit('node',{type:nodeType,photo:image})">连接并制作</button>
  </template>
  <template v-else>
   <input placeholder="工作流名称" maxlength="36" v-model="flowName">
   <select v-model="category"><option v-for="s in ['电商上新','商品详情','种草分享','短视频','促销活动']">{{s}}</option></select>
   <div class="bar"><b>输出节点 · {{choice.length}}</b><button class="link" @click="choice=choice.length?[]:[...outputIds]">{{choice.length?'清空':'全选'}}</button></div>
   <label v-for="k in outputIds" class="row"><input type="checkbox" v-model="choice" :value="k">{{name(k)}}</label>
   <select v-model="cover" aria-label="画廊展示封面"><option value="">不附带封面</option><option v-for="k in choice.filter(k=>kind(k)!=='note')" :value="k">{{name(k)}} · 作为封面</option></select>
   <small>默认仅自己可见。可在技能市场主动共享。使用时从目标项目重新取图和商品文字，不继承云端任务、品牌或自带音乐。</small>
   <button class="primary" :disabled="busy||!choice.length||!flowName.trim()" @click="emit('freeze',{name:flowName,category,keys:choice,cover:choice.includes(cover)?cover:''});panel=''">保存到技能市场</button>
  </template>
 </aside>
 <aside v-else class="inspector">
 <button v-if="!value&&p.branches?.[selected]?.step" :disabled="busy" @click="emit('node',{retry:selected})">重新制作此节点</button>
 <div class="bar"><h2>{{currentTitle}}</h2><small v-if="value">V{{p.slots[selected].current+1}}</small></div>
 <video preload="none" v-if="value?.durations" :src="'/api/v1/commerce/file/'+value.file" :poster="preview" controls playsinline></video>
 <img loading="lazy" decoding="async" v-else-if="preview" :src="preview" alt="节点预览">
 <p v-if="value?.note">{{value.note.title}}<br>{{value.note.body}}</p>
 <template v-if="selected==='product'">
   <b>{{p.config.sku}}</b><p>{{p.config.facts}}</p>
   <div class="grey">从主图右侧拖线到详情、海报或动态节点。先保存连接，勾选后才更新成品。</div>
 </template>
 <div v-if="selected==='delivery'"><p>交付清单按选中顺序冻结版本。</p><button class="w" @click="open(selected)" :disabled="busy">核对交付清单</button></div>
 <template v-if="value">
  <div class="row"><button @click="open(selected)">查看成品</button><button @click="emit('history',selected)" :disabled="busy">版本记录</button></div>
  <div class="row" v-if="kind(selected)==='note'"><button @click="branch()" :disabled="busy">复制分支</button><button v-if="p.branches?.[selected]" @click="branch(true)" :disabled="busy">删除副本</button></div>
  <template v-if="derived(selected)">
   <div class="bar"><b>输入图片</b><button v-if="links[selected]" class="link ink" @click="clear(selected)" :disabled="busy">恢复原连接</button></div>
   <div v-for="(photo,i) in inputOf(selected)" class="wire" :class="{chosen:socket===i}" @click="socket=i">
    <span>{{kind(selected)==='movie'?'镜头 '+(i+1):'底图'}}</span>
    <select :value="photo||''" :disabled="busy||!p.config.counts[0]" @change="wire(selected,i,Number($event.target.value)||null)">
     <option value="">未连接</option><option v-for="n in choices" :value="n">{{p.config.counts[0]?'主图':'实拍'}} {{n}}</option>
    </select>
    <button class="link" title="断开连接" :disabled="busy||!p.config.counts[0]" @click="wire(selected,i,null)"><Unlink/></button>
   </div>
   <small v-if="links[selected]">{{valid(selected)?'新连接已保存，更新后生成新版本。':'已断开，旧成品保留。请补齐图片。'}}</small>
   <button v-if="changed(selected)" class="w" @click="update([selected])" :disabled="busy||!valid(selected)">只更新此项</button>
   <div class="row"><button @click="branch()" :disabled="busy"><Copy/>复制分支</button>
   <button v-if="p.branches?.[selected]" @click="branch(true)" :disabled="busy"><Trash2/>删除副本</button></div>
  </template>
  <button class="w" v-if="kind(selected)!=='image'" @click="emit('edit',selected)" :disabled="busy||!!links[selected]">{{kind(selected)==='movie'?'编辑分镜':'编辑成品'}}</button>
 </template>
 <template v-if="kind(selected)==='image'">
  <button v-if="value" class="w" :disabled="busy" @click="emit('redo',selected)"><RefreshCw/>仅重绘这张主图</button>
  <small v-if="value">新图保留为候选版本，采用后再选择要更新的关联成品。</small>
  <b>关联成品 · {{downstream(selected).length}}</b>
  <button v-for="k in downstream(selected)" class="link" @click="focus(k)">{{name(k)}} {{changed(k)?' · 待更新':''}}</button>
 </template>
 <div class="changes"><div class="bar"><b>待更新 · {{affected.length}}</b><small>本地处理</small></div>
 <p v-if="!affected.length">当前没有待确认的底图变更。</p>
 <label v-for="id in affected"><input type="checkbox" v-model="pending" :value="id" :disabled="!valid(id)">{{name(id)}}{{valid(id)?'':' · 缺图'}}</label>
 <button class="primary w" :disabled="busy||!pending.length" @click="update(pending)"><RefreshCw/>更新勾选项 ({{pending.length}})</button></div>
 </aside>
</section>
</template>
<style scoped>
.board{display:grid;grid-template-columns:minmax(0,1fr) 288px;grid-template-rows:auto minmax(0,1fr);height:100%;min-height:0;overflow:hidden}
.boardTop{grid-column:1/-1;display:flex;align-items:center;gap:8px;padding:12px 16px;border-bottom:1px solid var(--line);flex-wrap:wrap}
.boardTop small{margin-left:auto}.boardTop button,.inspector button{padding:7px 10px;font-size:13px}
.finder,.navTools{display:flex;align-items:center;gap:5px;border:1px solid var(--line);border-radius:9px;padding:0 9px;background:var(--lg-surface)}
.finder input{border:none;width:160px}
.desk{position:relative;min-width:0;min-height:0}
.navTools{position:absolute;bottom:18px;left:18px;padding:5px;z-index:5;box-shadow:0 4px 18px #1513220f}
.navTools button{border:none}
svg.mini{position:absolute;bottom:18px;right:18px;width:138px;height:82px;background:color-mix(in srgb,var(--lg-surface) 96%,transparent);border:1px solid var(--line);border-radius:9px;cursor:crosshair}
@media(max-width:1110px){svg.mini{display:none}}
.assetNode{display:flex;align-items:center;gap:10px;background:var(--lg-surface);width:203px;height:80px;border-radius:12px;border:1px solid var(--lg-line);padding:9px 12px;box-shadow:0 5px 12px #4a395c0a}
.assetNode img,.assetIcon{width:46px;height:58px;border-radius:6px;object-fit:cover;background:var(--lg-raised);color:var(--lg-accent);display:grid;place-items:center}
.assetNode b{display:block;max-width:115px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.assetNode small{margin-top:4px}
.assetNode.changed{border-color:var(--lg-accent)}.assetNode.picked{outline:2px solid var(--red)}
.assetNode :deep(.vue-flow__handle){width:12px;height:12px;background:var(--lg-accent-fill);border:2px solid var(--lg-line)}
.inspector{overflow:auto;border-left:1px solid var(--line);padding:18px;display:flex;flex-direction:column;gap:12px}
.inspector>*{flex:none}.inspector>img,.inspector>video{width:100%;height:182px;object-fit:contain;background:var(--lg-raised);border-radius:10px}
.wire,.changes label{display:flex;align-items:center;gap:8px;margin:3px 0;font-size:13px}
.wire{padding:4px 8px;border-radius:8px}.wire select{flex:1;padding:5px}
.changes{border-top:1px solid var(--line);padding-top:16px}
.changes label{margin-top:10px}.changes button{margin-top:14px}
@media(max-width:900px){.board{grid-template-columns:minmax(0,1fr) 235px}.boardTop small{display:none}}
</style>

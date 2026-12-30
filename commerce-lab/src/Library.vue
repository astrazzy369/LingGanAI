<script setup>
import {confirmAction} from '../../src/client/services/decision'
import {computed,ref,onMounted} from 'vue'
import {ArrowRight,Heart,Search,Layers,Lock,Plus,GalleryVerticalEnd,X,Workflow} from 'lucide-vue-next'
import {labels,active,types} from '../core.mjs'
const props=defineProps(['page','call','presets','projects','current','busy'])
const emit=defineEmits(['builtin','run','board'])
const gallery=computed(()=>props.page===3)
const store=ref({items:[],likes:[]}),query=ref(''),mode=ref('全部'),cat=ref('全部分类'),sort=ref('最新'),working=ref(false),error=ref(''),preview=ref(null)
const eligible=computed(()=>props.projects.filter(p=>p.state!=='draft'&&!p.running&&p.order.length))
const selected=ref((eligible.value.find(p=>p.id===props.current.id)||eligible.value[0])?.id||'')
const target=computed(()=>eligible.value.find(p=>p.id===selected.value))
const builtins=props.presets.map(([name,counts],i)=>({id:'builtin-'+i,name,builtin:true,category:['电商上新','商品详情','商品详情','种草分享','短视频'][i],counts,i,types:counts.flatMap((n,j)=>Array(n).fill(types[j])),uses:0,stars:0}))
const liked=id=>store.value.likes.includes(id)
const list=computed(()=>{
 const rows=[...store.value.items.filter(t=>!gallery.value||t.cover),...builtins]
 return rows.filter(t=>(mode.value==='全部'||(mode.value==='我的收藏'?liked(t.id):mode.value==='我创建的'?t.mine:t.shared))&&(cat.value==='全部分类'||cat.value===t.category)&&(t.name+t.category+t.types.map(k=>labels[k]).join('')).toLowerCase().includes(query.value.trim().toLowerCase())).sort((a,b)=>sort.value==='最多使用'?b.uses-a.uses:sort.value==='最多收藏'?b.stars-a.stars:(b.created||0)-(a.created||0))
})
function cover(t){return t.builtin?'/api/v1/commerce/assets/demo'+t.i+'.jpg':t.cover?'/api/v1/commerce/api/cover/'+t.id:''}
function summary(t){return [...new Set(t.types)].map(k=>labels[k]+' × '+t.types.filter(s=>s===k).length).join(' · ')}
async function manage(t,action,value){
 if(working.value)return
 if(action==='share'&&!await confirmAction(value?'共享工作流？':'撤回共享？',value?'将名称、分类、制作参数'+(t.cover?'及所选成品封面':'')+'共享给灵感AI 中其他有画布权限的账号。确认有权分享以上内容？':'撤回后其他账号无法再查看或复用，已生成的作品不会被删除。',value?'确认共享':'撤回共享','warning'))return
 if(action==='remove'&&!await confirmAction('删除工作流？','同时移除此工作流的共享条目，原项目将保留。','删除工作流','danger'))return
 working.value=true;error.value=''
 try{store.value=await props.call('library',t?{item:t.id,action,value,confirm:true}:undefined)}
 catch(e){error.value=e.message}
 finally{working.value=false}
}
onMounted(()=>manage())
function run(t){
 preview.value=null
 if(t.builtin)emit('builtin',t.counts,t.i)
 else emit('run',target.value,t.id)
}
</script>
<template>
<main class="library market">
 <div class="bar top">
  <div><h2>{{gallery?'从成品找到灵感':'复用制作流程'}}</h2><small>{{gallery?'查看作品封面，选中自己的商品后复用流程':'只迁移图位和制作参数。图片、商品文字、品牌与模型绑定始终使用自己的。'}}</small></div>
  <button v-if="target" @click="emit('board',target.id)"><Plus/>去画布创建</button>
 </div>
 <div class="bar filters"><div class="row"><button v-for="s in ['全部','已共享','我创建的','我的收藏']" @click="mode=s" :class="{chosen:mode===s}">{{s}}</button></div>
 <div class="row"><input v-model="query" placeholder="搜索名称、成品或分类"><select v-model="sort"><option>最新</option><option>最多使用</option><option>最多收藏</option></select></div></div>
 <div class="row filters"><button v-for="s in ['全部分类','电商上新','商品详情','种草分享','短视频','促销活动']" :class="{chosen:cat===s}" @click="cat=s">{{s}}</button></div>
 <div class="bar dest" v-if="eligible.length"><label>套用到　<select v-model="selected"><option v-for="p in eligible" :value="p.id">{{p.config.sku}} · {{p.name}}</option></select></label><small>新增本地节点，不覆盖已有作品。内置套装将新建草稿。</small></div>
 <p v-else>可先用内置套装创建商品，完成主图后再套用工作流。</p>
 <p class="ink" v-if="error">{{error}}</p>
 <div class="cards">
  <article v-for="t in list" :key="t.id">
   <button class="art" @click="preview=t" :aria-label="'查看 '+t.name">
    <img v-if="cover(t)" :src="cover(t)"><Workflow v-else class="symbol"/>
    <span>{{t.category}}</span>
   </button>
   <h3>{{t.name}}</h3>
   <small>{{summary(t)}}</small>
   <div class="bar info"><span>{{t.builtin?'内置套装':t.shared?'已共享':'仅自己'}}</span><span v-if="!t.builtin">{{t.uses}} 次套用 · {{t.stars}} 收藏</span></div>
   <div class="row"><button class="primary" :disabled="busy||working||(!t.builtin&&!target)" @click="run(t)">{{t.builtin?'使用套装':gallery?'一键同款':'使用技能'}}<ArrowRight/></button>
    <button class="icon" aria-label="收藏" :aria-pressed="liked(t.id)" @click="manage(t,'like',!liked(t.id))"><Heart :fill="liked(t.id)?'#c71d35':'none'"/></button></div>
   <div class="bar" v-if="t.mine"><button class="link" @click="manage(t,'share',!t.shared)">{{t.shared?'撤回共享':'共享到市场'}}</button><button class="link" @click="manage(t,'remove')">删除</button></div>
  </article>
 </div>
 <p v-if="!list.length">该筛选暂无结果。可以换一个分类，或在画布保存工作流。</p>
 <div v-if="preview" class="overlay" @click.self="preview=null">
  <div class="dialog stack"><div class="bar"><h2>{{preview.name}}</h2><button @click="preview=null"><X/></button></div>
   <img v-if="cover(preview)" class="large" :src="cover(preview)">
   <p>{{summary(preview)}}</p>
   <small>{{preview.builtin?'创建可编辑的制作草稿。':'按图位对应当前项目主图，缺少的序号按本款可用图顺序循环。视频采用本地运镜，需重新核对字幕和配音。'}}</small>
   <button class="primary" :disabled="busy||(!preview.builtin&&!target)" @click="run(preview)">{{preview.builtin?'使用套装':'用于 '+(target?.config.sku||'所选商品')}}</button>
  </div>
 </div>
</main>
</template>
<style scoped>
.market .top{margin-bottom:20px}.market .filters{margin:10px 0;flex-wrap:wrap;gap:8px}.market .row{flex-wrap:wrap}
.market .dest{background:var(--lg-raised);padding:12px 15px;border-radius:10px;margin-top:18px;flex-wrap:wrap}.dest select{max-width:360px}
.market .art{position:relative;display:grid;place-items:center;border:none;overflow:hidden;padding:0;aspect-ratio:3/4;background:linear-gradient(145deg,var(--lg-tint),var(--lg-tint))}
.art img{width:100%;height:100%;position:absolute;object-fit:cover;transition:.25s}.art:hover img{transform:scale(1.04)}
.art span{position:absolute;top:9px;left:9px;background:color-mix(in srgb,var(--lg-surface) 95%,transparent);padding:4px 9px;border-radius:15px;font-size:12px}
.art .symbol{width:68px;height:68px;color:var(--lg-accent)}.info{font-size:12px;color:var(--lg-secondary)}.large{max-height:55vh;object-fit:contain}
.overlay{position:fixed;inset:0;background:#24213366;display:grid;place-items:center;z-index:20}
</style>
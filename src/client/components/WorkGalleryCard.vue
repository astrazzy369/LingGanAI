<script setup lang="ts">
import DisplayPreview from './DisplayPreview.vue'
import DeliveryBadge from './DeliveryBadge.vue'
import {previewUrl} from '../services/preview'
import {computed,ref,watch} from 'vue'
import type {GalleryWork} from '../../../shared/work-gallery'
import {workTime} from '../services/work-time'
import {imageUrl} from '../services/business'
const props=defineProps<{work:GalleryWork;trash:boolean;disabled:boolean;now:number}>()
defineEmits<{open:[];preview:[];share:[];poster:[];copy:[];edit:[];download:[];remove:[];restore:[];copyText:[];finish:[]}>()
const bad=ref<string[]>([])
watch(()=>props.work.version,()=>bad.value=[])
const pictures=computed(()=>props.work.media.filter(m=>m.contentType?.startsWith('image/')))
const title=computed(()=>String(props.work.data.title||props.work.name))
const text=computed(()=>String(props.work.data.body??''))
const deadlines=computed(()=>props.work.media.flatMap(m=>[m.expiresAt,m.liveExpiresAt]).filter((t):t is number=>typeof t==='number').sort((a,b)=>a-b))
const earliest=computed(()=>deadlines.value[0])
const hasExpired=computed(()=>props.work.media.some(a=>!a.available||a.liveAvailable===false)||earliest.value!==undefined&&earliest.value<=props.now)
const expiryText=computed(()=>{
 const first=earliest.value
 if(first===undefined)return hasExpired.value?'文件不可用':'长期保存'
 const mixed=deadlines.value.some(t=>t!==first)
 return (mixed?'最早':'')+(first<=props.now?'已到期':'到期')+' '+workTime(first)
})
const label=computed(()=>({note:props.work.generation?'AI整篇':'整篇笔记',image:props.work.generation?'AI图片':'图片',copywriting:props.work.generation?'AI文案':'文案',live:'Live图'}[props.work.kind]??'作品'))
const state=computed(()=>{
 if(!props.work.media.length)return (props.work.kind==='copywriting'?'文案':'无附件')+' · 长期保存'
 const count=props.work.kind==='live'?'Live':pictures.value.length+'张'
 if(hasExpired.value)return count+' · 已过期'
 if(!earliest.value)return count+' · 长期保存'
 const hours=Math.ceil((earliest.value-props.now)/3600000)
 return count+' · '+(hours>48?'剩 '+Math.ceil(hours/24)+' 天':hours>1?'剩 '+hours+' 小时':'即将到期')
})
const cover=computed(()=>pictures.value.slice(0,4))
const video=computed(()=>props.work.media.find(m=>m.contentType?.startsWith('video/')))
</script>
<template><article class="work-gallery-card" role="listitem">
<button type="button" class="work-cover" :aria-label="'预览 '+work.name" :class="{'text-cover':!cover.length&&!video}" @click="$emit('preview')">
 <div v-if="cover.length" class="cover-images" :class="{collage:cover.length>2,duo:cover.length===2}"><div v-for="(m,i) in cover" :key="m.id" class="cover-piece"><template v-if="m.available&&!bad.includes(m.id)"><DeliveryBadge mini :image="m.id"/><DisplayPreview decoding="async" :src="previewUrl(imageUrl(m.id))" :alt="work.name+' 第'+(i+1)+'张'" loading="lazy" @error="bad.push(m.id)"/></template><span v-else class="unavailable">{{m.available?'图片暂不可用':'图片已过期'}}</span></div></div>
 <template v-else-if="video"><DisplayPreview decoding="async" v-if="work.posterId&&!bad.includes(work.posterId)" :src="previewUrl(imageUrl(work.posterId))" :alt="work.name" loading="lazy" @error="bad.push(work.posterId!)"/><span v-else-if="video.available" class="unavailable">点击播放视频</span><span v-else class="unavailable">视频已过期</span><span class="play-symbol">▶</span></template>
 <div v-else class="text-sheet"><strong>{{title}}</strong><p>{{text||'打开作品补充正文'}}</p></div>
 <span class="work-type">{{label}}</span><span class="work-state">{{state}}</span>
</button>
<div class="work-card-body"><h2 :title="work.name">{{work.name}}</h2><p>更新于 {{new Date(work.updatedAt).toLocaleString('zh-CN',{month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit'})}}</p>
<div v-if="work.media.length" class="deadline" :class="{soon:earliest!==undefined&&earliest-now<=86400000}" title="北京时间，预览中可查看每个文件的期限"><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 6v6l4 2"/></svg>{{expiryText}}</div>
<button v-if="!trash" type="button" class="finish-work" :disabled="disabled" @click="$emit('finish')">{{work.finalized?'✓ 已定稿 · 查看与导出':pictures.length?'选片 · 排字 · 定稿':'定稿与排期'}}</button>
<div class="work-card-actions">
 <button v-if="trash" class="canvas-button" :disabled="disabled" @click="$emit('restore')">恢复作品</button>
 <button v-else class="canvas-button" :disabled="disabled" @click="$emit('open')">{{work.generation?'打开画布 →':'编辑作品 →'}}</button>
 <button v-if="!trash&&work.media.length" class="icon-action" :disabled="disabled||hasExpired" :aria-label="'手机扫码下载 '+work.name" title="手机扫码下载" @click="$emit('share')"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 3h6v6H3zm12 0h6v6h-6zM3 15h6v6H3zm12-3v3h-3v6h3v-3h3v3h3v-6h-3v-3zm-3-9v6m0 3h-3m-6 0H0" fill="none" stroke="currentColor" stroke-width="1.5"/></svg></button>
 <button v-else-if="!trash" class="icon-action" :disabled="disabled" :aria-label="'复制文案 '+work.name" title="复制文案" @click="$emit('copyText')">⧉</button>
 <details v-if="!trash" class="work-more"><summary class="icon-action" :aria-label="'更多操作 '+work.name" title="更多操作"><svg viewBox="0 0 20 20" fill="currentColor" aria-hidden="true"><circle v-for="x in [4,10,16]" :key="x" :cx="x" cy="10" r="1.55"/></svg></summary><div class="work-menu"><button :disabled="disabled" @click="$emit('edit')">编辑资料</button><button :disabled="disabled" @click="$emit('copy')">复制作品</button><button :disabled="disabled" @click="$emit('download')">{{work.media.length?'下载 / 导出':'导出文字'}}</button><button class="danger" :disabled="disabled" @click="$emit('remove')">移入回收站</button></div></details>
</div></div>
</article></template>
<style scoped>
.finish-work{font:inherit;font-size:12px;color:var(--lg-accent);padding:7px 8px;background:var(--lg-tint);border:1px solid var(--lg-line);border-radius:7px;margin:0 0 8px;cursor:pointer}.finish-work:hover{border-color:var(--lg-accent)}
.work-card-body:has(.deadline)>p{margin-bottom:4px}
.deadline{display:flex;align-items:center;gap:4px;font-size:11px;line-height:1.5;color:var(--lg-secondary);font-variant-numeric:tabular-nums;flex-wrap:wrap;margin-bottom:10px}
.deadline.soon{color:var(--lg-danger)}
.deadline svg{width:13px;height:13px;stroke:currentColor;stroke-width:1.7;fill:none;flex:none}

.work-gallery-card{display:flex;flex-direction:column;position:relative}.work-cover{position:relative;display:block;width:calc(100% - 12px);margin:6px;aspect-ratio:3/4;border:0;border-radius:7px;padding:0;overflow:hidden;background:var(--lg-raised);text-align:left;cursor:pointer}.work-cover>img,.work-cover>video,.cover-images{width:100%;height:100%;object-fit:cover}.cover-images{display:grid;grid-template:1fr/1fr;gap:2px}.cover-images.duo{grid-template:1fr/repeat(2,minmax(0,1fr))}.cover-images.collage>:last-child:nth-child(3){grid-column:span 2}.cover-images.collage{grid-template:repeat(2,minmax(0,1fr))/repeat(2,minmax(0,1fr))}.cover-piece{position:relative;min-width:0;min-height:0;overflow:hidden}.cover-piece .delivery-badge{top:auto;bottom:5px}.cover-images img{width:100%;height:100%;object-fit:cover;min-height:0}.work-type,.work-state{position:absolute;color:#fff;font-size:10px;border-radius:4px;padding:4px 5px}.work-type{top:7px;left:6px;background:var(--lg-accent-fill)}.work-state{right:5px;bottom:6px;background:#302d29ac;font-size:9px}.unavailable{display:grid;place-items:center;height:100%;font-size:12px;color:var(--lg-muted)}.text-sheet{margin:18px 10px;padding:15px 12px;background:var(--lg-surface);box-shadow:0 3px 7px #5c513324;height:calc(100% - 46px);overflow:hidden;font-size:12px;line-height:1.8;color:var(--lg-text)}.text-sheet strong{display:-webkit-box;-webkit-line-clamp:3;-webkit-box-orient:vertical;overflow:hidden}.text-sheet p{white-space:pre-wrap;display:-webkit-box;-webkit-line-clamp:7;-webkit-box-orient:vertical;overflow:hidden}.play-symbol{position:absolute;top:50%;left:50%;transform:translate(-50%,-50%);color:white;background:#342b26a8;border-radius:50%;width:38px;height:38px;display:grid;place-items:center;padding-left:3px}.work-card-body{padding:4px 10px 10px;display:flex;flex-direction:column;flex:1}.work-card-body h2{font-size:12px;font-weight:600;margin:0;line-height:1.6;overflow:hidden;white-space:nowrap;text-overflow:ellipsis}.work-card-body>p{font-size:10px;color:var(--lg-muted);margin:3px 0 11px}.work-card-actions{display:flex;gap:5px;margin-top:auto;align-items:center}.canvas-button{flex:1;min-width:0;border:0;border-radius:6px;background:var(--lg-action);color:var(--lg-inverse);font-size:11px;font-weight:600;min-height:29px;white-space:nowrap;cursor:pointer}.icon-action{display:grid;place-items:center;list-style:none;width:27px;height:29px;border:1px solid var(--lg-line);background:var(--lg-surface);border-radius:6px;padding:4px;box-sizing:border-box;font-size:17px;color:var(--lg-secondary);cursor:pointer}.icon-action svg{width:17px;height:17px}.icon-action::-webkit-details-marker{display:none}.work-more{position:relative}.work-menu{position:absolute;right:0;top:33px;z-index:20;width:115px;background:var(--lg-surface);border:1px solid var(--lg-line);border-radius:7px;box-shadow:0 6px 20px #30202c22;padding:5px}.work-menu button{display:block;width:100%;border:0;background:var(--lg-field);text-align:left;font-size:12px;padding:8px;cursor:pointer}.work-menu button:hover{background:var(--lg-field)}.danger{color:var(--lg-danger)}button:disabled{opacity:.45;cursor:not-allowed}
</style>

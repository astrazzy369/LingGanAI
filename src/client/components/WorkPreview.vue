<script setup lang="ts">
import DisplayPreview from './DisplayPreview.vue'
import {previewUrl} from '../services/preview'
import ReplayVideo from './ReplayVideo.vue'
import DeliveryBadge from './DeliveryBadge.vue'
import {computed,ref} from 'vue'
import type {GalleryWork} from '../../../shared/work-gallery'
import {workTime} from '../services/work-time'
import {imageUrl} from '../services/business'
const props=defineProps<{work:GalleryWork}>()
const index=ref(0),failed=ref<string[]>([])
const currentVideo=computed(()=> (props.work.data.liveVariants as import('../../shared/note-delivery').LiveVariant[]??[]).find(v=>v.imageId===media.value?.id&&v.active)?.videoId)
const media=computed(()=>props.work.media[index.value])
const available=computed(()=>media.value?.available&&(media.value.expiresAt===null||media.value.expiresAt>Date.now())&&!failed.value.includes(media.value.id))
function step(delta:number){index.value=(index.value+delta+props.work.media.length)%props.work.media.length}
</script>
<template><article class="work-preview" @keydown.left.prevent="work.media.length&&step(-1)" @keydown.right.prevent="work.media.length&&step(1)">
 <div v-if="work.media.length" class="preview-stage" style="position:relative"><DeliveryBadge v-if="available&&!currentVideo&&media?.contentType?.startsWith('image/')" :image="media.id"/><KeepAlive :max="2"><ReplayVideo v-if="available&&currentVideo&&media?.liveAvailable!==false&&!failed.includes(currentVideo)" :key="currentVideo" :poster="previewUrl(imageUrl(media!.id))" :src="imageUrl(currentVideo)" muted loop @error="failed.push(currentVideo!)"/><ReplayVideo v-else-if="available&&media?.contentType?.startsWith('video/')" :key="media.id" :src="imageUrl(media.id)" @error="failed.push(media!.id)"/></KeepAlive><template v-if="!(available&&((currentVideo&&media?.liveAvailable!==false&&!failed.includes(currentVideo))||media?.contentType?.startsWith('video/')))"><img v-if="available" :src="imageUrl(media!.id)" :alt="work.name+' 第'+(index+1)+'张'" @error="failed.push(media!.id)"><p v-else>此文件已过期或暂不可用，已保存的文字仍可查看。</p></template></div>
 <div v-if="media" class="file-time">{{currentVideo?'静态图':'文件'}} · {{media.expiresAt?workTime(media.expiresAt)+' 到期':media.available?'长期保存':'不可用'}}<template v-if="currentVideo">　Live 图 · {{media.liveExpiresAt?workTime(media.liveExpiresAt)+' 到期':'不可用'}}</template><span v-if="media.expiresAt||media.liveExpiresAt">（北京时间）</span></div>
 <div v-if="work.media.length>1" class="preview-pagination"><button aria-label="上一张" @click="step(-1)">←</button><span>{{index+1}} / {{work.media.length}}</span><button aria-label="下一张" @click="step(1)">→</button></div>
 <div v-if="work.media.length>1" class="preview-thumbnails"><button v-for="(m,i) in work.media" :key="m.id" :aria-label="'查看第'+(i+1)+'张'" :aria-pressed="index===i" @click="index=i"><DisplayPreview v-if="m.available&&m.contentType?.startsWith('image/')" :src="previewUrl(imageUrl(m.id))" alt="" loading="lazy"/><span v-else>{{i+1}}</span></button></div>
 <h3>{{work.data.title||work.name}}</h3><p class="preview-body">{{work.data.body}}</p><p>{{(work.data.topics as string[]??[]).map(t=>'#'+t).join(' ')}}</p>
</article></template>
<style scoped>.file-time{font-size:12px;line-height:1.8;color:var(--lg-secondary);text-align:center;margin:10px 0}.preview-stage{background:var(--lg-raised);min-height:200px;display:grid;place-items:center;border-radius:9px}.preview-stage>img,.preview-stage>video{display:block;max-width:100%;max-height:60vh;object-fit:contain}.preview-stage>p{padding:30px;color:var(--lg-muted)}.preview-body{white-space:pre-wrap;line-height:1.9}.preview-pagination{display:flex;gap:20px;align-items:center;justify-content:center;margin:12px}.preview-pagination button{border:1px solid var(--lg-line);background:var(--lg-field);border-radius:6px;padding:6px 14px;cursor:pointer}.preview-thumbnails{display:flex;gap:6px;overflow-x:auto}.preview-thumbnails button{flex-shrink:0;width:45px;height:53px;border:1px solid var(--lg-line);border-radius:5px;padding:2px;background:var(--lg-field)}.preview-thumbnails button[aria-pressed=true]{border:2px solid var(--lg-accent)}.preview-thumbnails img{width:100%;height:100%;object-fit:cover}</style>

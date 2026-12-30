<script setup lang="ts">
import DisplayPreview from './DisplayPreview.vue'
import HdTransferHint from './HdTransferHint.vue'
import {liveBatchLimit} from '../../shared/live-settings'
import {previewUrl} from '../services/preview'
import NoteQuality from './NoteQuality.vue'
import {computed,onBeforeUnmount,onActivated,ref,watch} from 'vue'
import {useAuthStore} from '../stores/auth'
import {imageUrl} from '../services/business'
import {useHdRetry,visibleNoteUrl,checkNoteScope,noteLinkDependencies,resolveNoteLink,restoreNoteLink,retryNoteImages,usableNoteAsset,type ResolvedNoteLink,type NoteSourceImage} from '../services/note-link-input'

import {cleanNote} from '../../shared/note-text'
const props=defineProps<{textOnly?:boolean;markedIds?:string[];liveSource?:boolean;compact?:boolean;originalShare?:string;sourcePostId?:string;taskId?:string;selectedIds:string[];disabled:boolean;prepare?:()=>Promise<void>;maxSelected?:number}>()
const emit=defineEmits<{share:[value:string];restored:[value:ResolvedNoteLink];measure:[event:Event,id:string];context:[value:string];resolved:[value:ResolvedNoteLink];'update:selectedIds':[ids:string[]];busy:[value:boolean];error:[value:unknown]}>()
const hd=ref(true),expectedPoints=ref<number>()
const blockedShare=ref('')
function useStandard(){
 if(busy.value||props.disabled||lockedSource.value||!blockedShare.value||shareText.value!==blockedShare.value)return
 hd.value=false
 preferLive.value=false
 return resolve()
}
const preferLive=ref(false),preview=ref<HTMLDialogElement>(),viewing=ref<NoteSourceImage>()
const pixels=ref<Record<string,string>>({})
function measure(e:Event,item:NoteSourceImage){
 if(props.liveSource&&item.asset)emit('measure',e,item.asset.id)
 const img=e.target as HTMLImageElement
 if(item.asset&&!img.src.includes("preview=640"))pixels.value[item.asset.id]=img.naturalWidth+'×'+img.naturalHeight
}
function label(item:NoteSourceImage){
 const name=item.asset?.filename??''
 const kind=name.startsWith('高清原图')?'高清原图':name.startsWith('实况帧')?'实况帧':item.url?'网页图':'参考图'
 return [kind,item.asset&&pixels.value[item.asset.id]].filter(Boolean).join(' ')
}
const auth=useAuthStore(),shareText=ref(''),note=ref<ResolvedNoteLink>(),busy=ref(false),progress=ref(''),errorText=ref('')
const {countdown,track}=useHdRetry(shareText,hd,()=>auth.identityEpoch)
const source=computed(()=>cleanNote(note.value?.record.data.body??'',note.value?.record.data.topics??[]))
function publishContext(record:NonNullable<typeof note.value>["record"]|undefined){emit('context',record?[record.data.title??record.name,record.data.body,...(record.data.topics??[])].join(' '):'')}
watch(()=>note.value?.record,publishContext)
onActivated(()=>publishContext(note.value?.record))
const viewLink=computed(()=>{
 const url=note.value?.record.data.sourceUrl??''
 return visibleNoteUrl(props.originalShare??'',url)
})
// A native single-line input strips line breaks. Preserve the actual clipboard
// text for parsing and draft storage, flattening breaks only for display.
watch(shareText,value=>{if(props.liveSource&&!props.sourcePostId)emit('share',value)},{flush:'sync'})
watch(shareText,()=>{blockedShare.value='';if(!busy.value&&!lockedSource.value)errorText.value=''},{flush:'sync'})
const displayText=computed(()=>shareText.value.replace(/[\r\n]/g,' '))
const lockedSource=computed(()=>!!props.sourcePostId||!!note.value)
const linkField=ref<HTMLInputElement>()
function clearShare(){
 if(lockedSource.value||busy.value||props.disabled)return
 shareText.value='';errorText.value='';progress.value='';linkField.value?.focus()
}
function pasteShare(event:ClipboardEvent){
 if(lockedSource.value||busy.value||props.disabled){event.preventDefault();return}
 const text=event.clipboardData?.getData('text/plain')
 if(!text||!text.match(/[\r\n]/))return
 event.preventDefault()
 const input=event.target as HTMLInputElement
 const start=input.selectionStart??0,end=input.selectionEnd??start
 shareText.value=shareText.value.slice(0,start)+text+shareText.value.slice(end)
 input.value=displayText.value
 input.setSelectionRange(start+text.length,start+text.length)
}
const failedCount=computed(()=>note.value?.assets.filter(item=>!usableNoteAsset(item.asset)&&!item.asset).length??0)
const selectionLimit=computed(()=>props.liveSource?liveBatchLimit:Math.max(0,Math.min(10,props.maxSelected??5)))
let alive=true,serial=0,controller:AbortController|undefined,phase:'idle'|'preparing'|'reading'='idle'
type Scope={taskId?:string;sourceId?:string;userId:string;epoch:number}
let scope:Scope|undefined,published:Scope|undefined,publishedId:string|undefined,lastShare=''
const snapshot=():Scope=>({taskId:props.taskId||undefined,sourceId:props.sourcePostId||undefined,userId:auth.user?.id??'',epoch:auth.identityEpoch})
const identityMatches=(value:Scope)=>value.userId===(auth.user?.id??'')&&value.epoch===auth.identityEpoch
function setBusy(value:boolean){if(busy.value!==value){busy.value=value;emit('busy',value)}}
function cancel(){serial++;controller?.abort();controller=undefined;scope=undefined;phase='idle';setBusy(false);progress.value=''}
function start(){cancel();blockedShare.value='';controller=new AbortController();scope=snapshot();const token=serial,current=()=>alive&&token===serial&&!!scope&&identityMatches(scope)&&scope.taskId===(props.taskId||undefined)&&scope.sourceId===(props.sourcePostId||undefined);setBusy(true);errorText.value='';return {current,deps:noteLinkDependencies(auth.csrfToken,controller.signal),token}}
function report(error:unknown){if(error instanceof Error&&error.name==='AbortError')return;progress.value=''
 if(track(error)||error instanceof Error&&'code' in error&&error.code==='HD_BLOCKED')blockedShare.value=shareText.value
 errorText.value=error instanceof Error?error.message:'解析失败，请核对后重试';emit('error',error)}
function publish(value:ResolvedNoteLink){
 note.value=value;published=snapshot();publishedId=value.record.id
 emit('resolved',{...value,taskId:props.taskId,noteShareText:shareText.value})
}
const canRetryImages=computed(()=>!!note.value&&failedCount.value>0&&lastShare===shareText.value.trim())
function startFromHome(text:string,highDefinition:boolean,price?:number){
 if(props.disabled||busy.value||lockedSource.value||props.taskId)return
 shareText.value=text
 hd.value=highDefinition
 expectedPoints.value=price
 return resolve()
}
defineExpose({startFromHome})
async function resolve(){
 const confirmedPrice=expectedPoints.value
 if(busy.value||props.disabled||countdown.value||(!canRetryImages.value&&(lockedSource.value||!shareText.value.trim())))return
 if(!auth.user){report(new Error('请先登录后解析笔记'));return}
 const {current,deps,token}=start();phase='preparing'
 try{
  await props.prepare?.();checkNoteScope(current)
  // Live uses an owned source asset directly and has no note creation task.
  if(!props.taskId&&!props.liveSource)throw new Error('请先创建当前创作任务后解析')
  phase='reading';const retry=canRetryImages.value
  const update=(text:string)=>{if(current())progress.value=text}
  const value=retry?await retryNoteImages({...note.value!,selectedIds:[...props.selectedIds]},deps,current,update):await resolveNoteLink({textOnly:props.textOnly,hd:!props.textOnly&&hd.value,expectedPoints:confirmedPrice,preferLive:!hd.value&&preferLive.value,shareText:shareText.value.trim(),userId:auth.user.id,existing:note.value?.record,current,progress:update,maxSelected:props.liveSource?1:selectionLimit.value},deps)
  checkNoteScope(current);lastShare=shareText.value.trim();publish(value);progress.value=value.assets.some(item=>item.error)?'原文已就绪，部分图片未能转存，请核对后重试':'原笔记已就绪'
 }catch(error){if(current())report(error)}finally{if(alive&&token===serial){phase='idle';setBusy(false)}}
}
async function restore(){
 if(!props.sourcePostId||!props.taskId||!auth.user)return
 const {current,deps,token}=start();phase='reading';progress.value='正在恢复原笔记…'
 try{
  const value=await restoreNoteLink(props.sourcePostId,auth.user.id,[],deps,current,props.textOnly);checkNoteScope(current)
  // A sync source watcher may run before Vue patches selectedIds for the same
  // hydrated task. Validate the latest prop after the reads finish, never the
  // empty selection captured while the child props were being patched.
  const available=new Set(value.assets.filter(item=>usableNoteAsset(item.asset)).map(item=>item.asset!.id))
  value.selectedIds=props.selectedIds.filter(id=>available.has(id)).slice(0,selectionLimit.value)
  note.value=value
  // Read the final task props after hydration. Older tasks only have a
  // source URL, so show its public path without the redirect parameters.
  const sourceUrl=value.record.data.sourceUrl??''
  shareText.value=props.originalShare?.trim()?props.originalShare:visibleNoteUrl('',sourceUrl)
  lastShare=shareText.value.trim();progress.value=''
  if(props.liveSource)emit('restored',value)
  if(!props.textOnly&&JSON.stringify(value.selectedIds)!==JSON.stringify(props.selectedIds))emit('update:selectedIds',value.selectedIds)
 }catch(error){if(current())report(error)}finally{if(alive&&token===serial){phase='idle';setBusy(false)}}
}
function toggleImage(item:NoteSourceImage){
 if(busy.value||props.disabled||!usableNoteAsset(item.asset))return
 const id=item.asset!.id,selected=props.selectedIds.includes(id)
 if(props.liveSource&&!selected&&props.selectedIds.length>=selectionLimit.value){errorText.value=`每批最多选择 ${selectionLimit.value} 张原图，请先取消一张`;return}
 if(!selected&&props.selectedIds.length>=selectionLimit.value){errorText.value=`最多选择 ${selectionLimit.value} 张来源参考图，请先取消一张或调整商品图片`;return}
 errorText.value='';emit('update:selectedIds',selected?props.selectedIds.filter(value=>value!==id):[...props.selectedIds,id])
}
watch(()=>[props.taskId||undefined,props.sourcePostId||undefined,auth.user?.id,auth.identityEpoch] as const,(next,previous)=>{
 if(previous&&next.every((value,index)=>value===previous[index]))return
 // prepare may create the first task. All later task changes cancel the operation.
 if(scope&&phase==='preparing'&&identityMatches(scope)&&!scope.taskId&&!!next[0]&&next[1]===scope.sourceId){scope.taskId=next[0];return}
 // The parent applies this component's resolved record to the same task.
 if(published&&identityMatches(published)&&props.taskId===published.taskId&&props.sourcePostId===publishedId){if(scope)scope.sourceId=props.sourcePostId;published=undefined;publishedId=undefined;return}
 preview.value?.close();viewing.value=undefined;pixels.value={};preferLive.value=false;hd.value=true
 cancel();published=undefined;publishedId=undefined;note.value=undefined;lastShare='';errorText.value=''
 if(previous)shareText.value=''
 if(previous&&(previous[2]!==next[2]||previous[3]!==next[3]))return
 if(props.taskId&&(props.sourcePostId||props.liveSource)&&auth.user)shareText.value=props.originalShare??''
 void restore()
},{immediate:true,flush:'sync'})
onBeforeUnmount(()=>{alive=false;cancel()})
</script>

<template>
 <section class="note-link-input" :class="{compact}" aria-label="原笔记来源">
  <div :class="{'link-heading':$slots.linkAction}">
   <label class="note-link-label" for="note-link-share">粘贴小红书笔记链接</label>
   <slot name="linkAction"/>
  </div>
  <div class="share-field">
  <input ref="linkField" id="note-link-share" class="note-link-share" type="text" autocomplete="off" aria-label="笔记链接或分享文字" placeholder="粘贴笔记链接或分享文字" :readonly="lockedSource" :value="displayText" :disabled="disabled||busy" @paste="pasteShare" @input="shareText=($event.target as HTMLInputElement).value">
   <button v-if="shareText&&!lockedSource" type="button" aria-label="清空笔记链接" class="share-clear" :disabled="disabled||busy" @click="clearShare">×</button>
  </div>
  <p v-if="textOnly&&!lockedSource" class="data-help">只读取标题、正文和话题。链接无法解析时，可直接粘贴文案。</p>
  <NoteQuality v-if="!textOnly&&!lockedSource" :key="auth.identityEpoch" v-model="hd" :disabled="busy||disabled" @price="expectedPoints=$event"/>
  <label v-if="!textOnly&&!lockedSource&&!hd" class="live-choice" title="读取 Live 笔记的公开视频，选取中段较清晰的一帧。无法取帧时使用对应的网页图。">
   <input v-model="preferLive" type="checkbox" :disabled="disabled||busy">优先使用 Live 实况帧
  </label>
  <small v-if="!textOnly&&!hd&&preferLive&&!lockedSource" class="live-tip">普通笔记或取帧失败时使用网页图，实况帧的动作可能略有不同。</small>
  <button v-if="!lockedSource||busy||canRetryImages" type="button" class="note-link-resolve" :disabled="disabled||busy||!!countdown||(!shareText.trim()&&!canRetryImages)" @click="resolve">{{busy?'正在解析…':countdown||(canRetryImages?'重试失败图片':'一键解析')}}</button>
  <p v-if="note?.hdStatus" class="note-link-progress">{{note.hdStatus}}</p>
  <p v-if="lockedSource&&!busy" class="source-locked"><span>✓ 已锁定</span>更换笔记请新建任务</p>
  <p v-if="progress&&!note?.hdStatus&&(!compact||busy||!note||failedCount)" class="note-link-progress" role="status">{{progress}}</p>
  <HdTransferHint v-if="hd" :share="shareText" :busy="busy" :failed="!!errorText?.includes('高清原图已保存')"/>
 <p v-if="errorText" class="note-link-error" role="alert">{{errorText}}</p>
  <button v-if="!textOnly&&hd&&blockedShare&&errorText&&!lockedSource" class="text-button" type="button" :disabled="busy||disabled" @click="useStandard">改用标准解析（免费）</button>
  <article v-if="note" class="note-source" aria-label="原笔记内容核对">
   <div class="note-source-heading"><h3>原笔记</h3><span v-if="!textOnly">已选 {{selectedIds.length}} / {{selectionLimit}} 张参考图</span></div>
   <p v-for="warning in note.warnings" :key="warning" class="note-link-error">{{warning}}</p>
   <div v-if="!textOnly&&note.assets.length" class="note-source-images" aria-label="原笔记图片">
    <div v-for="item in note.assets" :key="item.sourceIndex+':'+item.url" class="note-source-image" :class="{'is-selected':item.asset&&selectedIds.includes(item.asset.id),'is-unavailable':!usableNoteAsset(item.asset)}">
     <button type="button" class="note-source-select" :aria-label="'选择原图 '+(item.sourceIndex+1)" :aria-pressed="!!item.asset&&selectedIds.includes(item.asset.id)" :disabled="disabled||busy||!usableNoteAsset(item.asset)" @click="toggleImage(item)">
      <DisplayPreview @load="measure($event,item)" v-if="usableNoteAsset(item.asset)||item.url" :src="usableNoteAsset(item.asset)?(liveSource?imageUrl(item.asset!.id):previewUrl(imageUrl(item.asset!.id))):item.url" decoding="async" :alt="'原笔记图片 '+(item.sourceIndex+1)" :loading="liveSource?'eager':'lazy'" @error="liveSource&&item.asset&&emit('measure',$event,item.asset.id)" referrerpolicy="no-referrer"/><span v-else>图片已过期或不可用</span>
      <span class="note-source-index">原图 {{item.sourceIndex+1}}{{item.asset&&markedIds?.includes(item.asset.id)?' · 已调':''}}</span><span class="note-source-check">{{item.asset&&selectedIds.includes(item.asset.id)?selectedIds.indexOf(item.asset.id)+1:''}}</span>
     </button>
     <button v-if="!liveSource&&usableNoteAsset(item.asset)" type="button" class="inspect-source" :title="'放大查看第 '+(item.sourceIndex+1)+' 张参考图'" @click="viewing=item;preview?.showModal()">{{label(item)}}</button>
     <small v-if="item.asset?.filename?.startsWith('实况取帧失败')" class="live-tip">取帧失败，已用网页图</small>
     <small v-if="item.asset?.filename?.startsWith('部分版本不可用')" class="live-tip">已回退至可用版本</small>
     <p v-if="item.error" class="note-image-error">{{item.error}}</p>
    </div>
   </div>
   <p v-if="liveSource" class="note-link-progress">{{!note.assets.some(item=>usableNoteAsset(item.asset))?'没有可用原图，请更换链接或直接导入参考图。':`最多选 ${selectionLimit} 张，按角标顺序逐张生成。再次点击可取消。`}}</p>
   <slot name="source-preview"/>
   <p v-if="maxSelected===10" class="note-link-progress">最多选择10张，按角标顺序逐张重绘；取消后重新勾选会排到末尾。</p>
   <h4 class="note-source-title">{{note.record.data.title||note.record.name}}</h4>
   <p v-if="note.record.data.author" class="note-source-author">{{note.record.data.author}}</p>
   <p class="note-source-body">{{source.body}}</p>
   <p v-if="source.topics?.length" class="note-source-topics"><span v-for="topic in source.topics" :key="topic">#{{topic}}</span></p>
   <a v-if="viewLink" class="note-source-url" :href="viewLink" target="_blank" rel="noopener noreferrer">查看原笔记 ↗</a>
  </article>
  <dialog v-if="!textOnly" ref="preview" class="source-preview" aria-label="参考图预览" @close="viewing=undefined" @click.self="preview?.close()">
   <template v-if="viewing?.asset">
    <header>第 {{viewing.sourceIndex+1}} 张 · {{label(viewing)}} <button type="button" @click="preview?.close()">关闭</button></header>
    <img @load="viewing&&measure($event,viewing)" :src="imageUrl(viewing.asset.id)" alt="实际导入的参考图">
   </template>
  </dialog>
 </section>
</template>

<style scoped>
.live-choice{display:flex;gap:6px;align-items:center;font-size:12px;color:var(--lg-secondary);margin:8px 0 0;cursor:pointer}
.live-choice input{accent-color:var(--lg-accent);width:14px;height:14px;margin:0}
.live-tip{display:block;color:var(--lg-accent);font-size:11px;line-height:1.5;margin-top:4px}
.note-source-image .inspect-source{display:block;width:100%;min-height:23px;padding:3px 0;color:var(--lg-secondary);background:none;border:0;font-size:11px;cursor:zoom-in;line-height:1.4}
.inspect-source:hover{color:var(--lg-accent);text-decoration:underline}
.source-preview{padding:12px;border:0;border-radius:14px;max-width:94vw;max-height:95vh}
.source-preview::backdrop{background:#16151cc2}
.source-preview header{display:flex;align-items:center;justify-content:space-between;margin-bottom:10px;font-size:14px}
.source-preview img{display:block;max-height:82vh;max-width:88vw;object-fit:contain}
.source-preview button{padding:5px 12px;border:1px solid var(--lg-line);background:var(--lg-field);border-radius:6px;cursor:pointer}

.share-field{position:relative}.share-field .note-link-share{padding-right:32px}.share-field .note-link-share:read-only{background:var(--lg-raised);color:var(--lg-secondary);padding-right:10px}.share-clear{position:absolute;top:50%;right:4px;transform:translateY(-50%);border:0;background:transparent;font:20px/28px Arial;color:var(--lg-muted);width:28px;height:28px;border-radius:50%;cursor:pointer}.share-clear:hover{color:var(--lg-accent);background:var(--lg-tint)}
.source-locked{display:flex;gap:8px;flex-wrap:wrap;margin:8px 0 2px;color:var(--lg-secondary);font-size:12px}.source-locked span{color:var(--lg-accent);font-weight:600}

.note-link-input{min-width:0;color:var(--lg-text)}.link-heading{display:flex;align-items:center;justify-content:space-between;gap:4px 8px;flex-wrap:wrap;margin-bottom:6px}
.link-heading .note-link-label{margin:0}
.note-link-label{display:block;font-size:12px;font-weight:500;margin:0 0 6px}.note-link-share{width:100%;box-sizing:border-box;height:38px;min-height:0;max-height:38px;white-space:nowrap;text-overflow:ellipsis;border:1px solid var(--lg-line);border-radius:10px;padding:8px 10px;color:var(--lg-text);font:inherit;font-size:12px;line-height:20px;background:var(--lg-surface)}.note-link-share:focus{outline:2px solid var(--lg-accent);border-color:var(--lg-accent)}.note-link-resolve{display:block;width:100%;border:0;border-radius:9px;background:var(--lg-accent-fill);color:#fff;font:inherit;font-size:14px;font-weight:650;padding:9px;margin-top:6px;cursor:pointer}.note-link-resolve:disabled{opacity:.5;cursor:default}.note-link-progress,.note-link-error{font-size:12px;line-height:1.7;margin:10px 0;overflow-wrap:anywhere}.note-link-progress{color:var(--lg-muted)}.note-link-error{color:var(--lg-danger)}.note-source{margin-top:22px;border-top:1px solid var(--lg-line);padding-top:18px}.note-source-heading{display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:12px}.note-source-heading h3{font-size:14px;margin:0}.note-source-heading>span{font-size:11px;color:var(--lg-muted)}.note-source-images{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:9px}.note-source-image{min-width:0}.note-source-select{position:relative;display:block;aspect-ratio:3/4;width:100%;border:2px solid transparent;border-radius:9px;overflow:hidden;padding:0;background:var(--lg-field);cursor:pointer}.is-selected .note-source-select{border-color:var(--lg-accent)}.note-source-select:disabled{cursor:default}.note-source-select img{width:100%;height:100%;object-fit:cover}.note-source-check{position:absolute;right:5px;top:5px;width:17px;height:17px;border:1px solid var(--lg-line);border-radius:50%;background:color-mix(in srgb,var(--lg-surface) 85%,transparent);color:#fff;display:grid;place-items:center;font-size:11px}.is-selected .note-source-check{background:var(--lg-accent);border-color:var(--lg-accent);color:var(--lg-inverse)}.note-source-index{position:absolute;left:5px;bottom:5px;border-radius:4px;background:#0008;color:#fff;padding:1px 5px;font-size:10px}.note-image-error{font-size:10px;line-height:1.5;color:var(--lg-danger);margin:5px 0;overflow-wrap:anywhere}.note-source-title{font-size:15px;line-height:1.7;margin:18px 0 6px;overflow-wrap:anywhere}.note-source-author{font-size:12px;color:var(--lg-muted);margin:0 0 12px}.note-source-body{font-size:13px;line-height:1.9;white-space:pre-wrap;overflow-wrap:anywhere;margin:0}.note-source-topics{display:flex;gap:6px;flex-wrap:wrap;font-size:12px;line-height:1.8;color:var(--lg-accent);margin:12px 0}.note-source-url{display:inline-block;font-size:11px;color:var(--lg-muted);margin-top:12px;text-decoration:none}

.compact .note-source{margin-top:14px;padding-top:12px}
.compact .note-source-heading{margin-bottom:6px}
.compact .note-source-images{gap:5px}
.compact .note-source-select{max-height:86px;aspect-ratio:4/5}
.compact .note-source-title{margin:8px 0 4px;font-size:13px}
.compact .note-source-body{max-height:none;overflow:visible;line-height:1.6;font-size:12px}
.compact .note-source-topics{margin:8px 0;gap:5px}
.compact .note-source-topics span{padding:1px 6px;background:var(--lg-raised);border-radius:8px;font-size:11px;color:var(--lg-text)}
</style>

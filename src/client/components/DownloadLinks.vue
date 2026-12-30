<script setup lang="ts">
import {linkDeadline} from '../../../shared/asset-retention'
import {computed,onBeforeUnmount,onMounted,ref,watch} from 'vue'
import QRCode from 'qrcode'
import {useAuthStore} from '../stores/auth'
import {createCopyLink,createDownload,createShortcutBatch,createShortcutSession,downloadLinks,revokeDownload,type DownloadLink,type CreatedDownload} from '../services/downloads'
const props=defineProps<{composition?:import('../../shared/note-delivery').Composition;hideHistory?:boolean;copyRunId?:string;copyIndex?:number;topics?:string[];titleList?:boolean;assetIds:string[];disabled:boolean;media?:'images'|'video'|'pair'|'android';shortcutVideoJobIds?:string[];shortcutVideoJobId?:string;autoCreate?:boolean}>(),auth=useAuthStore()
const link=ref<CreatedDownload>(),url=ref(''),qr=ref(''),items=ref<DownloadLink[]>([]),busy=ref(false),revoking=ref(''),error=ref(''),message=ref('')
const mediaCopy={
 shortcut:{heading:'iPhone 实况照片交付',help:'扫码页可通过 Actions 快捷指令使用本条 H.264 MP4，默认使用成片首帧，已选封面按剪辑设置保存。首次使用请在手机上设置快捷指令。',button:'生成 iPhone 实况下载链接',file:'iPhone 实况',created:'iPhone 短期下载会话已创建'},
 android:{heading:'扫码下载Android文件',help:'分享Android动态照片、独立MP4和普通JPEG三个文件。',button:'生成Android文件下载链接',file:'Android文件',created:'下载链接已创建；持有链接的人可以下载Android文件'},
 pair:{heading:'扫码下载配对ZIP',help:'分享当前JPEG/MOV配对ZIP文件。',button:'生成配对ZIP下载链接',file:'配对ZIP',created:'下载链接已创建；持有链接的人可以下载配对ZIP文件'},
 video:{heading:'扫码下载原始视频',help:'分享当前原始MP4文件，不包含参考图片或文字。',button:'生成当前视频下载链接',file:'原始视频',created:'下载链接已创建；持有链接的人可以下载这个原始视频文件'},
 images:{heading:'扫码下载当前图片',help:'按当前顺序分享图片，不含文案。iPhone 扫码后可选一张或多张保存到相册。',button:'生成当前图片下载链接',file:'当前图片',created:'下载链接已创建；持有链接的人可以下载这份图片快照'},
}
const textOnly=computed(()=>props.copyRunId&&!props.assetIds.length)
const labels=computed(()=>props.shortcutVideoJobIds?.length?
 {...mediaCopy.shortcut,heading:'iPhone 实况照片 · '+props.shortcutVideoJobIds.length+' 张',help:props.shortcutVideoJobIds.length>1?'扫码后可预览所选视频，使用批量快捷指令按顺序保存。':mediaCopy.shortcut.help}:
 props.composition?{heading:'手机查看 · '+props.assetIds.length+' 张',file:'笔记',button:'重新生成链接',help:'仅包含当前选定的版本。请只分享给可信任的人。',created:'已生成当前内容的二维码'}:props.titleList?{heading:'已选标题 · '+props.topics?.length+' 条',file:'标题',button:'重新生成链接',help:'仅包含勾选的标题。',created:'已生成所选标题链接'}:props.topics?{heading:'已选话题 · '+props.topics.length+' 个',file:'话题',button:'重新生成链接',help:'',created:'已生成所选话题链接'}:
 props.copyRunId&&props.assetIds.length?{heading:'整篇笔记 · '+props.assetIds.length+' 张配图',file:'整篇笔记',button:'重新生成链接',help:'扫码可复制标题、正文及话题，并保存配图。',created:'已生成当前图文链接'}:
 props.copyRunId?{heading:'手机扫码查看',help:'',file:'文案',button:'重新生成链接',created:'已生成当前版本的文案链接'}:mediaCopy[props.shortcutVideoJobId?'shortcut':props.media??'images'])
let alive=true,epoch=0,historyTurn=0
watch(()=>JSON.stringify([props.assetIds,props.composition,props.shortcutVideoJobIds,props.shortcutVideoJobId,props.copyRunId,props.copyIndex]),()=>{epoch++;if(link.value)message.value=props.hideHistory?'图片已变更，请重新生成下载链接':'文件已变化，可在授权记录里管理旧链接';link.value=undefined;url.value='';qr.value=''})
async function history(){if(props.hideHistory)return;const turn=++historyTurn;try{const result=await downloadLinks();if(alive&&turn===historyTurn){items.value=result.items;if(link.value){const saved=items.value.find(i=>i.id===link.value!.id);if(saved)Object.assign(link.value,saved)}}}catch(e){if(alive&&turn===historyTurn)error.value=e instanceof Error?e.message:'无法查询授权记录'}}
async function create(){
 if(busy.value||props.disabled||(!props.assetIds.length&&!props.copyRunId))return
 const turn=epoch,ids=[...props.assetIds];busy.value=true;error.value='';message.value='';link.value=undefined;qr.value='';url.value=''
 try{
  const jobs=props.shortcutVideoJobIds
  const result=jobs?.length?(jobs.length===1?await createShortcutSession(jobs[0],auth.csrfToken):await createShortcutBatch(jobs,auth.csrfToken)):
   props.copyRunId?await createCopyLink(props.copyRunId,auth.csrfToken,ids,props.topics,props.copyIndex):props.shortcutVideoJobId?await createShortcutSession(props.shortcutVideoJobId,auth.csrfToken):await createDownload(ids,auth.csrfToken,props.composition)
  if(!alive||turn!==epoch){await revokeDownload(result.id,auth.csrfToken);if(alive)message.value='图片列表已变化，刚创建的链接已撤销，请重新生成';return}
  const target=result.downloadUrl,svg=await QRCode.toString(target,{type:'svg',errorCorrectionLevel:'M',margin:4,width:240})
  if(!alive||turn!==epoch){await revokeDownload(result.id,auth.csrfToken);if(alive)message.value='图片列表已变化，刚创建的链接已撤销，请重新生成';return}
  link.value=result;url.value=target;qr.value='data:image/svg+xml;charset=utf-8,'+encodeURIComponent(svg);message.value=labels.value.created
 }catch(e){if(alive)error.value=e instanceof Error?e.message:props.hideHistory?'创建结果未确认，请稍后联系管理员核对':'创建未确认，请刷新授权记录核对；不会自动重发'}finally{if(alive){busy.value=false;await history()}}
}
async function revoke(id:string){if(revoking.value)return;revoking.value=id;error.value='';try{await revokeDownload(id,auth.csrfToken);if(alive){if(link.value?.id===id){link.value=undefined;url.value='';qr.value=''}message.value='下载链接已撤销';await history()}}catch(e){if(alive)error.value=e instanceof Error?e.message:'撤销未确认，请刷新核对'}finally{if(alive)revoking.value=''}}
async function copy(){try{await navigator.clipboard.writeText(url.value);if(alive)message.value='下载链接已复制'}catch{if(alive)error.value='复制失败，可选中下方链接手动复制'}}

let autoStarted=false
function maybeAutoCreate(){if(autoStarted||!props.autoCreate||props.disabled||(!props.assetIds.length&&!props.copyRunId))return;autoStarted=true;void create()}
watch(()=>[props.disabled,props.assetIds.length],maybeAutoCreate)
onMounted(()=>{void history();maybeAutoCreate()});onBeforeUnmount(()=>{alive=false;epoch++;historyTurn++})
</script>
<template><section class="download-links" :aria-label="labels.heading"><h3>{{labels.heading}}</h3><p v-if="textOnly" class="data-help">持链接者无需登录即可查看当前{{labels.file}}。链接 24 小时有效，每次打开或刷新计一次。请只分享给信任的人。</p><p v-else class="data-help">{{labels.help}}持有链接的人无需登录即可下载，请只分享给信任的人。每次文件下载占用一次额度，文件传输中断也可能计入。</p><div class="data-actions"><button :class="autoCreate&&link?'text-button':'secondary-button'" :disabled="disabled||busy||(!assetIds.length&&!copyRunId)" @click="create">{{busy?'正在生成二维码…':autoCreate?'重新生成二维码':labels.button}}</button><button v-if="!hideHistory" class="text-button" :disabled="busy||!!revoking" @click="history">刷新下载授权记录</button></div><div v-if="link&&qr" class="download-link-result"><img :src="qr" width="240" height="240" :alt="labels.file+'下载二维码'"><p>{{linkDeadline(link.expiresAt)}} · 剩余{{textOnly?'查看':'文件下载'}}次数 {{link.remainingDownloads}} / {{link.maxDownloads}}</p><p><a :href="url" target="_blank" rel="noreferrer noopener">打开手机{{titleList?'标题页':topics?'话题页':textOnly?'文案页':'下载页'}}</a></p><input :aria-label="(media==='video'?'当前视频':labels.file)+'下载链接'" readonly :value="url"><div class="data-actions"><button class="secondary-button" @click="copy">复制下载链接</button><button class="text-button" :disabled="!!revoking" @click="revoke(link.id)">撤销当前链接</button></div></div><p v-if="message" role="status" class="data-success">{{message}}</p><p v-if="error" role="alert" class="data-error">{{error}}</p><details v-if="!hideHistory"><summary>下载授权记录（当前账号最近50条）</summary><p class="data-help">原始链接仅在创建时显示，丢失后可撤销并重建。图片调整不会更改已生成链接。</p><ul class="download-history"><li v-for="item in items" :key="item.id"><span>{{item.id.slice(0,8)}} · {{item.copy?'文案预览':item.assetIds.length+'个文件'}} · {{linkDeadline(item.expiresAt)}} · 剩余{{item.remainingDownloads}}次{{item.revokedAt?' · 已撤销':''}}</span><button class="text-button" :aria-label="'撤销下载授权'+item.id" :disabled="!!revoking||!!item.revokedAt" @click="revoke(item.id)">撤销</button></li></ul><p v-if="!items.length">暂无下载授权记录</p></details></section></template>
<style scoped>.download-links{margin-top:20px;padding:16px;border:1px solid var(--line,var(--lg-line));border-radius:16px;min-width:0}.download-link-result img{display:block;margin:auto;max-width:100%;height:auto;background:var(--lg-surface)}.download-link-result input{width:100%;min-width:0}.download-history{padding-left:18px;overflow-wrap:anywhere}.download-history li{margin:10px 0}.download-history button{margin-left:8px}</style>

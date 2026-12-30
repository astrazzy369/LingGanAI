<script setup lang="ts">
import {onBeforeUnmount,onMounted,ref} from 'vue'
import type {Decision} from '../services/decision'

const {options}=defineProps<{options:Decision}>()
const emit=defineEmits<{finish:[value:string|null]}>()
const dialog=ref<HTMLDialogElement>()
const text=ref('')
const action=()=>{if(!options.input||text.value.trim())emit('finish',text.value.trim())}
const cancel=()=>emit('finish',null)
const outside=ref(false)
function backdrop(e:PointerEvent){
 const rect=dialog.value!.getBoundingClientRect()
 return e.target===dialog.value&&(e.clientX<rect.left||e.clientX>rect.right||e.clientY<rect.top||e.clientY>rect.bottom)
}
onMounted(()=>{
 if(!dialog.value?.showModal){cancel();return}
 dialog.value.showModal()
})
onBeforeUnmount(()=>dialog.value?.close())
</script>

<template>
 <dialog ref="dialog" class="lg-decision" :data-tone="options.tone||'normal'" aria-labelledby="lg-decision-title"
  :aria-describedby="options.message||options.fields?.length?'lg-decision-detail':undefined"
  @cancel.prevent.stop="cancel" @keydown.stop @keyup.stop @close="cancel"
  @pointerdown="outside=backdrop($event)" @pointerup="outside&&backdrop($event)&&cancel()">
  <div class="heading">
   <span class="symbol" aria-hidden="true">
    <svg viewBox="0 0 24 24">
     <path v-if="options.tone==='danger'||options.tone==='warning'" d="M10.25 4a2 2 0 0 1 3.5 0l8 14A2 2 0 0 1 20 21H4a2 2 0 0 1-1.75-3zM12 9v4m0 3.5v.1"/>
     <path v-else-if="options.audit" d="M12 2 3.5 5.5V11c0 5.2 3.7 9.2 8.5 11 4.8-1.8 8.5-5.8 8.5-11V5.5zM8.5 11.8l2.3 2.4 4.9-5"/>
     <path v-else-if="options.input" d="M14 5H5a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-8M9 15l1-4 9-9 3 3-9 9z"/>
     <path v-else d="M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0ZM7.8 12l2.8 2.8 5.6-5.6"/>
    </svg>
   </span>
   <div class="titles">
    <span v-if="options.section" class="section">{{options.section}}</span>
    <h2 id="lg-decision-title">{{options.title}}</h2>
   </div>
   <button type="button" class="close" aria-label="关闭" @click="cancel"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 6 12 12M6 18 18 6"/></svg></button>
  </div>
  <div id="lg-decision-detail" class="detail">
   <p v-if="options.message">{{options.message}}</p>
   <dl v-if="options.fields?.length">
    <div v-for="([label,value],index) in options.fields" :key="index"><dt>{{label}}</dt><dd>{{value}}</dd></div>
   </dl>
   <label v-if="options.input">{{options.input}}<span class="count" aria-hidden="true">{{text.length}} / 160</span>
    <textarea v-model="text" maxlength="160" rows="3" placeholder="请输入核对结果或处理依据" autofocus />
   </label>
  </div>
  <div v-if="options.audit" class="audit">
   <svg viewBox="0 0 24 24" aria-hidden="true"><rect x="5" y="10" width="14" height="11" rx="2.5"/><path d="M8 10V7a4 4 0 0 1 8 0v3m-4 4v3"/></svg>
   本次操作将写入审计记录
  </div>
  <div class="buttons">
   <button type="button" class="back" :autofocus="!options.input" @click="cancel">{{options.cancel||'取消'}}</button>
   <button type="button" class="accept" :disabled="!!options.input&&!text.trim()" @click="action">{{options.action}}</button>
  </div>
 </dialog>
</template>

<style scoped>
:global(html:has(dialog.lg-decision[open])){overflow:hidden}
dialog.lg-decision{
 --accent:var(--lg-accent,#85e7f8);--face:#1b1c1f;
 width:min(440px,calc(100vw - 28px));max-width:none;max-height:calc(100dvh - 32px);
 background:var(--face);color:var(--lg-text,#f4f4f5);border:1px solid #ffffff24;
 padding:24px;border-radius:20px;margin:auto;box-shadow:0 25px 90px #0009,0 1px 0 #ffffff09 inset;
 font:14px/1.55 "Noto Sans SC","Microsoft YaHei","PingFang SC",sans-serif;letter-spacing:normal;
 box-sizing:border-box;overflow:auto;overscroll-behavior:contain;outline:none;overflow-wrap:anywhere
}
.lg-decision[open]{display:flex;flex-direction:column;gap:18px}
.lg-decision[data-tone=danger]{--accent:var(--lg-danger,#ff95a2)}
.lg-decision[data-tone=warning]{--accent:var(--lg-warn,#f1c480)}
.lg-decision::backdrop{background:#050609ad;backdrop-filter:blur(5px)}
.heading,.buttons,.audit,.symbol,.lg-decision button{display:flex;align-items:center}
.heading{gap:13px}
.symbol{width:44px;height:44px;flex:none;border-radius:14px;justify-content:center;color:var(--accent);
 background:color-mix(in srgb,var(--accent) 10%,transparent);border:1px solid color-mix(in srgb,var(--accent) 17%,transparent)}
svg{width:24px;height:24px;stroke:currentColor;stroke-width:1.8;fill:none;stroke-linecap:round;stroke-linejoin:round}
.titles{flex:1;min-width:0}
.section{display:block;color:var(--accent);font-size:12px;font-weight:550;margin-bottom:3px}
h2{font-size:19px;font-weight:650;line-height:1.42;color:inherit;margin:0;letter-spacing:.1px}
.lg-decision button{margin:0;justify-content:center;border:1px solid transparent;min-width:0;cursor:pointer;
 border-radius:10px;font:inherit;font-weight:600;line-height:1.2;transition:background .16s,filter .16s;color:inherit}
.lg-decision .close{width:32px;height:32px;flex:none;color:#aaaab3;background:none;align-self:flex-start;margin:-6px -6px 0 0;padding:0}
.close svg{width:19px;height:19px}
.lg-decision .close:hover{background:#ffffff10;color:white}
.detail{overflow:auto;overscroll-behavior:contain;min-height:54px;scrollbar-width:thin}
.detail p{margin:0;color:#cccdd5;font-size:14px;line-height:1.85;white-space:pre-line}
dl{background:#ffffff08;border:1px solid #ffffff12;padding:2px 15px;border-radius:12px;margin:0}
dl div{display:flex;align-items:baseline;gap:15px;padding:9px 0;font-size:13px}
dl div+div{border-top:1px solid #ffffff0f}
dt{flex:none;color:#adaeb8}
dd{flex:1;min-width:0;text-align:right;white-space:pre-wrap;line-height:1.65;font-variant-numeric:tabular-nums;margin:0}
.audit{gap:6px;color:#adaeb8;font-size:12px;margin-top:-5px}
.audit svg{width:15px;height:15px}
label{display:block;margin-top:14px;font-size:13px;color:#dcdde2}
.count{float:right;color:#adaeb8;font-variant-numeric:tabular-nums}
textarea{display:block;margin-top:7px;width:100%;box-sizing:border-box;resize:vertical;padding:11px 12px;font:inherit;color:white;background:#121316;border:1px solid #44464c;border-radius:10px}
.buttons{justify-content:flex-end;gap:10px;margin-top:4px}
.buttons button{min-height:42px;padding:9px 19px}
.lg-decision .back{background:#292a2e;border-color:#ffffff16;min-width:88px}
.lg-decision .accept{background:var(--accent);color:#0c171b;min-width:112px}
.lg-decision[data-tone=danger] .accept{background:#ce3853;color:#fff}
.lg-decision button:disabled{cursor:not-allowed;opacity:.45}
.buttons button:hover:not(:disabled){filter:brightness(1.13)}
.lg-decision button:focus-visible,textarea:focus{outline:2px solid var(--accent);outline-offset:-3px}
@media(max-width:480px){
 dialog.lg-decision{padding:20px;gap:16px;border-radius:16px}
 .heading{gap:10px}h2{font-size:17px}.symbol{width:38px;height:38px}
 .buttons button{flex:1;padding-inline:8px;min-height:45px}
}
@media(prefers-reduced-motion:no-preference){
 .lg-decision[open]{animation:lg-enter .17s ease-out}
 @keyframes lg-enter{from{opacity:0;transform:translateY(6px) scale(.985)}}
}
</style>

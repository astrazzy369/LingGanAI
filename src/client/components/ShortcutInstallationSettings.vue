<script setup lang="ts">
import {onMounted,ref} from 'vue'
import {useAdmin} from '../services/admin'
import {parseShortcutInstallUrls,type ShortcutInstallUrls} from '../../shared/shortcut-installation'
type Detail={value:ShortcutInstallUrls;version:number;source:string}
const {loading,busy,error,message,read,load,action,mutate}=useAdmin()
const detail=ref<Detail>(),single=ref(''),batch=ref('')
function adopt(){if(detail.value){single.value=detail.value.value.single;batch.value=detail.value.value.batch}}
async function refresh(reset=false){await load(async()=>{detail.value=await read<Detail>('/admin/shortcut-installation');if(reset)adopt()})}
async function save(){await action(async()=>{
 if(!detail.value)throw Error('请先读取当前设置')
 const value=parseShortcutInstallUrls({single:single.value,batch:batch.value})
 detail.value=await mutate<Detail>('/admin/shortcut-installation',{value,expectedVersion:detail.value.version});adopt()
},'快捷指令安装链接已保存，下载页刷新后生效')}
onMounted(()=>void refresh(true))
</script>
<template><section class="glass-panel data-section shortcut-install-admin">
 <h2>iPhone 快捷指令安装链接</h2>
 <p>分别填写「灵感Live图保存」和「灵感Live批量保存」的 iCloud 分享链接。空白表示不显示该版本的安装按钮，手机仍可查看手动设置教程。</p>
 <p v-if="detail?.source==='invalid'" role="alert">原配置无法识别，已暂停安装入口；请重新填写两个链接并保存。</p>
 <form @submit.prevent="save">
  <label>单张快捷指令<input v-model="single" type="url" maxlength="300" autocomplete="off" placeholder="https://www.icloud.com/shortcuts/…" :disabled="!detail||busy||loading"></label>
  <label>批量快捷指令<input v-model="batch" type="url" maxlength="300" autocomplete="off" placeholder="https://www.icloud.com/shortcuts/…" :disabled="!detail||busy||loading"></label>
  <p class="data-help">请使用已在 iPhone 验证过的两个不同分享链接。安装后名称须与上述名称一致。此设置只控制安装入口。</p>
  <div class="data-actions"><button type="submit" class="primary" :disabled="!detail||busy||loading">保存安装链接</button><button type="button" class="secondary-button" :disabled="busy||loading" @click="refresh(false)">读取最新版本（保留输入）</button><button type="button" class="secondary-button" :disabled="!detail||busy||loading" @click="adopt">用已读取的配置替换输入</button></div>
 </form>
 <p v-if="detail" class="data-help">配置版本 {{detail.version}} · {{detail.source==='environment'?'当前使用本地环境配置':detail.source==='database'?'当前使用主数据库配置':'配置需要修正'}}</p>
 <p v-if="error" class="data-error" role="alert">{{error}}</p><p v-if="message" class="data-success" role="status">{{message}}</p>
</section></template>
<style scoped>.shortcut-install-admin{padding:24px;margin:20px 0}.shortcut-install-admin label{display:flex;flex-direction:column;gap:8px;margin:16px 0}.shortcut-install-admin input{font:inherit;padding:10px;border:1px solid var(--lg-line);border-radius:8px;max-width:760px;width:100%;box-sizing:border-box}.shortcut-install-admin p{line-height:1.7}</style>

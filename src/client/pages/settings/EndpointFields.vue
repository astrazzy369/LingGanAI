<script setup lang="ts">
import {ref,watch} from 'vue'
import {type EndpointDraft} from '../../services/providers'
const draft=defineModel<EndpointDraft>({required:true})
defineProps<{replace?:boolean}>()
const hosts=ref(draft.value.mediaHosts.join(', '))
watch(hosts,value=>draft.value.mediaHosts=[...new Set(value.split(/[\s,，]+/).filter(Boolean))])
watch(()=>draft.value.auth,value=>{if(value==='none')draft.value.key=''})
</script>

<template>
 <div class="endpoint-fields">
  <label>API 地址<input v-model.trim="draft.baseUrl" aria-label="API 地址" type="url" autocomplete="off" autocapitalize="off" spellcheck="false" required placeholder="https://api.example.com/v1"></label>
  <small>填写包含版本路径的基础地址。更改地址前请核对域名，密钥和创作素材会发送至该接口。</small>
  <label v-if="draft.auth!=='none'">API Key
   <input v-model="draft.key" type="password" :aria-label="replace?'替换 API Key':'新 API Key'" autocomplete="new-password" autocapitalize="off" spellcheck="false" minlength="8" maxlength="512" placeholder="粘贴个人密钥" required>
  </label>
  <label v-if="!replace">接口备注（选填）<input v-model="draft.name" aria-label="新 Key 名称" maxlength="60" placeholder="留空使用接口域名"></label>
  <details :open="draft.auth!=='bearer'||!!draft.mediaHosts.length">
   <summary>鉴权与媒体下载</summary>
   <label>鉴权方式<select v-model="draft.auth" aria-label="鉴权方式">
    <option value="bearer">Bearer Token</option>
    <option value="x-api-key">X-API-Key</option>
    <option value="api-key">API-Key</option>
    <option value="none">无需密钥</option>
   </select></label>
   <label>允许的媒体域名（选填）<input v-model="hosts" aria-label="允许的媒体域名" placeholder="cdn.example.com" autocapitalize="off" autocomplete="off" spellcheck="false"></label>
   <small>多个域名用逗号分隔，仅填写可信的图片和视频下载域名。外部接口使用 HTTPS。本机 HTTP 接口需部署者设置 COMMUNITY_LOCAL_API_ORIGINS 后启用。</small>
  </details>
 </div>
</template>
<style scoped>
.endpoint-fields,.endpoint-fields label{display:grid;grid-template-columns:minmax(0,1fr);gap:9px;min-width:0}
.endpoint-fields label{gap:6px;font-size:13px;color:var(--lg-secondary)}
.endpoint-fields :is(input,select){min-width:0;width:100%;box-sizing:border-box;height:40px;padding:0 10px;border:1px solid var(--lg-line);border-radius:9px;background:var(--lg-field);color:var(--lg-text);font:inherit}
.endpoint-fields small{font-size:12px;line-height:1.5;color:var(--lg-muted);overflow-wrap:anywhere}
.endpoint-fields details{border-top:1px solid var(--lg-line);padding:10px 0 0;font-size:13px}
.endpoint-fields details>*+*{margin-top:10px;display:grid}
.endpoint-fields summary{cursor:pointer;color:var(--lg-accent);user-select:none}
</style>

<script setup lang="ts">
import {ref} from 'vue'
import {api} from '../services/auth'
import {useAuthStore} from '../stores/auth'

interface Config {
 protocol:'http'|'https'
 host:string
 port:string
 path:string
 username:string
 version:number|null
 mediaJobId:string|null
 password?:string
}
const props=defineProps<{mediaJobId:string;disabled:boolean}>()
const auth=useAuthStore()
const config=ref<Config>(),password=ref(''),busy=ref(false),error=ref(''),status=ref('')
const confirmReset=ref(false)
async function load(event:Event){
 if(!(event.currentTarget as HTMLDetailsElement).open||busy.value)return
 error.value='';busy.value=true
 try{
  const result=await api<Config>('/photosync')
  if(config.value?.version!==result.version)password.value=''
  config.value=result
 }catch(e){error.value=e instanceof Error?e.message:'无法读取 PhotoSync 接收箱'}
 finally{busy.value=false}
}
async function send(rotateVersion?:number){
 if(busy.value||props.disabled)return
 confirmReset.value=false;busy.value=true;error.value='';status.value=''
 try{
  const result=await api<Config>('/photosync',{method:'POST',csrf:auth.csrfToken,body:{mediaJobId:props.mediaJobId,rotateVersion}})
  if(result.password||config.value?.version!==result.version)password.value=result.password??''
  config.value=result
  status.value='当前 JPEG 和 MOV 已放入接收箱'
 }catch(e){error.value=e instanceof Error?e.message:'无法发送到 PhotoSync 接收箱'}
 finally{busy.value=false}
}
async function copyPassword(){
 try{await navigator.clipboard.writeText(password.value);status.value='接收密码已复制'}
 catch{status.value='可选中下方接收密码手动复制'}
}
</script>

<template>
 <details class="photosync-inbox" @toggle="load">
  <summary>WebDAV 文件接收</summary>
  <p class="data-help">接收箱只显示最近发送的一组 JPEG 和 MOV。iPhone 真机经此入口接收时，两份文件未合成实况照片。</p>
  <div class="data-actions">
   <button type="button" class="secondary-button" :disabled="busy||disabled" @click="send()">
    {{config?.version?'发送到 PhotoSync':'创建接收箱并发送'}}
   </button>
   <button v-if="config?.version&&!confirmReset" type="button" class="text-button" :disabled="busy||disabled" @click="confirmReset=true">重置接收密码</button>
  </div>
  <div v-if="confirmReset&&config?.version">
   <p class="data-help">重置后，需要在 iPhone 的 PhotoSync 中更新密码。</p>
   <div class="data-actions">
    <button type="button" class="secondary-button" :disabled="busy||disabled" @click="send(config.version)">确认重置并发送当前配对</button>
    <button type="button" class="text-button" @click="confirmReset=false">取消</button>
   </div>
  </div>
  <p v-if="error" class="data-error" role="alert">{{error}}</p>
  <p v-if="status" role="status">{{status}}</p>
  <template v-if="config?.version">
   <p v-if="!status&&config.mediaJobId===mediaJobId" class="data-help">当前配对已在接收箱中。</p>
   <p class="data-help">PhotoSync → 设置 → 配置 → WebDAV → 添加配置</p>
   <dl>
    <dt>协议</dt><dd>{{config.protocol.toUpperCase()}}</dd>
    <dt>服务器</dt><dd>{{config.host}}</dd>
    <dt>端口</dt><dd>{{config.port}}</dd>
    <dt>目录</dt><dd>{{config.path}}</dd>
    <dt>登录名</dt><dd>{{config.username}}</dd>
    <template v-if="password">
     <dt>接收密码</dt><dd><input aria-label="接收密码" :value="password" readonly @focus="($event.target as HTMLInputElement).select()">
      <button type="button" class="text-button" @click="copyPassword">复制密码</button>
     </dd>
    </template>
   </dl>
   <p v-if="password" class="data-help">接收密码仅在创建或重置后显示，请填入 PhotoSync。</p>
   <p class="data-help">在 PhotoSync 点红色传输按钮 → 接收 → WebDAV → 下载 → 全部。</p>
  </template>
 </details>
</template>

<style scoped>
.photosync-inbox{margin:14px 0}
summary{cursor:pointer;font-weight:650}
dl{display:grid;grid-template-columns:max-content minmax(0,1fr);gap:6px 12px;margin:12px 0}
dd{margin:0;overflow-wrap:anywhere}
input{box-sizing:border-box;width:min(100%,32ch)}
</style>

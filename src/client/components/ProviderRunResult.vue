<script setup lang="ts">
import {modelTitle} from "../services/providers"
import {ref,watch} from 'vue'
import {api} from '../services/auth'
import {imageUrl,type Asset} from '../services/business'
import type {ProviderRun} from '../services/providers'
const props=defineProps<{run:ProviderRun}>(),asset=ref<Asset>()
let generation=0
watch(()=>props.run.result?.assetId,async id=>{const g=++generation;asset.value=undefined;if(typeof id!=='string')return;try{const value=await api<Asset>('/assets/'+encodeURIComponent(id));if(g===generation)asset.value=value}catch{}},{immediate:true})
</script>
<template><section class="provider-result"><h3>本次调用结果</h3><p>状态：{{run.status}} · 模型：{{modelTitle(run.modelId)}}</p><p class="data-help">本地请求：{{run.id}} · 供应商请求：{{run.providerRequestId??'未返回'}}</p><p v-if="run.promptVersionId" class="data-help">提示词版本：{{run.promptVersionId}}</p><p v-if="run.errorMessage" class="data-error">{{run.errorMessage}}</p><template v-if="run.result?.assetId"><img v-if="asset?.available" class="provider-image" :src="imageUrl(asset.id)" alt="模型能力探测返回的图片"><p v-else>图片尚未加载、已到期或不可用</p><a v-if="asset?.available" class="secondary-button" :href="'/api/v1/assets/'+asset.id+'/download'">下载探测图片</a><p v-if="asset" class="data-help">服务器保存至 {{new Date(asset.expiresAt).toLocaleString('zh-CN')}}</p></template><pre v-else-if="run.result" class="provider-json">{{JSON.stringify(run.result,null,2)}}</pre><p v-if="run.usage" class="data-help">输入Token：{{run.usage.inputTokens??'供应商未返回'}} · 输出Token：{{run.usage.outputTokens??'供应商未返回'}} · 总Token：{{run.usage.totalTokens??'供应商未返回'}}</p><p class="data-help">不推算人民币费用。探测输出不自动保存为业务作品。</p></section></template>

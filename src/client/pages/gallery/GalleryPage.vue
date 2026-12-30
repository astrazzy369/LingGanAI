<script setup lang="ts">
import {useRoute} from 'vue-router'
import {api} from '../../services/auth'
import {useAuthStore} from '../../stores/auth'
import GalleryBrowser from './GalleryBrowser.vue'
const auth=useAuthStore(),route=useRoute()
const request=<T,>(path:string,body?:unknown)=>api<T>(path,body===undefined?{}:{method:'POST',body,csrf:auth.csrfToken})
function paid(){void auth.refresh().catch(()=>{})}
</script>
<template>
 <GalleryBrowser :request="request" :can-edit="auth.canOpen('/app/commerce')" :board-key="typeof route.query.board==='string'?route.query.board:undefined" @paid="paid"/>
</template>

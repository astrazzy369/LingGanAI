<script setup lang="ts">
import {onMounted,ref} from 'vue'
import {useAdmin,date,query,type Page} from '../../services/admin'
import AdminPager from './AdminPager.vue'
import AdminState from './AdminState.vue'
const props=defineProps<{id:string}>()
interface Redemption {userId:string;email:string;redeemedAt:number}
const detail=ref<Page<Redemption>&{unattributed:number}>(),offset=ref(0)
const {read,load,loading,error}=useAdmin()
async function refresh(at=offset.value){
  await load(async()=>{
    detail.value=await read('/admin/invites/'+encodeURIComponent(props.id)+'/redemptions'+query({offset:at,limit:20}))
    offset.value=at
  })
}
onMounted(()=>refresh())
</script>
<template>
  <section aria-label="邀请码使用明细">
    <AdminState :loading="loading" :error="error" @retry="refresh()"/>
    <template v-if="detail">
      <ul v-if="detail.items.length">
        <li v-for="use in detail.items" :key="use.userId">{{use.email}}<small>{{date(use.redeemedAt)}}</small></li>
      </ul>
      <p v-if="detail.unattributed">有 {{detail.unattributed}} 次历史使用仅保留了计数。</p>
      <AdminPager v-if="offset||detail.nextOffset!==null" :offset="offset" :next-offset="detail.nextOffset" :loading="loading" @page="refresh"/>
    </template>
  </section>
</template>

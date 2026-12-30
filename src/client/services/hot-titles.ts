import {ref,watch,onBeforeUnmount} from 'vue'
import {api} from './auth'
import {useAuthStore} from '../stores/auth'
export interface HotTitle{privateTitle?:number;id:string;title:string;categoryId:string;category:string;favorite:number;favorites:number}
export interface ManagedTitle extends HotTitle{version:number;published:number;lastFavorite:number|null;enabled:number}
export interface TitleCategory{id:string;name:string;people?:number;titles?:number;favorites?:number;enabled?:number}
export function useHotTitles(admin=false){
 const auth=useAuthStore(),owner=auth.user?.id
 const canMaintain=ref(false),privateTab=ref(false)
 const q=ref(''),category=ref(''),sort=ref('latest'),favorites=ref(false),page=ref(1)
 const items=ref<ManagedTitle[]>([]),categories=ref<TitleCategory[]>([]),total=ref(0),size=ref(24)
 const loading=ref(false),issue=ref(''),pending=ref(''),path=admin?'/admin/hot-titles':'/hot-titles'
 let turn=0,timer:ReturnType<typeof setTimeout>,abort:AbortController|undefined
 function cancel(){turn++;clearTimeout(timer);abort?.abort()}
 async function refresh(){
  cancel()
  if(auth.user?.id!==owner)return
  const t=turn
  abort=new AbortController()
  loading.value=true;issue.value=''
  const query=new URLSearchParams({category:category.value,q:q.value,sort:sort.value,page:String(page.value),favorites:favorites.value?'1':'0'})
  query.set('offset',String((page.value-1)*24))
  try{
   const data=await api<{canMaintain?:boolean;items:ManagedTitle[];categories:TitleCategory[];size:number;total:number}>((privateTab.value?path+'/variants/favorites':path)+'?'+query,{signal:abort.signal})
   if(t!==turn)return
   if(!privateTab.value){canMaintain.value=!!data.canMaintain;categories.value=data.categories}
   total.value=data.total;size.value=data.size
   if(!data.items.length&&page.value>1){page.value=Math.max(1,Math.ceil(total.value/size.value));return}
   items.value=data.items
  }catch(e){if(t===turn){items.value=[];issue.value=e instanceof Error?e.message:'标题加载失败'}}
  finally{if(t===turn)loading.value=false}
 }
 async function toggle(item:HotTitle){
  if(pending.value||owner!==auth.user?.id)return
  pending.value=item.id
  try{
   if(item.privateTitle)await api(path+'/variants/favorites/'+item.id,{method:'DELETE',csrf:auth.csrfToken})
   else await api(path+'/'+item.id,{method:'PUT',csrf:auth.csrfToken,body:{favorite:!item.favorite}})
   await refresh()
  }catch(e){issue.value=e instanceof Error?e.message:'收藏未完成'}
  finally{pending.value=''}
 }
 watch([category,sort,favorites,q,privateTab],(_,old)=>{
  cancel();loading.value=true
  if(page.value!==1)page.value=1
  else if(old[3]!==q.value)timer=setTimeout(refresh,220)
  else void refresh()
 })
 watch(page,refresh,{immediate:true})
 watch(()=>auth.identityEpoch,()=>{cancel();canMaintain.value=false;items.value=[];categories.value=[];total.value=0;if(auth.user?.id===owner)void refresh()},{flush:'sync'})
 onBeforeUnmount(cancel)
 return {privateTab,canMaintain,path,items,categories,q,sort,category,favorites,page,total,size,loading,issue,pending,toggle,refresh}
}

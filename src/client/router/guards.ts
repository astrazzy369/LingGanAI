import type { Router } from 'vue-router'
import type { useAuthStore } from '../stores/auth'
export function installAuthGuards(router:Router,auth:ReturnType<typeof useAuthStore>){
 router.beforeEach(async (to,from)=>{
  if(!to.meta.requiresAuth)return
  // Only reuse a positive identity for ordinary navigation. Backend checks every operation.
  const age=Date.now()-auth.verifiedAt
  const reuse=to.path.startsWith('/app/')&&!to.meta.requiresAdmin&&!auth.privacyBlocked&&auth.ready&&
   auth.user&&age>=0&&age<20000&&auth.canEnter(to.path)&&!/^\/app\/settings(\/|$)/.test(to.path)
  const user=reuse?auth.user:await auth.refresh()
  if(!user)return{path:to.meta.requiresAdmin?'/admin/login':'/login',query:{redirect:to.fullPath}}
  if(to.meta.requiresAdmin&&user.role!=='admin')return'/forbidden'
  if(!auth.canEnter(to.path)&&from?.path.startsWith('/app/')&&!(user.membershipExpiresAt!=null&&user.membershipExpiresAt<=Date.now()))return auth.denied()
  if(!auth.canEnter(to.path))return {path:'/forbidden',query:{reason:user.membershipExpiresAt!=null&&user.membershipExpiresAt<=Date.now()?'expired':'membership'}}
 })
}

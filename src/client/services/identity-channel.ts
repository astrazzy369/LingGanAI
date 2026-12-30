import {installRequestScope} from './account-request'
import {api,ApiError,type Identity,type User} from './auth'
interface AuthState{user:User|null;privacyBlocked:boolean;identityEpoch:number;identityRevision:number;accept(identity:Identity):void;clear(notify?:boolean):void}
let channel:BroadcastChannel|undefined
function bus(){return channel??=new BroadcastChannel('linggan-account-identity')}
export function publishIdentity(userId:string|null){if(typeof window!=='undefined'&&typeof BroadcastChannel!=='undefined')bus().postMessage({type:'identity-changed',userId})}
export function installIdentitySync(auth:AuthState){
 let checking=false,generation=0
 function invalidate(signedOut=false){
  generation++
  auth.privacyBlocked=true
  auth.clear()
  const workbench=window.location.pathname.startsWith('/app/')
  window.location.replace(signedOut&&workbench?'/app/home':'/login?accountChanged=1')
 }
 installRequestScope(auth,invalidate)
 async function verify(){if(checking||!auth.user||auth.privacyBlocked)return;checking=true;const previous=auth.user.id,epoch=generation,identityRevision=auth.identityRevision
  try{const identity=await api<Identity>('/auth/me');if(epoch!==generation||identityRevision!==auth.identityRevision||auth.privacyBlocked)return;if(identity.user.id!==previous)invalidate();else auth.accept(identity)}catch(error){if(epoch===generation&&identityRevision===auth.identityRevision&&error instanceof ApiError&&error.status===401)invalidate(true)}finally{checking=false}
 }
 if(typeof BroadcastChannel!=='undefined')bus().addEventListener('message',event=>{
  if(event.data?.type!=='identity-changed')return
  if(event.data.userId!==(auth.user?.id??null))invalidate(event.data.userId===null);else void verify()
 })
 window.addEventListener('focus',()=>{void verify()})
 document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='visible')void verify()})
 window.addEventListener('pageshow',event=>{if(event.persisted)void verify()})
}

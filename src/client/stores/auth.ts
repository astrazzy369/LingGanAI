import {pageModule} from '../../../shared/module-access'
import {clearPreviewMemory} from '../services/preview-memory'
import {publishIdentity} from '../services/identity-channel'
import { defineStore } from 'pinia'
import { api,ApiError,type User,type Identity } from '../services/auth'
export const useAuthStore=defineStore('auth',{
 state:()=>({user:null as User|null,csrfToken:'',ready:false,privacyBlocked:false,identityEpoch:0,identityRevision:0,verifiedAt:0}),
 actions:{
  denied(){if(typeof window!=='undefined')window.dispatchEvent(new Event('lg-member-denied'));return false},
  allow(path:string){return this.canOpen(path)||this.denied()},
  canEnter(path:string){
   return this.canOpen(path)||(pageModule(path)==='wash'&&!!this.user?.modules?.includes('provenance')&&(this.user.membershipExpiresAt==null||this.user.membershipExpiresAt>Date.now()))
  },
  canOpen(path:string){const feature=pageModule(path);return !feature||this.user?.role==='admin'||!!(this.user?.modules?.includes(feature)&&(feature==='works'||this.user.membershipExpiresAt==null||this.user.membershipExpiresAt>Date.now()))},
  accept(identity:Identity){
   // A focus check updates membership data without switching sessions. Only
   // invalidate workspace operations when the actual session or role changes.
   this.identityRevision++
   if(this.user?.id!==identity.user.id||this.user.role!==identity.user.role||this.csrfToken!==identity.csrfToken){clearPreviewMemory();this.identityEpoch++}
   this.verifiedAt=Date.now();this.user=identity.user;this.csrfToken=identity.csrfToken;this.ready=true;this.privacyBlocked=false
  },
  clear(notify=false){clearPreviewMemory();this.identityRevision++;this.identityEpoch++;this.verifiedAt=0;this.user=null;this.csrfToken='';this.ready=true;if(notify)publishIdentity(null)},
  async refresh(){const revision=this.identityRevision;try{const identity=await api<Identity>('/auth/me');if(revision===this.identityRevision){if(this.user&&this.user.id!==identity.user.id){this.privacyBlocked=true;this.clear();if(typeof window!=='undefined')window.location.replace('/login?accountChanged=1')}else this.accept(identity)}}catch(error){if(revision!==this.identityRevision)return this.user;if(error instanceof ApiError&&error.status===401)this.clear();else throw error}return this.user},
  async login(input:{email:string;password:string;admin:boolean;totp:string;emailCode?:string},signal?:AbortSignal){this.accept(await api<Identity>('/auth/login',{method:'POST',body:input,signal}));publishIdentity(this.user!.id)},
  async register(input:{email:string;password:string;code:string;inviteCode:string},signal?:AbortSignal){
    this.accept(await api<Identity>('/auth/register',{method:'POST',body:input,signal}))
    publishIdentity(this.user!.id)},
  async logout(){try{await api('/auth/logout',{method:'POST',body:{},csrf:this.csrfToken})}catch(error){if(!(error instanceof ApiError&&error.status===401))throw error}this.clear(true)},
 },
})

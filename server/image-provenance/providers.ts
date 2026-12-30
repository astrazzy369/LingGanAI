import {waitMs} from '../providers/runtime'
import type {Env} from '../../src/worker/env'
import type {ProviderResult} from '../../src/shared/image-provenance'
import {readBytes} from '../http/body'
export type DetectionProvider='openai'|'google'
export function detectionConfig(env:Env){return {local:{available:true,engine:'c2pa-web@0.17.3',scope:'browser_local'},openai:{configured:!!env.OPENAI_CONTENT_PROVENANCE_API_KEY},google:{configured:!!env.GOOGLE_VERIFY_PROJECT_ID&&!!env.GOOGLE_VERIFY_SERVICE_ACCOUNT,access:'requires_allowlist'},manualUrl:'https://synthid.com/'}}
export class DetectionError extends Error{constructor(readonly code:string,readonly status:'provider_unavailable'|'failed'|'unknown'){super(code)}}
const text=(v:unknown,max=160)=>typeof v==='string'?v.slice(0,max).replace(/[\x00-\x1f\x7f]/g,''):''
const strings=(v:unknown)=>Array.isArray(v)?v.filter(s=>typeof s==='string').slice(0,30).map(s=>text(s)):[]
export function normalizeOpenAI(value:any):ProviderResult{
 if(value?.object!=='content_provenance_check'||!Array.isArray(value.results)||!value.results.length||value.results.length>8)throw new DetectionError('INVALID_PROVIDER_RESPONSE','unknown')
 const signals:NonNullable<ProviderResult['signals']>=value.results.map((r:any)=>{
  if(!r||!['c2pa','synthid'].includes(r.type)||!['detected','not_detected'].includes(r.outcome)||r.validation_state!=null&&!['trusted','untrusted','invalid'].includes(r.validation_state))throw new DetectionError('INVALID_PROVIDER_RESPONSE','unknown')
  return {type:r.type,outcome:r.outcome,...(r.validation_state?{validationState:r.validation_state}:{}),issuer:text(r.issuer),model:text(r.model),generatedAt:text(r.generated_at,60)}
 })
 return {status:'completed',signals,checkedAt:Date.now()}
}
export function normalizeGoogle(value:any):ProviderResult{
 if(!value||!['VERY_LOW','LOW','MEDIUM','HIGH','VERY_HIGH'].includes(value.aiGeneratedLikelihood)||value.c2pa!==undefined&&!Array.isArray(value.c2pa))throw new DetectionError('INVALID_PROVIDER_RESPONSE','unknown')
 return {status:'completed',likelihood:value.aiGeneratedLikelihood,modelVersion:text(value.modelVersion),responseId:text(value.responseId),checkedAt:Date.now(),c2pa:(value.c2pa??[]).slice(0,20).map((r:any)=>{
  if(!r||typeof r.outcome!=='string'||r.outcome.length>80)throw new DetectionError('INVALID_PROVIDER_RESPONSE','unknown')
  const m=r.manifest??{};return {outcome:text(r.outcome,80),creationTypes:strings(m.creationTypes),actions:strings(m.actions),signerOrganization:text(m.signerOrganization),signerCommonName:text(m.signerCommonName),claimGenerator:text(m.claimGenerator),signTime:text(m.signTime,60)}
 })}
}
const b64=(bytes:Uint8Array)=>{let s='';for(let n=0;n<bytes.length;n+=16384)s+=String.fromCharCode(...bytes.subarray(n,n+16384));return btoa(s)}
const url64=(bytes:Uint8Array)=>b64(bytes).replace(/=/g,'').replace(/\+/g,'-').replace(/\//g,'_')
async function googleToken(env:Env){
 let account:any;try{account=JSON.parse(env.GOOGLE_VERIFY_SERVICE_ACCOUNT??'')}catch{throw new DetectionError('GOOGLE_IDENTITY_NOT_CONFIGURED','provider_unavailable')}
 if(typeof account.client_email!=='string'||!account.client_email.endsWith('.iam.gserviceaccount.com')||typeof account.private_key!=='string')throw new DetectionError('GOOGLE_IDENTITY_NOT_CONFIGURED','provider_unavailable')
 const enc=new TextEncoder(),now=Math.floor(Date.now()/1000),header=url64(enc.encode(JSON.stringify({alg:'RS256',typ:'JWT'}))),payload=url64(enc.encode(JSON.stringify({iss:account.client_email,scope:'https://www.googleapis.com/auth/cloud-platform',aud:'https://oauth2.googleapis.com/token',iat:now,exp:now+600}))),unsigned=header+'.'+payload
 try{
  const pem=account.private_key.replace(/-----BEGIN PRIVATE KEY-----|-----END PRIVATE KEY-----|\s/g,''),key=await crypto.subtle.importKey('pkcs8',Uint8Array.from(atob(pem),c=>c.charCodeAt(0)),{name:'RSASSA-PKCS1-v1_5',hash:'SHA-256'},false,['sign'])
  const signature=await crypto.subtle.sign('RSASSA-PKCS1-v1_5',key,enc.encode(unsigned)),response=await fetch('https://oauth2.googleapis.com/token',{method:'POST',redirect:'error',signal:AbortSignal.timeout(await waitMs(env,'detection')),headers:{'Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams({grant_type:'urn:ietf:params:oauth:grant-type:jwt-bearer',assertion:unsigned+'.'+url64(new Uint8Array(signature))})})
  const raw=await readBytes(response,16384),data=JSON.parse(new TextDecoder().decode(raw));if(!response.ok||typeof data.access_token!=='string'||data.access_token.length>8192)throw Error('INVALID_TOKEN')
  return data.access_token as string
 }catch{throw new DetectionError('GOOGLE_AUTH_FAILED','provider_unavailable')}
}
export async function runDetectionProvider(env:Env,provider:DetectionProvider,bytes:Uint8Array,mime:string,beforeSubmit?:()=>Promise<void>){
 const config=detectionConfig(env)
 if(!config[provider].configured)throw new DetectionError('PROVIDER_NOT_CONFIGURED','provider_unavailable')
 let request:Request
 if(provider==='openai'){
  const body=new FormData();body.append('file',new Blob([bytes as BlobPart],{type:mime}),'image'+({'image/jpeg':'.jpg','image/png':'.png','image/webp':'.webp'}[mime]??''))
  request=new Request('https://api.openai.com/v1/content_provenance_checks',{method:'POST',redirect:'error',signal:AbortSignal.timeout(await waitMs(env,'detection')),headers:{Authorization:'Bearer '+env.OPENAI_CONTENT_PROVENANCE_API_KEY},body})
 }else{
  if(!/^[a-z][a-z0-9-]{4,62}$/.test(env.GOOGLE_VERIFY_PROJECT_ID??''))throw new DetectionError('GOOGLE_PROJECT_INVALID','provider_unavailable')
  const token=await googleToken(env)
  request=new Request(`https://aiplatform.googleapis.com/v1/projects/${env.GOOGLE_VERIFY_PROJECT_ID}/locations/global/publishers/google/models/ai-content-detection:detectContent`,{method:'POST',redirect:'error',signal:AbortSignal.timeout(await waitMs(env,'detection')),headers:{Authorization:'Bearer '+token,'X-Goog-User-Project':env.GOOGLE_VERIFY_PROJECT_ID!,'Content-Type':'application/json'},body:JSON.stringify({content:{parts:[{inlineData:{mimeType:mime,data:b64(bytes)}}]}})})
 }
 let response:Response
 if(beforeSubmit)await beforeSubmit()
 try{response=await fetch(request)}catch{throw new DetectionError('PROVIDER_REQUEST_UNKNOWN','unknown')}
 if(!response.ok){await response.body?.cancel();throw new DetectionError('PROVIDER_HTTP_'+response.status,[401,403,404].includes(response.status)?'provider_unavailable':[400,413,415,429,503,504].includes(response.status)?'failed':'unknown')}
 try{const raw=await readBytes(response,65536,request.signal),value=JSON.parse(new TextDecoder().decode(raw));return provider==='openai'?normalizeOpenAI(value):normalizeGoogle(value)}catch(e){if(e instanceof DetectionError)throw e;throw new DetectionError('INVALID_PROVIDER_RESPONSE','unknown')}
}

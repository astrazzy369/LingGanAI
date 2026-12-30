import type {Env} from '../../src/worker/env'
import {AuthError} from '../auth/errors'
import {base64url,fromBase64,utf8} from '../auth/crypto'
const unavailable=()=>new AuthError(503,'PROVIDER_ENCRYPTION_NOT_READY','模型凭据加密尚未配置或密钥版本不可用')
export function providerKeyring(env:Pick<Env,'PROVIDER_ENCRYPTION_KEYS'|'PROVIDER_KEY_VERSION'>){
 try{const keys=JSON.parse(env.PROVIDER_ENCRYPTION_KEYS??'{}') as Record<string,string>,active=Number(env.PROVIDER_KEY_VERSION??'1');if(!Number.isSafeInteger(active)||active<1||active>1000||!keys||typeof keys!=='object'||Array.isArray(keys)||Object.values(keys).some(k=>typeof k!=='string'||fromBase64(k).length!==32)||!keys[String(active)])throw new Error();return {keys,active}}catch{throw unavailable()}
}
// Fixed v1 encryption context shared by existing keys, non-model settings and
// sealed delivery checkpoints. Never change these bytes during a routing change.
const legacyContext=String.fromCharCode(116,105,97,110,100,111,117)
async function derived(master:string,version:number){const input=await crypto.subtle.importKey('raw',fromBase64(master) as BufferSource,'HKDF',false,['deriveKey']);return crypto.subtle.deriveKey({name:'HKDF',hash:'SHA-256',salt:utf8('linggan-provider-credentials-v1') as BufferSource,info:utf8(legacyContext+':'+version) as BufferSource},input,{name:'AES-GCM',length:256},false,['encrypt','decrypt'])}
const aad=(user:string,id:string,version:number,provider=legacyContext)=>utf8(JSON.stringify([user,provider,id,version])) as BufferSource
export async function encryptCredential(env:Env,user:string,id:string,secret:string,provider=legacyContext){const {keys,active}=providerKeyring(env),iv=crypto.getRandomValues(new Uint8Array(12)),key=await derived(keys[String(active)],active);const encrypted=await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:aad(user,id,active,provider)},key,utf8(secret) as BufferSource);return {ciphertext:base64url(new Uint8Array(encrypted)),iv:base64url(iv),keyVersion:active}}
export async function decryptCredential(env:Env,user:string,row:{provider?:string;id:string;ciphertext:string|null;iv:string|null;key_version:number|null}){
 try{const {keys}=providerKeyring(env);if(!row.ciphertext||!row.iv||!row.key_version||!keys[String(row.key_version)])throw new Error();const key=await derived(keys[String(row.key_version)],row.key_version);const plain=await crypto.subtle.decrypt({name:'AES-GCM',iv:fromBase64(row.iv) as BufferSource,additionalData:aad(user,row.id,row.key_version,row.provider)},key,fromBase64(row.ciphertext) as BufferSource);return new TextDecoder().decode(plain)}catch{throw unavailable()}
}

// Large recovery objects are binary. Bind them to the owner, operation and format.
export async function sealDelivery(env:Env,user:string,id:string,kind:string,text:string){
 const {keys,active}=providerKeyring(env),iv=crypto.getRandomValues(new Uint8Array(12))
 const cipher=await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:aad(user,id,active,'delivery-'+kind)},await derived(keys[String(active)],active),utf8(text) as BufferSource)
 const bytes=new Uint8Array(14+cipher.byteLength)
 new DataView(bytes.buffer).setUint16(0,active)
 bytes.set(iv,2);bytes.set(new Uint8Array(cipher),14)
 return bytes
}
export async function openDelivery(env:Env,user:string,id:string,kind:string,bytes:ArrayBuffer){
 const {keys}=providerKeyring(env),version=new DataView(bytes).getUint16(0)
 if(!keys[String(version)])throw unavailable()
 const text=await crypto.subtle.decrypt({name:'AES-GCM',iv:new Uint8Array(bytes,2,12),additionalData:aad(user,id,version,'delivery-'+kind)},await derived(keys[String(version)],version),new Uint8Array(bytes,14))
 return new TextDecoder().decode(text)
}

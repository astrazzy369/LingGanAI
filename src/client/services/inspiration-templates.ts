import {api} from './auth'
import type {BusinessRecord} from './business'

export type TemplateOrigin='public'|'personal'
export type TemplateUseKind='images'|'full-note'
export interface TemplateCategory {id:string;name:string;sortOrder:number;enabled:boolean;version:number}
export interface TemplateCard {previewData?:string;owned?:boolean;importEntry?:'creation'|'capture';importedAt?:number;isPublic?:boolean;id:string;origin:TemplateOrigin;name:string;platform:string;categoryId:string|null;categoryName:string|null;tags:string[];imageUrl:string|null;imageCount:number;available:boolean;favorite:boolean;viewedAt:number|null;version:number;canFullNote:boolean;title?:string;body?:string;topics?:string[];sourceUrl?:string;featured?:boolean}
export interface TemplateDetail extends TemplateCard {images:{index:number;url:string;available:boolean}[]}
export interface TemplateListOptions {tab?:'featured'|'favorites'|'recent'|'imported';platform?:string;categoryId?:string;q?:string;sort?:'recommended'|'newest'|'oldest';limit?:number;offset?:number;publicOnly?:boolean;shuffle?:number}
export interface TemplatePage {importedCount?:number;items:TemplateCard[];nextOffset:number|null;total:number}
const root='/inspiration-templates'
const path=(id:string)=>root+'/'+encodeURIComponent(id)
export const listTemplates=(options:TemplateListOptions={},signal?:AbortSignal)=>api<TemplatePage>(root+'?'+new URLSearchParams({tab:options.tab??'featured',platform:options.platform??'',categoryId:options.categoryId??'',q:options.q??'',sort:options.sort??'recommended',...(options.shuffle?{shuffle:String(options.shuffle)}:{}),offset:String(options.offset??0),limit:String(options.limit??20),...(options.publicOnly?{publicOnly:'1'}:{})}),{signal})
export const getTemplate=(id:string,origin:TemplateOrigin,signal?:AbortSignal)=>api<TemplateDetail>(path(id)+'?'+new URLSearchParams({origin}),{signal})
export const listTemplateCategories=(signal?:AbortSignal)=>api<{items:TemplateCategory[];canMaintain?:boolean;canAddTitles?:boolean}>(root+'/categories',{signal})
export const publishTemplate=(input:{title:string;body:string;categoryId:string;platform:string;tags:string[];topics:string[];assetIds?:string[]},csrf:string,current?:TemplateDetail)=>
 api<TemplateDetail>(current?path(current.id):root+'/maintenance',{method:current?'PATCH':'POST',csrf,body:{...input,...(current?{expectedVersion:current.version}:{})}})
export const setImportCategory=(card:TemplateCard,categoryId:string|null,csrf:string,signal?:AbortSignal)=>api<{categoryId:string|null;version:number}>(path(card.id)+'/category',{method:'PUT',csrf,signal,body:{categoryId,expectedVersion:card.version}})
export const setTemplateFavorite=(card:TemplateCard,favorite:boolean,csrf:string,signal?:AbortSignal)=>api<{favorite:boolean}>(path(card.id)+'/favorite',{method:'PUT',csrf,signal,body:{origin:card.origin,favorite}})
export const recordTemplateView=(card:TemplateCard,csrf:string,signal?:AbortSignal)=>api<{viewedAt:number}>(path(card.id)+'/view',{method:'POST',csrf,signal,body:{origin:card.origin}})
export const useTemplate=(card:TemplateCard,kind:TemplateUseKind,csrf:string,idempotencyKey:string,imageIndex=0,signal?:AbortSignal,allImages=card.origin==='public'&&kind==='images',target?:import('../../shared/template-target').TemplateTarget)=>api<{task:BusinessRecord}>(path(card.id)+'/use',{method:'POST',csrf,signal,body:{origin:card.origin,kind,imageIndex,...(target?{target}:{}),...(allImages?{allImages:true}:{}),expectedVersion:card.version,idempotencyKey}})
export const templateKey=(card:Pick<TemplateCard,'id'|'origin'>)=>card.origin+':'+card.id
export const templatePlatformName=(platform:string)=>({xiaohongshu:'小红书',instagram:'Instagram',pinterest:'Pinterest'}[platform]??platform)

/** Every list/detail owner invalidates its own scope on filters, identity or unmount. */
export function createTemplateScope(){let revision=0,controller:AbortController|undefined;return {begin(identity:string){controller?.abort();const own=++revision,active=new AbortController();controller=active;return {identity,signal:active.signal,current:()=>own===revision&&!active.signal.aborted}},invalidate(){revision++;controller?.abort()}}}
/** One user intent keeps its key after an uncertain response; retry is explicit. */
export function createTemplateUseIntent(idempotencyKey:string){let pending:Promise<unknown>|undefined,finished=false,result:unknown;return {idempotencyKey,run<T>(send:(key:string)=>Promise<T>):Promise<T>{if(finished)return Promise.resolve(result as T);if(pending)return pending as Promise<T>;pending=send(idempotencyKey).then(value=>{finished=true;result=value;return value}).finally(()=>{pending=undefined});return pending as Promise<T>}}}
const memoryKeys=new Map<string,string>()
export const templateUseStorageKey=(owner:string,card:TemplateCard,kind:TemplateUseKind,imageIndex=0,allImages=card.origin==='public'&&kind==='images')=>'inspiration-use:'+JSON.stringify([owner,card.origin,card.id,card.version,kind,allImages?'all':imageIndex])
export function getTemplateUseKey(slot:string){let key=memoryKeys.get(slot);try{key=sessionStorage.getItem(slot)??key}catch{}if(!key){key=crypto.randomUUID();try{sessionStorage.setItem(slot,key)}catch{}}memoryKeys.set(slot,key);return key}
export function clearTemplateUseKey(slot:string){memoryKeys.delete(slot);try{sessionStorage.removeItem(slot)}catch{}}

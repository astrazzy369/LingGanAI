import {AuthError} from '../auth/errors'
import {keys,string,safeUrl,version} from '../business/schema'
export type Origin='public'|'personal'
export interface Media {key:string;contentType:string;size:number;filename:string}
export interface TemplateRow {id:string;name:string;platform:string;category_id:string|null;tags_json:string;source_asset_ids_json:string;media_json:string;featured:number;sort_order:number;status:string;title:string;body:string;topics_json:string;source_url:string;version:number;created_by:string;created_at:number;updated_at:number}
export const missing=()=>new AuthError(404,'NOT_FOUND','模板不存在或不可访问')
export const conflict=()=>new AuthError(409,'VERSION_CONFLICT','模板已更新，请刷新后重试')
export const invalid=(message='模板字段不正确')=>new AuthError(400,'INVALID_TEMPLATE',message)
export function origin(value:unknown):Origin {if(value!==undefined&&value!=='public'&&value!=='personal')throw invalid();return value==='personal'?'personal':'public'}
export function integer(value:unknown,fallback=0,min=-100000,max=100000){if(value===undefined)return fallback;if(typeof value!=='number'||!Number.isSafeInteger(value)||value<min||value>max)throw invalid();return value}
export function list(value:unknown,max:number,length:number){if(!Array.isArray(value)||value.length>max)throw invalid();return [...new Set(value.map(v=>string(v,length,true)))]}
export function templateInput(input:Record<string,unknown>,old?:TemplateRow){
 keys(input,['name','platform','categoryId','tags','assetIds','featured','sortOrder','status','title','body','topics','sourceUrl','expectedVersion'])
 if(old)version(input.expectedVersion)
 const data={name:old?.name??'',platform:old?.platform??'xiaohongshu',categoryId:old?.category_id??null,tags:JSON.parse(old?.tags_json??'[]') as string[],assetIds:JSON.parse(old?.source_asset_ids_json??'[]') as string[],featured:Boolean(old?.featured),sortOrder:old?.sort_order??0,status:old?.status??'draft',title:old?.title??'',body:old?.body??'',topics:JSON.parse(old?.topics_json??'[]') as string[],sourceUrl:old?.source_url??''}
 for(const key of ['name','platform','title','body'] as const)if(input[key]!==undefined)data[key]=string(input[key],key==='body'||key==='title'?Infinity:100,key==='name')
 if(!data.name||!['xiaohongshu','instagram','pinterest'].includes(data.platform))throw invalid()
 if(input.categoryId!==undefined)data.categoryId=input.categoryId===null||input.categoryId===''?null:string(input.categoryId,100,true)
 for(const key of ['tags','assetIds','topics'] as const)if(input[key]!==undefined)data[key]=list(input[key],key==='assetIds'?10:Infinity,key==='assetIds'?100:Infinity)
 if(input.featured!==undefined){if(typeof input.featured!=='boolean')throw invalid();data.featured=input.featured}
 data.sortOrder=integer(input.sortOrder,data.sortOrder)
 if(input.status!==undefined){if(!['draft','published'].includes(String(input.status)))throw invalid();data.status=String(input.status)}
 if(input.sourceUrl!==undefined)data.sourceUrl=safeUrl(input.sourceUrl)
 if(data.status==='published'&&!data.assetIds.length)throw invalid('发布模板至少需要一张图片')
 return data
}

import {displayDeadline} from '../../shared/asset-retention'
import type {D1Database} from '@cloudflare/workers-types'
import {mapBusinessRecord,type Row} from './repository'
import type {WorkGalleryPage,WorkMedia,WorkSort} from '../../shared/work-gallery'
export async function workGallery(db:D1Database,user:string,options:{q:string;trash:boolean;kind?:string;fileStatus?:string;limit:number;offset:number;sort:WorkSort}):Promise<WorkGalleryPage>{
 const now=Date.now()
 const variantJoin=`LEFT JOIN json_each(r.data_json,'$.liveVariants') v ON json_extract(v.value,'$.active')=1 AND json_extract(v.value,'$.imageId')=item.value
 LEFT JOIN assets va ON va.id=json_extract(v.value,'$.videoId') AND va.user_id=r.user_id AND va.asset_type='generated_video'
 LEFT JOIN asset_groups vg ON vg.id=va.asset_group_id AND vg.user_id=r.user_id`
 const liveOk=`va.status='active' AND vg.status='active' AND MIN(va.expires_at,vg.expires_at)>${now}`
 const media=`(SELECT json_group_array(json_object('id',item.value,'contentType',a.content_type,'available',
 CASE WHEN a.status='active' AND g.status='active' AND MIN(a.expires_at,g.expires_at)>${now} THEN 1 ELSE 0 END,
 'expiresAt',MIN(a.expires_at,g.expires_at),'liveExpiresAt',MIN(va.expires_at,vg.expires_at),
 'liveAvailable',CASE WHEN v.value IS NULL THEN NULL WHEN ${liveOk} THEN 1 ELSE 0 END)) FROM json_each(r.data_json,'$.assetIds') item
 LEFT JOIN assets a ON a.id=item.value AND a.user_id=r.user_id LEFT JOIN asset_groups g ON g.id=a.asset_group_id AND g.user_id=r.user_id ${variantJoin})`
 const available=`NOT EXISTS(SELECT 1 FROM json_each(r.data_json,'$.assetIds') item WHERE NOT EXISTS(
 SELECT 1 FROM assets a JOIN asset_groups g ON g.id=a.asset_group_id AND g.user_id=a.user_id
 ${variantJoin} WHERE (v.value IS NULL OR (${liveOk})) AND a.id=item.value AND a.user_id=r.user_id AND a.status='active' AND g.status='active' AND MIN(a.expires_at,g.expires_at)>${now}))`
 const search="instr(lower(r.name||' '||COALESCE(json_extract(r.data_json,'$.title'),'')||' '||COALESCE(json_extract(r.data_json,'$.body'),'')||' '||COALESCE(json_extract(r.data_json,'$.topics'),'')),lower(?))>0"
 const where=`r.user_id=? AND r.deleted_at IS ${options.trash?'NOT ':''}NULL AND ${search}${options.fileStatus==='available'?' AND '+available:options.fileStatus==='expired'?' AND NOT '+available:''}`
 const args=[user,options.q]
 const order={updated:'r.updated_at DESC,r.id DESC',created:'r.created_at DESC,r.id DESC',name:'r.name COLLATE NOCASE,r.id'}[options.sort]
 const poster=`(SELECT a.id FROM video_jobs v JOIN assets a ON a.id=v.source_asset_id AND a.user_id=v.user_id
 JOIN asset_groups g ON g.id=a.asset_group_id AND g.user_id=a.user_id WHERE v.id=r.generation_run_id AND v.user_id=r.user_id
 AND a.status='active' AND g.status='active' AND MIN(a.expires_at,g.expires_at)>${now})`
 const results=await db.batch([
 db.prepare(`SELECT r.*,${media} AS media_json,${poster} AS poster_id,
 EXISTS (SELECT 1 FROM work_delivery d WHERE d.user_id=r.user_id AND d.work_id=r.id AND d.work_version=r.version AND d.finalized=1) AS finalized FROM works r WHERE ${where}
 ${options.kind?'AND r.kind=?':''} ORDER BY ${order} LIMIT ? OFFSET ?`).bind(...args,...(options.kind?[options.kind]:[]),options.limit+1,options.offset),
 db.prepare(`SELECT r.kind,COUNT(*) AS count FROM works r WHERE ${where} GROUP BY r.kind`).bind(...args)
 ])
 const rows=results[0].results as unknown as (Row&{media_json:string;poster_id:string|null;finalized:number})[]
 const counts:Record<string,number>={all:0,note:0,image:0,copywriting:0,live:0}
 for(const row of results[1].results as {kind:string;count:number}[]){counts[String(row.kind)]=Number(row.count);counts.all!+=Number(row.count)}
 return {items:rows.slice(0,options.limit).map(row=>{
  const record=mapBusinessRecord(row),metadata=JSON.parse(row.media_json) as WorkMedia[]
  const ordered=(record.data.assetIds??[]) as string[]
  return {...record,posterId:row.poster_id,finalized:!!row.finalized,media:ordered.map(id=>{const a=metadata.find(item=>item.id===id)!;return {id,contentType:a.contentType,available:!!a.available,expiresAt:displayDeadline(a.expiresAt),...(a.liveAvailable==null?{}:{liveAvailable:!!a.liveAvailable,liveExpiresAt:a.liveExpiresAt})}})}
 }),
 nextOffset:rows.length>options.limit?options.offset+options.limit:null,counts}
}

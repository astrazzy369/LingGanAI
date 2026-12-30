import {waitMs} from '../providers/runtime'
import type {Env} from '../../src/worker/env'
import {AuthError} from '../auth/errors'
import {digest} from '../auth/crypto'
import {BusinessRepository} from '../business/repository'
import {keys,version} from '../business/schema'
import {AssetService} from '../assets/service'
import {referenceImage} from './reference-image'
import {imageDimensions} from '../providers/image-dimensions'
import {validSessionSql} from '../auth/repository'
import {databaseNowMs} from '../http/sql-time'
import {mapBusinessRecord,type Row} from '../business/repository'
const conflict=()=>new AuthError(409,'VERSION_CONFLICT','素材已改变，请保留当前编辑并加载服务器版本后再导入')
export async function importSourceImage(env:Env,userId:string,sessionId:string,id:string,input:Record<string,unknown>,authorize:()=>Promise<void>){
 keys(input,['sourceIndex','expectedVersion','alternates','liveFrame','frameFallback']);const expected=version(input.expectedVersion),index=input.sourceIndex
 if(typeof index!=='number'||!Number.isInteger(index)||index<0||index>9)throw new AuthError(400,'INVALID_RECORD','请选择有效的来源图片')
 const records=new BusinessRepository(env.DB,userId),assets=new AssetService(env,userId),record=await records.get('inspiration-posts',id)
 if(record.deletedAt||record.kind!=='xiaohongshu')throw new AuthError(404,'NOT_FOUND','素材不存在或不可访问')
 const source=(record.data.imageUrls as string[]|undefined)?.[index]
 if(!source)throw new AuthError(400,'INVALID_RECORD','请选择有效的来源图片')
 const hash=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify([userId,id,source])))
 const assetId='source-'+Array.from(new Uint8Array(hash),b=>b.toString(16).padStart(2,'0')).join('')
 let row=await assets.row(assetId).catch(error=>{if(error instanceof AuthError&&error.status===404)return null;throw error})
 const attached=(record.data.assetIds as string[]|undefined)??[]
 if(row&&!assets.public(row).available&&row.status!=='pending')throw new AuthError(410,'ASSET_UNAVAILABLE','这张来源图片的私有副本已过期或删除，请手动上传')
 if(row&&assets.public(row).available&&attached.includes(assetId)){await authorize();return {record,asset:assets.public(row)}}
 if(record.version!==expected)throw conflict()
 if(attached.length>=10)throw new AuthError(409,'ASSET_LIMIT','每份素材最多10张图片，请先移除不需要的图片并保存')
 if(!row||row.status==='pending'){
  if(row&&(row.upload_expires_at<=Date.now()||row.expires_at<=Date.now()||row.group_status!=='active'||row.group_expires<=Date.now()))throw new AuthError(410,'ASSET_UNAVAILABLE','未完成导入的上传窗口已过期，请手动上传')
  const image=await referenceImage(source,input,await waitMs(env,'noteImage'));await authorize()
  const size=imageDimensions(image.bytes,image.contentType)
  const token=await digest(env.SESSION_PEPPER,'source-image-import',assetId)
  await assets.intent({filename:`${image.label}${index+1}${size?'_'+size.width+'x'+size.height:''}.`+({ 'image/jpeg':'jpg','image/png':'png','image/webp':'webp','image/gif':'gif','image/avif':'avif'}[image.contentType]),assetType:'reference_original',contentType:image.contentType,size:image.bytes.length},{id:assetId,token})
  row=await assets.row(assetId)
  if(row.status==='pending'&&!row.checksum_sha256){
   try{await assets.upload(assetId,new Request('https://local.invalid/upload',{method:'PUT',headers:{'Content-Type':image.contentType,'X-Upload-Token':token},body:image.bytes as BodyInit}))}
   catch(error){const latest=await assets.row(assetId);if(!latest.checksum_sha256)throw error}
  }
  try{await assets.complete(assetId)}catch(error){if(!assets.public(await assets.row(assetId)).available)throw error}
  row=await assets.row(assetId)
 }
 await authorize()
 // The final CAS also checks session and expiry in SQL, including DB queue time.
 // Competing edits are rejected; the private file remains reusable after reload.
 const latest=await records.get('inspiration-posts',id)
 if(latest.version!==expected){if(!latest.deletedAt&&latest.kind==='xiaohongshu'&&(latest.data.imageUrls as string[]|undefined)?.[index]===source&&(latest.data.assetIds as string[]|undefined)?.includes(assetId))return {record:latest,asset:assets.public(row!)};throw conflict()}
 const now=Date.now(),saved=await env.DB.prepare(`UPDATE inspiration_posts SET data_json=json_set(data_json,'$.assetIds',json(?)),version=version+1,updated_at=? WHERE id=? AND user_id=? AND version=? AND kind='xiaohongshu' AND deleted_at IS NULL AND ${validSessionSql()} AND EXISTS(SELECT 1 FROM assets a JOIN asset_groups g ON g.id=a.asset_group_id AND g.user_id=a.user_id WHERE a.id=? AND a.user_id=? AND a.status='active' AND g.status='active' AND a.expires_at>MAX(?,${databaseNowMs}) AND g.expires_at>MAX(?,${databaseNowMs})) RETURNING *`).bind(JSON.stringify([...attached,assetId]),now,id,userId,expected,sessionId,userId,now,assetId,userId,now,now).first<Row>()
 if(!saved){
  const active=await env.DB.prepare(`SELECT 1 AS ok WHERE ${validSessionSql()}`).bind(sessionId,userId,Date.now()).first()
  if(!active)throw new AuthError(401,'AUTH_REQUIRED','会话已失效，请重新登录')
  if(!assets.public(await assets.row(assetId)).available)throw new AuthError(410,'ASSET_UNAVAILABLE','私有图片已过期或删除，请手动上传')
  throw conflict()
 }
 return {record:mapBusinessRecord(saved),asset:assets.public(row!)}
}

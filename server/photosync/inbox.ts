import type {Env} from '../../src/worker/env'
import {digest,randomToken} from '../auth/crypto'
import {AuthError} from '../auth/errors'
import {validSessionSql} from '../auth/repository'
import {databaseNowMs} from '../http/sql-time'
import {keys,string,version} from '../business/schema'
import {isLivePhotoFileName} from '../../src/shared/live-photo-files'

export interface Receiver {
 user_id:string
 media_job_id:string|null
 version:number
 token_hash:string
}
interface PairFile {
 id:string
 filename:string
 contentType:string
 size:number
 objectKey:string
 createdAt:number
 expiresAt:number
 checksum:string|null
}
const availableUser="u.status='active' AND u.email_verified_at IS NOT NULL AND u.auth_version=r.auth_version"
const unavailable=()=>new AuthError(410,'PHOTOSYNC_PAIR_UNAVAILABLE','配对文件已到期、被删除或尚未生成')

export class PhotoSyncInbox {
 constructor(private readonly env:Env){}

 private hash(password:string){return digest(this.env.SESSION_PEPPER,'photosync-receiver',password)}

 async receiver(userId:string){
  return this.env.DB.prepare(`SELECT r.* FROM photosync_receivers r JOIN users u ON u.id=r.user_id WHERE r.user_id=? AND ${availableUser}`).bind(userId).first<Receiver>()
 }

 async authenticate(password:string){
  const standardLength=password.length===43
  const testPair=this.env.APP_ENV==='local'?this.env.PHOTOSYNC_LOCAL_TEST_MEDIA_JOB_ID:null
  if(!standardLength&&!testPair)return null
  return this.env.DB.prepare(`SELECT r.* FROM photosync_receivers r JOIN users u ON u.id=r.user_id
   WHERE r.token_hash=? AND ${availableUser} AND (? OR r.media_job_id=?)`)
   .bind(await this.hash(password),standardLength?1:0,testPair??null).first<Receiver>()
 }

 async pair(userId:string,jobId:string|null){
  if(!jobId)return []
  const {results}=await this.env.DB.prepare(`SELECT a.id,a.filename,a.content_type AS contentType,a.file_size AS size,
    a.object_key AS objectKey,a.created_at AS createdAt,a.checksum_sha256 AS checksum,
    MIN(j.expires_at,a.expires_at,g.expires_at) AS expiresAt
   FROM media_jobs j JOIN assets a ON a.user_id=j.user_id AND a.id IN
    (json_extract(j.result_json,'$.coverAssetId'),json_extract(j.result_json,'$.movAssetId'))
   JOIN asset_groups g ON g.id=a.asset_group_id AND g.user_id=a.user_id
   WHERE j.id=? AND j.user_id=? AND j.status='succeeded' AND a.status='active' AND g.status='active'
    AND MIN(j.expires_at,a.expires_at,g.expires_at)>MAX(?,${databaseNowMs})
   ORDER BY a.content_type`).bind(jobId,userId,Date.now()).all<PairFile>()
  const [jpeg,mov]=results
  if(results.length!==2||jpeg.contentType!=='image/jpeg'||mov.contentType!=='video/quicktime'||
   !isLivePhotoFileName(jpeg.filename,'jpg')||mov.filename!==jpeg.filename.slice(0,-4)+'.MOV')return []
  const objects=await Promise.all(results.map(file=>this.env.MEDIA.head(file.objectKey)))
  return objects.every((object,index)=>object?.size===results[index].size)?results:[]
 }

 async publish(input:Record<string,unknown>,userId:string,sessionId:string){
  keys(input,['mediaJobId','rotateVersion'])
  const jobId=string(input.mediaJobId,100,true)
  const rotateVersion=input.rotateVersion===undefined?null:version(input.rotateVersion)
  if(!await this.env.DB.prepare('SELECT id FROM media_jobs WHERE id=? AND user_id=?').bind(jobId,userId).first()){
   throw new AuthError(404,'NOT_FOUND','配对封装记录不存在或不可访问')
  }
  const files=await this.pair(userId,jobId)
  if(!files.length)throw unavailable()
  const password=randomToken(),hash=await this.hash(password),now=Date.now()
  const receiver=await this.env.DB.prepare(`INSERT INTO photosync_receivers(user_id,token_hash,auth_version,media_job_id)
   SELECT u.id,?,u.auth_version,j.id FROM users u JOIN media_jobs j ON j.user_id=u.id
   WHERE u.id=? AND j.id=? AND j.status='succeeded' AND ${validSessionSql()} AND j.expires_at>MAX(?,${databaseNowMs})
    AND json_extract(j.result_json,'$.coverAssetId')=? AND json_extract(j.result_json,'$.movAssetId')=?
    AND (SELECT COUNT(*) FROM assets a JOIN asset_groups g ON g.id=a.asset_group_id AND g.user_id=a.user_id
     WHERE a.user_id=u.id AND a.id IN (?,?) AND a.status='active' AND g.status='active'
      AND MIN(a.expires_at,g.expires_at)>MAX(?,${databaseNowMs}))=2
   ON CONFLICT(user_id) DO UPDATE SET media_job_id=excluded.media_job_id,auth_version=excluded.auth_version,
    token_hash=CASE WHEN photosync_receivers.auth_version<>excluded.auth_version OR ? IS NOT NULL
     THEN excluded.token_hash ELSE photosync_receivers.token_hash END,
    version=photosync_receivers.version+CASE WHEN photosync_receivers.auth_version<>excluded.auth_version OR ? IS NOT NULL THEN 1 ELSE 0 END
   WHERE ? IS NULL OR photosync_receivers.version=?
   RETURNING *`).bind(hash,userId,jobId,sessionId,userId,now,now,files[0].id,files[1].id,files[0].id,files[1].id,now,
    rotateVersion,rotateVersion,rotateVersion,rotateVersion).first<Receiver>()
  if(!receiver)throw new AuthError(409,'PHOTOSYNC_INBOX_CHANGED','接收箱或文件状态已变化，请刷新后重试')
  return {receiver,password:receiver.token_hash===hash?password:undefined}
 }

 async stillCurrent(receiver:Receiver){
  const current=await this.receiver(receiver.user_id)
  return current?.token_hash===receiver.token_hash&&current.media_job_id===receiver.media_job_id
 }
}

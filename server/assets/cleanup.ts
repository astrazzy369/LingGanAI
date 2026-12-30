import {jpegKey,previewKey} from '../assets/preview'
import type {Env} from '../../src/worker/env'
import {AssetService} from './service'
interface Group{id:string;user_id:string}
interface File{id:string;object_key:string;file_size:number}
// Ordinary abandoned uploads expire after their upload grant; model outputs use their group deadline.
const due=`(cleanup_requested_at IS NOT NULL OR expires_at<=? OR (EXISTS(SELECT 1 FROM assets a WHERE a.asset_group_id=asset_groups.id AND a.user_id=asset_groups.user_id) AND NOT EXISTS(SELECT 1 FROM assets a WHERE a.asset_group_id=asset_groups.id AND a.user_id=asset_groups.user_id AND (a.asset_type NOT IN ('reference_original','product_original') OR a.status NOT IN ('pending','failed','deleting','deleted') OR a.upload_expires_at>?))))`
export async function cleanupAssets(env:Env,now=Date.now()){
 // A failed single-file removal must not wait for a still-live sibling group to expire.
 const pending=await env.DB.prepare("SELECT a.id,a.user_id,a.version FROM assets a JOIN asset_groups g ON g.id=a.asset_group_id AND g.user_id=a.user_id WHERE a.status='deleting' AND g.status='active' AND g.cleanup_requested_at IS NULL AND g.expires_at>? AND g.cleanup_lease_until<=? ORDER BY a.updated_at,a.id LIMIT 20").bind(now,now).all<{id:string;user_id:string;version:number}>()
 for(const file of pending.results)try{await new AssetService(env,file.user_id).remove(file.id,file.version)}catch{/* Keep the durable deleting state for the next bounded pass. */}
 const groups=await env.DB.prepare(`SELECT id,user_id FROM asset_groups WHERE status IN ('active','deleting','cleanup_failed') AND cleanup_lease_until<=? AND ${due} ORDER BY expires_at,id LIMIT 20`).bind(now,now,now).all<Group>()
 const counts={scanned:groups.results.length,deleted:0,failed:0}
 for(const group of groups.results){
  const claim=crypto.randomUUID(),lease=now+120000
  const claimed=await env.DB.batch([
   env.DB.prepare(`UPDATE asset_groups SET status='deleting',cleanup_claim=?,cleanup_lease_until=?,cleanup_attempts=cleanup_attempts+1,cleanup_error=NULL,updated_at=?,version=version+1 WHERE id=? AND user_id=? AND status IN ('active','deleting','cleanup_failed') AND cleanup_lease_until<=? AND ${due}`).bind(claim,lease,now,group.id,group.user_id,now,now,now),
   env.DB.prepare("UPDATE assets SET status='deleting',updated_at=?,version=version+1 WHERE asset_group_id=? AND user_id=? AND status!='deleted' AND EXISTS(SELECT 1 FROM asset_groups WHERE id=? AND user_id=? AND cleanup_claim=?)").bind(now,group.id,group.user_id,group.id,group.user_id,claim)
  ])
  if(claimed[0].meta.changes!==1)continue
  try{
   const files=await env.DB.prepare('SELECT id,object_key,file_size FROM assets WHERE asset_group_id=? AND user_id=?').bind(group.id,group.user_id).all<File>()
   for(const file of files.results){
    if(!file.object_key.startsWith('users/'+group.user_id+'/'))throw new Error('INVALID_OBJECT_KEY')
    await env.MEDIA.delete([jpegKey(file.object_key),previewKey(file.object_key),file.object_key])
    if(await env.MEDIA.head(file.object_key))throw new Error('OBJECT_STILL_PRESENT')
    await env.DB.prepare("UPDATE assets SET status='deleted',deleted_at=COALESCE(deleted_at,?),updated_at=?,version=version+1 WHERE id=? AND user_id=? AND EXISTS(SELECT 1 FROM asset_groups WHERE id=? AND user_id=? AND cleanup_claim=?)").bind(now,now,file.id,group.user_id,group.id,group.user_id,claim).run()
   }
   const done=await env.DB.prepare("UPDATE asset_groups SET status='deleted',deleted_at=?,deleted_bytes=COALESCE((SELECT SUM(file_size) FROM assets WHERE asset_group_id=asset_groups.id AND user_id=asset_groups.user_id AND status='deleted'),0),cleanup_lease_until=0,cleanup_claim=NULL,updated_at=?,version=version+1 WHERE id=? AND user_id=? AND cleanup_claim=? AND NOT EXISTS(SELECT 1 FROM assets WHERE asset_group_id=asset_groups.id AND user_id=asset_groups.user_id AND status!='deleted')").bind(now,now,group.id,group.user_id,claim).run()
   if(done.meta.changes===1)counts.deleted++
  }catch(error){
   const code=error instanceof Error&&['INVALID_OBJECT_KEY','OBJECT_STILL_PRESENT'].includes(error.message)?error.message:'STORAGE_CLEANUP_FAILED'
   await env.DB.prepare("UPDATE asset_groups SET status='cleanup_failed',cleanup_error=?,cleanup_lease_until=0,cleanup_claim=NULL,updated_at=? WHERE id=? AND user_id=? AND cleanup_claim=?").bind(code,now,group.id,group.user_id,claim).run();counts.failed++
  }
 }
 return counts
}

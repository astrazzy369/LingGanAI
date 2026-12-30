import {jpegKey,previewKey} from '../assets/preview'
import type {Env} from '../../src/worker/env'
/** Staging objects are retained for one hour so an in-flight publish cannot be swept. */
export async function cleanupTemplateMedia(env:Env){
 const now=Date.now()
 await env.DB.prepare("UPDATE inspiration_template_media SET status='cleanup' WHERE status IN ('staging','active') AND updated_at<? AND NOT EXISTS(SELECT 1 FROM inspiration_templates t,json_each(t.media_json) m WHERE t.status!='deleted' AND json_extract(m.value,'$.key')=inspiration_template_media.object_key)").bind(now-3600000).run()
 const rows=await env.DB.prepare("SELECT object_key FROM inspiration_template_media WHERE status='cleanup' AND NOT EXISTS(SELECT 1 FROM inspiration_templates t,json_each(t.media_json) m WHERE t.status!='deleted' AND json_extract(m.value,'$.key')=inspiration_template_media.object_key) LIMIT 100").all<{object_key:string}>()
 let deleted=0,failed=0
 for(const row of rows.results){try{await env.MEDIA.delete([jpegKey(row.object_key),previewKey(row.object_key),row.object_key]);if(await env.MEDIA.head(row.object_key))throw new Error('DELETE_NOT_CONFIRMED');await env.DB.prepare("DELETE FROM inspiration_template_media WHERE object_key=? AND status='cleanup'").bind(row.object_key).run();deleted++}catch{await env.DB.prepare("UPDATE inspiration_template_media SET cleanup_error='DELETE_FAILED',updated_at=? WHERE object_key=?").bind(now,row.object_key).run();failed++}}
 return {deleted,failed}
}

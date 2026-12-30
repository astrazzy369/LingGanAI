import type {Env} from '../../src/worker/env'
import {derivative} from '../assets/preview'

// Public projection: the same four published featured covers, never the source object.
export async function guestCovers(env:Env,path:string){
 const headers={'Cache-Control':'public, max-age=60','X-Content-Type-Options':'nosniff'}
 const list='/api/v1/guest/covers'
 const id=path.slice(list.length+1)
 const missing=()=>new Response(null,{status:404})
 if(path!==list&&!/^[a-zA-Z0-9_-]{1,80}$/.test(id))return missing()
 const {results}=await env.DB.prepare(`SELECT t.id,t.name,t.version,m.object_key
 FROM inspiration_templates t JOIN inspiration_template_media m
 ON m.template_id=t.id AND m.object_key=json_extract(t.media_json,'$[0].key') AND m.status='active'
 WHERE t.featured=1 AND t.status='published'
 ORDER BY t.sort_order,t.updated_at DESC,t.id LIMIT 4`).all<{id:string;name:string;version:number;object_key:string}>()
 if(!id)return Response.json({items:results.map(({id,name,version})=>({name,url:list+'/'+encodeURIComponent(id)+'?v='+version}))},{headers})
 const key=results.find(row=>row.id===id)?.object_key
 if(!key?.startsWith('inspiration-templates/'+id+'/')||key.includes('..'))return missing()
 const file=await derivative(env,key)
 return file?new Response(await file.arrayBuffer(),{headers:{...headers,'Content-Type':file.httpMetadata!.contentType!}}):missing()
}

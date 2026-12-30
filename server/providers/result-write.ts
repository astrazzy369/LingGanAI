import type {D1Database} from '@cloudflare/workers-types'
// Retry only idempotent local writes. Never wrap a provider call, a wallet
// mutation, a download or a media upload in this loop.
const delays=[200,500,1000,2000,5000]
export function storageFailure(error:unknown){
 const e=error as {message?:string;cause?:{message?:string};code?:string}
 const text=[e?.code,e?.message,e?.cause?.message].join(' ')
 const sqlite=text.slice(0,1000).match(/\bSQLITE_[A-Z_]+\b/i)?.[0].toUpperCase()
 if(sqlite&&/^SQLITE_(BUSY|LOCKED|PROTOCOL|FULL|IOERR|CONSTRAINT|CORRUPT|ERROR|READONLY|NOMEM|TOOBIG|CANTOPEN|ABORT)(_|$)/.test(sqlite))return sqlite.split('_').slice(0,2).join('_')
 if(/database (?:table )?is locked|database is busy/i.test(text))return 'SQLITE_BUSY'
 if(/overloaded|too many requests/i.test(text))return 'DB_OVERLOADED'
 if(/disconnected|connection reset|temporarily unavailable|timed? ?out|network connection lost|please retry/i.test(text))return 'DB_INTERRUPTED'
 return e instanceof Error&&/^(TypeError|RangeError|SyntaxError)$/.test(e.name)?e.name:'DB_WRITE_ERROR'
}
type Phase='checkpoint'|'finalize'|'revalidate'
type Evidence={at:number;phase:Phase;code:string;attempts:number;state:'retrying'|'failed'|'saved'}
async function note(db:D1Database,id:string,user:string,entry:Evidence){
 try{
  await db.prepare(`INSERT INTO image_run_trace(run_id,metadata)
    SELECT id,json_object('writeFailure',json(?)) FROM provider_runs WHERE id=? AND user_id=?
    ON CONFLICT(run_id) DO UPDATE SET metadata=json_set(metadata,'$.writeFailure',json_extract(excluded.metadata,'$.writeFailure'))`)
   .bind(JSON.stringify(entry),id,user).run()
 }catch{console.warn('MODEL_WRITE_DIAGNOSTIC_UNAVAILABLE',id,entry.code)}
}
export async function saveWithRetry(db:D1Database,id:string,user:string,phase:Phase,write:()=>Promise<unknown>,
 wait:(ms:number)=>Promise<void>=ms=>new Promise(resolve=>setTimeout(resolve,ms))){
 let issue:Evidence|undefined
 for(let index=0;;index++){
  try{
   if(index&&phase==='revalidate'){
    const linked=await db.prepare("SELECT 1 FROM image_batch_items WHERE user_id=? AND cached_run_id=? AND status='succeeded' AND id=(SELECT creation_item_id FROM provider_runs WHERE id=? AND user_id=?)").bind(user,id,id,user).first()
    if(linked){
     if(issue)await note(db,id,user,{...issue,state:'saved'})
     return
    }
   }
   if(index&&phase!=='revalidate'){
    // A lost acknowledgement may hide a successful commit. Never overwrite
    // a terminal outcome or replay a transaction against a different owner.
    const row=await db.prepare('SELECT status FROM provider_runs WHERE id=? AND user_id=?').bind(id,user).first<{status:string}>()
    if(!row||row.status!=='submitted'){
     if(issue)await note(db,id,user,{...issue,state:row?.status==='succeeded'?'saved':'failed'})
     return
    }
   }
   await write()
   if(issue)await note(db,id,user,{...issue,state:'saved'})
   return
  }catch(error){
   const code=storageFailure(error)
   const transient=/^(SQLITE_(BUSY|LOCKED|PROTOCOL)(_|$)|DB_INTERRUPTED|DB_OVERLOADED)/.test(code)
   const retry=transient&&index<delays.length
   issue={at:Date.now(),phase,code,attempts:index+1,state:retry?'retrying':'failed'}
   console.warn('MODEL_WRITE_FAILURE',id,phase,code,index+1,issue.at)
   await note(db,id,user,issue)
   if(!retry)throw error
   await wait(delays[index])
  }
 }
}

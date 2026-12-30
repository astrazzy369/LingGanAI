import type {Env} from '../../src/worker/env'
import type {Vendor} from '../../shared/model-billing'
import {book} from './model-billing'

export type VideoQuote={seconds:number;width:number;height:number;canvasMicros?:number}

// Only locally configured estimates can appear in diagnostics. Unknown costs stay unknown.
export function estimateTable(_version:number,json:string):Record<string,number>{
 return JSON.parse(json)
}

// Compatibility with the job payload. Personal API calls never reserve credits.
export async function pinCopy(_env:Env,_user:string,_m:{provider:Vendor;modelId:string},_module:'copy'|'fullCopy',_expected?:unknown,_count=1):Promise<string|null>{
 return null
}

// Preserve supplier receipts without creating a wallet or converting estimates to charges.
export async function releaseDue(env:Env,id?:string){
 const rows=await env.DB.prepare(`SELECT p.id,p.user_id,p.provider,p.charge_cny_micros micros,p.billing_request external
  FROM provider_runs p
  WHERE p.status!='submitted' AND p.provider='openai'
    AND p.charge_cny_micros IS NOT NULL AND p.billing_request IS NOT NULL
    AND COALESCE(p.charge_basis,'receipt')='receipt'
    AND NOT EXISTS(SELECT 1 FROM model_receipts r WHERE r.run_id=p.id)
    ${id?'AND p.id=?':''} ORDER BY p.created_at LIMIT 10`).bind(...(id?[id]:[]))
    .all<{id:string;user_id:string;provider:Vendor;micros:number;external:string}>()
 for(const row of rows.results)await book(env,row)
}

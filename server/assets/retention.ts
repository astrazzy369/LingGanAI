import {permanentExpiry} from '../../shared/asset-retention'
import type {Env} from '../../src/worker/env'
import {AuthError} from '../auth/errors'
export async function retention(env:Env,type:string,now=Date.now()){
 if(type==='reference_original'||type==='product_original')return {expiresAt:permanentExpiry,version:1}
 const policy=await env.DB.prepare('SELECT retention_ms,version FROM storage_policies WHERE asset_type=?').bind(type).first<{retention_ms:number;version:number}>()
 if(!policy||!Number.isSafeInteger(policy.retention_ms)||policy.retention_ms<3600000||policy.retention_ms>2592000000)throw new AuthError(503,'STORAGE_POLICY_UNAVAILABLE','文件保留策略不可用')
 return {expiresAt:now+policy.retention_ms,version:policy.version}
}

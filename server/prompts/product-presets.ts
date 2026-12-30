import type {D1Database} from '@cloudflare/workers-types'
import {validSessionSql} from '../auth/repository'
import {AuthError} from '../auth/errors'
import {parsePresets} from '../../src/shared/shot-settings'
import {keys} from '../business/schema'

export async function productPresets(db:D1Database,user:string,session:string,input?:Record<string,unknown>){
 if(!input){
  const row=await db.prepare('SELECT presets_json,version FROM product_presets WHERE user_id=?').bind(user).first<{presets_json:string;version:number}>()
  return {items:row?JSON.parse(row.presets_json):[],version:row?.version??0}
 }
 keys(input,['items','version'])
 const v=input.version
 if(typeof v!=='number'||!Number.isSafeInteger(v)||v<0)throw new AuthError(400,'INVALID_VERSION','请刷新常用方案')
 let items
 try{items=parsePresets(input.items)}catch{throw new AuthError(400,'INVALID_RECORD','请检查方案名称和参数，最多保存 30 个不同名称的方案')}
 const now=Date.now()
 const row=await db.prepare(`INSERT INTO product_presets(user_id,presets_json,updated_at)
  SELECT ?,?,? WHERE ${validSessionSql()} AND (?=0 OR EXISTS(SELECT 1 FROM product_presets WHERE user_id=? AND version=?))
  ON CONFLICT(user_id) DO UPDATE SET presets_json=excluded.presets_json,updated_at=excluded.updated_at,version=product_presets.version+1
  WHERE product_presets.version=? RETURNING version`).bind(user,JSON.stringify(items),now,session,user,now,v,user,v,v).first<{version:number}>()
 if(!row)throw new AuthError(409,'VERSION_CONFLICT','方案已在其他页面更新，请重新加载后操作')
 return {items,version:row.version}
}

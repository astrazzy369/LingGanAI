import type {D1Database} from '@cloudflare/workers-types'
import {AuthError} from '../auth/errors'
import {validSessionSql} from '../auth/repository'
export function writingSamples(value:unknown):string[]{
 if(!Array.isArray(value)||value.length>3||value.some(s=>typeof s!=='string'||!s.trim()||Array.from(s).length>6000)||value.reduce((n,s)=>n+Array.from(s as string).length,0)>12000)throw new AuthError(400,'INVALID_RECORD','文风样本需为0–3篇非空文案，每篇最多6000字、合计最多12000字')
 return value.map(s=>(s as string).trim())
}
export class WritingStyleProfile{
 constructor(readonly db:D1Database,readonly userId:string,readonly sessionId:string){}
 async get(){const row=await this.db.prepare('SELECT samples_json,version,updated_at FROM copywriting_style_profiles WHERE user_id=?').bind(this.userId).first<{samples_json:string;version:number;updated_at:number}>();return row?{samples:JSON.parse(row.samples_json) as string[],version:row.version,updatedAt:row.updated_at}:{samples:[],version:0,updatedAt:null}}
 async put(input:Record<string,unknown>){
  if(Object.keys(input).some(k=>!['samples','expectedVersion'].includes(k))||typeof input.expectedVersion!=='number'||!Number.isSafeInteger(input.expectedVersion)||input.expectedVersion<0)throw new AuthError(400,'INVALID_RECORD','请提供有效的文风版本')
  const samples=writingSamples(input.samples),expected=input.expectedVersion,now=Date.now()
  const row=await this.db.prepare(`INSERT INTO copywriting_style_profiles(user_id,samples_json,version,updated_at)
   SELECT ?,?,1,? WHERE ${validSessionSql()} AND (?=0 OR EXISTS(SELECT 1 FROM copywriting_style_profiles WHERE user_id=? AND version=?))
   ON CONFLICT(user_id) DO UPDATE SET samples_json=excluded.samples_json,version=copywriting_style_profiles.version+1,updated_at=excluded.updated_at WHERE copywriting_style_profiles.version=?
   RETURNING version,updated_at`).bind(this.userId,JSON.stringify(samples),now,this.sessionId,this.userId,now,expected,this.userId,expected,expected).first<{version:number;updated_at:number}>()
  if(!row)throw new AuthError(409,'VERSION_CONFLICT','常用文风或会话已改变，请保留当前输入并刷新后重试')
  return {samples,version:row.version,updatedAt:row.updated_at}
 }
}

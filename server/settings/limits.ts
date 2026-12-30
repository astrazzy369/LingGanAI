import type {D1Database} from '@cloudflare/workers-types'

const limits={
 upload_max_bytes:{minimum:1048576,maximum:8388608,fallback:8388608},
 task_open_limit:{minimum:1,maximum:10,fallback:10},
} as const

export type LimitKey=keyof typeof limits
export function validLimit(key:LimitKey,value:unknown):value is number{
 const rule=limits[key]
 return typeof value==='number'&&Number.isSafeInteger(value)&&value>=rule.minimum&&value<=rule.maximum
}
export function limitSql(key:LimitKey){
 const rule=limits[key]
 return `MAX(${rule.minimum},MIN(${rule.maximum},COALESCE((SELECT CAST(json_extract(value_json,'$') AS INTEGER) FROM system_settings WHERE key='${key}'),${rule.fallback})))`
}
// Image tabs and other creative tasks have independent per-user quotas.
export function openTaskSpace(kind:string){
 const group=kind==='images'?"kind='images'":"kind!='images'"
 return `(SELECT COUNT(*) FROM tasks WHERE user_id=? AND deleted_at IS NULL AND tab_closed_at IS NULL AND ${group})<${limitSql('task_open_limit')}`
}
export async function readLimit(db:D1Database,key:LimitKey){
 const row=await db.prepare('SELECT '+limitSql(key)+' AS value').first<{value:number}>()
 return row?.value??limits[key].fallback
}

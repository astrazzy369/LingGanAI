import {analysisDefaults,defaultTimes,defaultMinimums,type RuntimePolicy,type TimeKey} from '../../src/shared/runtime-settings'
import type {Env} from '../../src/worker/env'

export async function runtime(env:Pick<Env,'DB'>):Promise<RuntimePolicy>{
 // Standalone media tooling can run without the application database.
 if(!env.DB)return {version:0,times:defaultTimes(),minimums:defaultMinimums()}
 const row=await env.DB.prepare("SELECT version,value_json FROM system_settings WHERE key='runtime_policy'").first<{version:number;value_json:string}>()
 const saved=row?JSON.parse(row.value_json):{}
 return {analysis:{...analysisDefaults,...saved.analysis},version:row?.version??0,times:{...defaultTimes(),...saved.times},minimums:{...defaultMinimums(),...saved.minimums}}
}
export async function waitMs(env:Pick<Env,'DB'>,key:TimeKey){
 return (await runtime(env)).times[key]*1000
}

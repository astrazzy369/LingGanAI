import type {Env} from '../../src/worker/env'
import type {ActiveSession} from '../auth/service'
import {AuthError} from '../auth/errors'
import {pointActions,type PointAction,type PointCostRule} from '../../shared/point-costs'

// Keep the shape used by the import and local image tools without a credit ledger.
export async function costRules(_env:Env):Promise<PointCostRule[]>{
 return (Object.keys(pointActions) as PointAction[]).map(action=>({action,amount:0,version:1}))
}
export async function chargeSelection(env:Env,s:ActiveSession,r:Request,run:()=>Promise<Response|null>):Promise<Response|null>{
 if(r.headers.get('Sec-Fetch-Site')==='cross-site')throw new AuthError(403,'ORIGIN_REJECTED','请求来源不被允许')
 // Third-party calls still pass through the RedFox safety and concurrency guards.
 return run()
}

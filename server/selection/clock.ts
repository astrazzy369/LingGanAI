import type {Env} from '../../src/worker/env'
import {equal} from '../auth/crypto'
import {AuthError} from '../auth/errors'
import {json} from '../http/response'
import {runRedfoxMinute} from './scheduler'
export async function handleSelectionClock(request:Request,env:Env,requestId:string):Promise<Response|null>{
 if(new URL(request.url).pathname!=='/api/v1/internal/selection-clock')return null
 const token=env.XHS_LOCAL_SCHEDULER_TOKEN??''
 if(env.APP_ENV!=='local'||request.method!=='POST'||token.length<32||!equal(request.headers.get('Authorization')??'','Bearer '+token))throw new AuthError(403,'FORBIDDEN','调度入口未授权')
 const now=new Date()
 const result=await runRedfoxMinute(env,now)
 return json(requestId,200,result)
}

import type {Env} from '../../src/worker/env'

// The washer operates locally. Keep the ownership and once-only publish guard supplied by the caller.
export async function washPrice(_env:Env,_user:string,_expected:unknown){return 0}
export async function publishAndCharge(_env:Env,_user:string,_id:string,_unit:number,publish:(guard:string,args:string[])=>ReturnType<Env['DB']['prepare']>){
 return publish('',[]).run()
}

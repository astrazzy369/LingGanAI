import type {Env} from '../../src/worker/env'
import {AuthError} from '../auth/errors'

// Old LAN projects can be opened during the transition. Never forward production traffic.
export const legacyCanvas=(env:Env)=>env.APP_ENV==='local'&&env.COMMERCE_RUNTIME==='legacy'
export function canvasError(e:unknown):never{
 if(e instanceof AuthError)throw e
 const code=(e as {code?:number})?.code
 if(e instanceof Error&&typeof code==='number'&&[400,401,403,404,409,410,416,422,503].includes(code))
  throw new AuthError(code,'CANVAS_REQUEST',e.message)
 throw e
}

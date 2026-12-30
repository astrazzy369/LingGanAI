import type {TextTransport} from '../../shared/model-groups'
import type {Env} from '../../src/worker/env'

export async function transportSettings(env:Env):Promise<TextTransport>{
 const value=await env.DB.prepare("SELECT value_json FROM system_settings WHERE key='text_transport'").first<string>('value_json')
 return value?JSON.parse(value):{default:'json',models:{}}
}

// Resolve once per chat before dispatch. The response content type is authoritative
// even if the upstream ignores the request preference. Never resend to change modes.
export async function streamForModel(env:Env,model:string){
 const config=await transportSettings(env)
 return (Object.hasOwn(config.models,model)?config.models[model]:config.default)==='sse'
}

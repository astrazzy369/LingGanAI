import type {Env} from '../../src/worker/env'
export async function excluded(env:Env,address:string){
 const to=address.trim().toLowerCase()
 if(!/^[^\s<>,;@]+@[a-z0-9.-]+\.[a-z]{2,}$/.test(to)||/(?:@|\.)(?:example\.(?:org|com|net)|test|invalid|local|localhost|example)$/.test(to))return true
 return !!await env.DB.prepare('SELECT 1 FROM users u JOIN analytics_flags f ON f.user_id=u.id WHERE u.email=? COLLATE NOCASE AND f.test=1 LIMIT 1').bind(to).first()
}
const protectedBindings=new WeakSet<object>()
export function protectMail(env:Env):Env{
 const channel=env.EMAIL
 if(!channel||protectedBindings.has(channel))return env
 const wrapped:NonNullable<Env['EMAIL']>={async send(msg){
  if(await excluded(env,msg.to))throw Error('RECIPIENT_SUPPRESSED')
  return channel.send(msg)
 }}
 protectedBindings.add(wrapped)
 return {...env,EMAIL:wrapped}
}

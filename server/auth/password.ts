import { argon2idAsync } from '@noble/hashes/argon2.js'
import { base64, equal, fromBase64 } from './crypto'
import { AuthError } from './errors'

const options = { m: 19456, t: 2, p: 1, dkLen: 32, maxmem: 32 * 1024 * 1024 }
let activeKdfs=0
async function derive(password:string,salt:Uint8Array){
  if(activeKdfs>=2)throw new AuthError(429,'AUTH_BUSY','登录服务繁忙，请稍后重试',1)
  activeKdfs++
  try{return await argon2idAsync(password,salt,options)}finally{activeKdfs--}
}
export function validPassword(password: unknown): password is string {
  return typeof password === 'string' && Array.from(password).length >= 8 && Array.from(password).length <= 20
}
export async function hashPassword(password: string): Promise<string> {
  if (!validPassword(password)) throw new Error('密码长度应为 8–20 个字符')
  const salt = crypto.getRandomValues(new Uint8Array(16))
  const hash = await derive(password, salt)
  return `$argon2id$v=19$m=19456,t=2,p=1$${base64(salt)}$${base64(hash)}`
}
export async function verifyPassword(password: string, encoded: string): Promise<boolean> {
  // Existing long passwords remain valid for verification only.
  if (typeof password !== 'string' || Array.from(password).length < 8 || Array.from(password).length > 128) return false
  const parsed = /^\$argon2id\$v=19\$m=19456,t=2,p=1\$([A-Za-z0-9+/]{22})\$([A-Za-z0-9+/]{43})$/.exec(encoded)
  if (!parsed) return false
  const hash = await derive(password, fromBase64(parsed[1]))
  return equal(base64(hash), parsed[2])
}

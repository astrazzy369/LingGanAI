import { equal } from './crypto'
const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'
export function createTotpSeed(): string {
  let bits = ''
  for (const byte of crypto.getRandomValues(new Uint8Array(20))) bits += byte.toString(2).padStart(8, '0')
  return bits.match(/.{5}/g)!.map(part => alphabet[Number.parseInt(part, 2)]).join('')
}
function decode(seed: string) {
  if (!/^[A-Z2-7]{26,64}$/.test(seed)) throw new Error('INVALID_TOTP_SEED')
  const bits = [...seed].map(c => alphabet.indexOf(c).toString(2).padStart(5, '0')).join('')
  return Uint8Array.from(bits.match(/.{8}/g)!.map(part => Number.parseInt(part, 2)))
}
export async function totpAt(seed: string, now: number): Promise<string> {
  const data = new Uint8Array(8)
  new DataView(data.buffer).setBigUint64(0, BigInt(Math.floor(now / 30_000)))
  const key = await crypto.subtle.importKey('raw', decode(seed), { name: 'HMAC', hash: 'SHA-1' }, false, ['sign'])
  const hash = new Uint8Array(await crypto.subtle.sign('HMAC', key, data))
  const offset = hash[hash.length - 1] & 15
  return String((new DataView(hash.buffer).getUint32(offset) & 0x7fffffff) % 1_000_000).padStart(6, '0')
}
export async function verifyTotp(seed: string, code: string, now: number, lastCounter: number): Promise<number | null> {
  if (!/^\d{6}$/.test(code)) return null
  const counter = Math.floor(now / 30_000)
  for (const candidate of [counter, counter - 1, counter + 1]) {
    if (candidate > lastCounter && candidate >= 0 && equal(await totpAt(seed, candidate * 30_000), code)) return candidate
  }
  return null
}

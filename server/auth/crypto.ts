export const utf8 = (value: string) => new TextEncoder().encode(value)
export const base64 = (value: Uint8Array) => btoa(String.fromCharCode(...value)).replace(/=+$/, '')
export const base64url = (value: Uint8Array) => base64(value).replaceAll('+', '-').replaceAll('/', '_')
export const fromBase64 = (value: string) => Uint8Array.from(atob(value.replaceAll('-', '+').replaceAll('_', '/')), c => c.charCodeAt(0))
export const randomToken = () => base64url(crypto.getRandomValues(new Uint8Array(32)))
export function equal(a: string, b: string): boolean {
  let diff = a.length ^ b.length
  for (let i = 0; i < Math.max(a.length, b.length); i++) diff |= (a.charCodeAt(i) || 0) ^ (b.charCodeAt(i) || 0)
  return diff === 0
}
export async function digest(key: string, purpose: string, value: string): Promise<string> {
  if (key.length < 32) throw new Error('AUTH_CONFIGURATION_REQUIRED')
  const imported = await crypto.subtle.importKey('raw', utf8(key), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  return base64url(new Uint8Array(await crypto.subtle.sign('HMAC', imported, utf8(JSON.stringify([purpose, value])))))
}
export function generateCode(): string {
  const numbers = new Uint32Array(1)
  do { crypto.getRandomValues(numbers) } while (numbers[0] >= 4_294_000_000)
  return String(numbers[0] % 1_000_000).padStart(6, '0')
}
async function encryptionKey(key: string) {
  const raw = fromBase64(key)
  if (raw.length !== 32) throw new Error('AUTH_CONFIGURATION_REQUIRED')
  return crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt'])
}
export async function seal(key: string, owner: string, value: string): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const ciphertext = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: utf8(`mfa:${owner}:v1`) }, await encryptionKey(key), utf8(value))
  return `v1.${base64url(iv)}.${base64url(new Uint8Array(ciphertext))}`
}
export async function unseal(key: string, owner: string, value: string): Promise<string> {
  const [version, iv, ciphertext] = value.split('.')
  if (version !== 'v1' || !iv || !ciphertext) throw new Error('INVALID_CIPHERTEXT')
  return new TextDecoder().decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: fromBase64(iv), additionalData: utf8(`mfa:${owner}:v1`) }, await encryptionKey(key), fromBase64(ciphertext)))
}

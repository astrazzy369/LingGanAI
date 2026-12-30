// Check decoded JSON too: literal text checks alone miss JSON Unicode escapes.
export function containsSecret(value: unknown, secret: string): boolean {
  if (typeof value === 'string') return value.includes(secret)
  if (Array.isArray(value)) return value.some(item => containsSecret(item, secret))
  if (value && typeof value === 'object') {
    return Object.entries(value).some(([key, item]) => key.includes(secret) || containsSecret(item, secret))
  }
  return false
}

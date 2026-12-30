import {waitMs} from '../providers/runtime'
import type { Env } from '../../src/worker/env'
import { AuthError } from '../auth/errors'
import { readBytes } from '../http/body'
import { mediaProcessorEndpoint, releaseMedia } from '../media/client'

// Only derived bytes live here. Every hit still requires a valid download authorization.
const cache = new Map<string, { bytes: Uint8Array; until: number }>()
const failed = () => new AuthError(503, 'PREVIEW_UNAVAILABLE', '预览暂不可用，请稍后重试')
export async function previewBytes(
  env: Env,
  asset: { object_key: string; content_type: string; file_size: number; checksum_sha256: string | null },
  clip: boolean,
  coverMs: number,
  expiresAt: number,
  analysisEdge?:number,
) {
  const key = JSON.stringify([asset.object_key, asset.checksum_sha256, clip, coverMs,analysisEdge])
  const now = Date.now()
  for (const [k, v] of cache) if (v.until <= now) cache.delete(k)
  const hit = cache.get(key)
  if (hit) return hit.bytes
  const endpoint = mediaProcessorEndpoint(env)
  const object = await env.MEDIA.get(asset.object_key)
  if (!object) throw failed()
  if (object.size !== asset.file_size || object.size > 16 * 1024 * 1024) {
    await object.body.cancel()
    throw failed()
  }
  const invocation = crypto.randomUUID()
  const type = clip ? 'video/mp4' : 'image/jpeg'
  const timeoutMs=await waitMs(env,'preview'),signal=AbortSignal.timeout(timeoutMs)
  try {
    const headers = new Headers({
      'Content-Type': asset.content_type,
      Accept: type,
      'X-Cover-Ms': String(coverMs),
      'X-Process-Timeout-Ms': String(timeoutMs),
      'X-Media-Invocation': invocation,
    })
    if(analysisEdge)headers.set('X-Analysis-Edge',String(analysisEdge))
    if (env.MEDIA_PROCESSOR_TOKEN) headers.set('Authorization', 'Bearer ' + env.MEDIA_PROCESSOR_TOKEN)
    const request = new Request(endpoint + '/process/preview', {
      method: 'POST',
      headers,
      body: await object.arrayBuffer(),
      redirect: 'manual',
      signal,
    })
    const response = env.MEDIA_PROCESSOR ? await env.MEDIA_PROCESSOR.fetch(request) : await fetch(request)
    if (!response.ok || response.headers.get('Content-Type') !== type) {
      await response.body?.cancel()
      throw failed()
    }
    const bytes = await readBytes(response, (analysisEdge?8:1)*1024 * 1024, signal)
    if (
      bytes.length < 12 ||
      (clip ? String.fromCharCode(...bytes.subarray(4, 8)) !== 'ftyp' : bytes[0] !== 255 || bytes[1] !== 216)
    )
      throw failed()
    let size = bytes.length
    for (const entry of cache.values()) size += entry.bytes.length
    for (const [k, v] of cache) {
      if (size <= 8 * 1024 * 1024 && cache.size < 100) break
      cache.delete(k)
      size -= v.bytes.length
    }
    cache.set(key, { bytes, until: Math.min(expiresAt, now + 300000) })
    return bytes
  } catch {
    throw failed()
  } finally {
    await releaseMedia(env, invocation)
  }
}

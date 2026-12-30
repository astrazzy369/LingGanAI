import { onBeforeUnmount, onMounted, shallowReactive } from 'vue'
import { publicPreviewUrl } from '../../services/downloads'

let inflight = 0
const waiters: Array<() => void> = []
async function withSlot(run: () => Promise<void>) {
  if (inflight >= 2) await new Promise<void>((resolve) => waiters.push(resolve))
  else inflight++
  try {
    await run()
  } finally {
    const next = waiters.shift()
    if (next) next()
    else inflight--
  }
}

// Keep only two thumbnail requests in flight per page. Never fall back to a full file request.
export function usePreviews(token: string, ids: string[]) {
  const controller = new AbortController()
  const { signal } = controller
  const urls = shallowReactive(new Map<string, string>())
  const failures = shallowReactive(new Set<string>())
  const queue = ids.slice()
  const pending = new Map<string, Promise<void>>()
  async function load(id: string, clip = false) {
    const key = (clip ? 'clip:' : '') + id
    if (signal.aborted || urls.has(key)) return
    if (pending.has(key)) return pending.get(key)
    failures.delete(key)
    const request = withSlot(async () => {
      try {
        for (let attempt = 0; attempt < 3 && !signal.aborted; attempt++) {
          const response = await fetch(publicPreviewUrl(token, id, clip), {
            signal,
            referrerPolicy: 'no-referrer',
            cache: 'no-store',
          })
          if (!response.ok) {
            await response.body?.cancel()
            if (response.status !== 503 || attempt === 2) break
            await new Promise((resolve) => setTimeout(resolve, 350 * (attempt + 1)))
            continue
          }
          const blob = await response.blob()
          if (!blob.size || blob.type !== (clip ? 'video/mp4' : 'image/jpeg')) break
          if (!signal.aborted) urls.set(key, URL.createObjectURL(blob))
          return
        }
      } catch {
        /* Show a local retry instead of fetching an original. */
      } finally {
        pending.delete(key)
      }
      if (!signal.aborted) failures.add(key)
    })
    pending.set(key, request)
    return request
  }
  async function run() {
    while (queue.length && !signal.aborted) await load(queue.shift()!)
  }
  onMounted(() => {
    void run()
    void run()
  })
  onBeforeUnmount(() => {
    controller.abort()
    for (const url of urls.values()) URL.revokeObjectURL(url)
    urls.clear()
  })
  return { urls, failures, load }
}

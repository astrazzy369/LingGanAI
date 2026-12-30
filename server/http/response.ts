export function json(requestId: string, status: number, data: unknown, code?: string, message?: string) {
  return Response.json({ ok: status < 400, data, error: code ? { code, message } : null, requestId }, {
    status, headers: { 'Cache-Control': 'no-store', 'X-Request-ID': requestId, 'X-Content-Type-Options': 'nosniff' },
  })
}

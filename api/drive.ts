/**
 * GET /api/drive?id=<Google Drive file id>[&rk=<resource key>]
 *
 * Streams a publicly shared Google Drive file ("Anyone with the link") back to the browser, so the
 * Audio Compressor can open it — browsers can't read Drive downloads directly (no CORS headers).
 * Only Google's own hosts are ever contacted, so this can't be used as an open proxy.
 * Streaming keeps it clear of the 4.5 MB function response limit; nothing is stored.
 */

const MAX_BYTES = 400 * 1024 * 1024
const GOOGLE_HOST = /(^|\.)(google\.com|googleusercontent\.com)$/i
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'
// Local tests only: point the proxy at a mock server. Ignored on Vercel.
const TEST_BASE = process.env.VERCEL !== '1' ? process.env.YOLO_TEST_DRIVE_BASE : undefined
const BASE = TEST_BASE || 'https://drive.usercontent.google.com/download'

function jsonError(status: number, error: string) {
  return new Response(JSON.stringify({ error }), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } })
}

const allowed = (u: URL) => (TEST_BASE ? u.origin === new URL(TEST_BASE).origin : u.protocol === 'https:' && GOOGLE_HOST.test(u.hostname))
const NOT_SHARED = 'This file is not shared publicly. In Google Drive choose Share → General access → "Anyone with the link", then try again.'

/** Follow Google's redirects by hand so every hop is checked, carrying cookies between hops. */
async function get(start: URL, signal: AbortSignal) {
  let u = start
  const jar = new Map<string, string>()
  for (let hop = 0; hop < 6; hop++) {
    if (!allowed(u)) throw new Error('redirect')
    if (/^accounts\./i.test(u.hostname)) throw new Error('private')
    const headers: Record<string, string> = { 'user-agent': UA }
    if (jar.size) headers.cookie = [...jar].map(([k, v]) => `${k}=${v}`).join('; ')
    const res = await fetch(u, { headers, redirect: 'manual', signal })
    for (const c of res.headers.getSetCookie?.() ?? []) {
      const [pair] = c.split(';')
      const at = pair.indexOf('=')
      if (at > 0) jar.set(pair.slice(0, at).trim(), pair.slice(at + 1).trim())
    }
    const loc = res.headers.get('location')
    if (res.status >= 300 && res.status < 400 && loc) {
      await res.body?.cancel()
      u = new URL(loc, u)
      continue
    }
    return res
  }
  throw new Error('redirect')
}

/** The "can't scan this file for viruses" page is a small form; pull its fields to confirm the download. */
function confirmUrl(html: string, base: URL) {
  const form = html.match(/<form[^>]*id="download-form"[^>]*>/i) || html.match(/<form[^>]*action="[^"]*download[^"]*"[^>]*>/i)
  if (!form) return null
  const action = form[0].match(/action="([^"]+)"/i)?.[1]
  const next = new URL((action || base.toString()).replace(/&amp;/g, '&'), base)
  let found = false
  for (const m of html.matchAll(/<input[^>]*type="hidden"[^>]*>/gi)) {
    const name = m[0].match(/name="([^"]+)"/i)?.[1], value = m[0].match(/value="([^"]*)"/i)?.[1]
    if (name && value !== undefined) {
      next.searchParams.set(name, value)
      found = true
    }
  }
  return found ? next : null
}

function fileName(disposition: string | null) {
  if (!disposition) return ''
  const star = disposition.match(/filename\*\s*=\s*UTF-8''([^;]+)/i)?.[1]
  if (star) {
    try {
      return decodeURIComponent(star)
    } catch {}
  }
  return disposition.match(/filename\s*=\s*"([^"]+)"/i)?.[1] || disposition.match(/filename\s*=\s*([^;]+)/i)?.[1]?.trim() || ''
}

export async function GET(request: Request) {
  const params = new URL(request.url).searchParams
  const id = params.get('id') || ''
  const rk = params.get('rk') || ''
  if (!/^[A-Za-z0-9_-]{10,200}$/.test(id) || (rk && !/^[A-Za-z0-9_-]{1,100}$/.test(rk))) return jsonError(400, 'That does not look like a Google Drive file link.')

  const first = new URL(BASE)
  first.searchParams.set('id', id)
  first.searchParams.set('export', 'download')
  first.searchParams.set('confirm', 't')
  if (rk) first.searchParams.set('resourcekey', rk)

  let upstream: Response
  try {
    upstream = await get(first, request.signal)
    if ((upstream.headers.get('content-type') || '').includes('text/html') && upstream.ok) {
      const next = confirmUrl(await upstream.text(), first)
      if (!next) return jsonError(403, NOT_SHARED)
      upstream = await get(next, request.signal)
    }
  } catch (err) {
    const m = err instanceof Error ? err.message : ''
    if (m === 'private') return jsonError(403, NOT_SHARED)
    if (m === 'redirect') return jsonError(502, 'Google Drive sent an unexpected response. Download the file and add it from your device instead.')
    return jsonError(502, 'Could not reach Google Drive. Please try again.')
  }

  if (!upstream.ok || !upstream.body || (upstream.headers.get('content-type') || '').includes('text/html')) {
    await upstream.body?.cancel()
    if (upstream.status === 404) return jsonError(404, 'Google Drive could not find that file. Check the link — it must be a file, not a folder.')
    if (upstream.status === 429) return jsonError(429, 'Google is limiting downloads of this file right now. Try again later, or add it from your device.')
    return jsonError(403, NOT_SHARED)
  }

  const length = Number(upstream.headers.get('content-length') || 0)
  if (length > MAX_BYTES) {
    await upstream.body.cancel()
    return jsonError(413, 'That file is larger than 400 MB.')
  }

  const out = new Headers({ 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', 'content-type': upstream.headers.get('content-type') || 'application/octet-stream' })
  if (length) out.set('content-length', String(length))
  const name = fileName(upstream.headers.get('content-disposition'))
  if (name) out.set('x-file-name', encodeURIComponent(name.slice(0, 200)))

  let seen = 0
  const capped = upstream.body.pipeThrough(
    new TransformStream<Uint8Array, Uint8Array>({
      transform(chunk, controller) {
        seen += chunk.length
        if (seen > MAX_BYTES) controller.error(new Error('too large'))
        else controller.enqueue(chunk)
      },
    }),
  )
  return new Response(capped, { status: 200, headers: out })
}

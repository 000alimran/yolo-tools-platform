/**
 * GET /api/download?src=<fbcdn media url>&name=<file name>[&inline=1]
 *
 * Streams a Facebook CDN file back to the browser so it downloads with a proper
 * file name (browsers ignore the download attribute on cross-origin links).
 * Streaming keeps it clear of the 4.5 MB function response limit.
 * Only Facebook's CDN hosts are allowed, so this can't be used as an open proxy.
 */

const ALLOWED_HOST = /(^|\.)fbcdn\.net$/i
const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'

function jsonError(status: number, error: string) {
  return new Response(JSON.stringify({ error }), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
  })
}

function safeName(raw: string | null) {
  const name = (raw || 'yolo-download')
    .replace(/[\\/:*?"<>|\u0000-\u001f]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 120)
  return name || 'yolo-download'
}

function isAllowed(url: URL) {
  return url.protocol === 'https:' && ALLOWED_HOST.test(url.hostname)
}

export async function GET(request: Request) {
  const params = new URL(request.url).searchParams
  let target: URL
  try {
    target = new URL(params.get('src') || '')
  } catch {
    return jsonError(400, 'Missing or invalid media link.')
  }
  if (!isAllowed(target)) return jsonError(403, 'Only Facebook media links can be downloaded here.')

  const headers: Record<string, string> = { 'user-agent': UA, referer: 'https://www.facebook.com/' }
  const range = request.headers.get('range')
  if (range) headers.range = range

  let upstream: Response
  try {
    upstream = await fetch(target, { headers, redirect: 'follow' })
  } catch {
    return jsonError(502, 'Could not reach Facebook. Please try again.')
  }
  if (!isAllowed(new URL(upstream.url))) return jsonError(403, 'Unexpected redirect.')
  if (!upstream.ok || !upstream.body) {
    const expired = upstream.status === 403 || upstream.status === 410
    return jsonError(
      expired ? 410 : 502,
      expired ? 'This download link has expired. Fetch the video again.' : 'Facebook refused the download.',
    )
  }

  const out = new Headers({ 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' })
  for (const h of ['content-type', 'content-length', 'content-range', 'accept-ranges', 'last-modified', 'etag']) {
    const v = upstream.headers.get(h)
    if (v) out.set(h, v)
  }
  if (params.get('inline') !== '1') {
    const name = safeName(params.get('name'))
    const ascii = name.replace(/[^\x20-\x7e]/g, '_').replace(/"/g, "'")
    out.set('content-disposition', `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(name)}`)
  }

  return new Response(upstream.body, { status: upstream.status, headers: out })
}

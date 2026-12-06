/**
 * Shared helpers for API routes that fetch a URL a visitor typed in (Website Grader, Brand Kit).
 * Blocks private/internal addresses so the tools can't be used to reach anything but the public web.
 */
import { lookup } from 'node:dns/promises'
import { isIP } from 'node:net'

export const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 YOLOTools/1.0 (+https://tools.theyolostudio.com)'

export function json(status: number, body: unknown, extra: Record<string, string> = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...extra },
  })
}

function privateV4(ip: string) {
  const [a, b] = ip.split('.').map(Number)
  return (
    a === 0 || a === 10 || a === 127 || (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 198 && (b === 18 || b === 19)) || a >= 224
  )
}
function privateIp(ip: string) {
  if (isIP(ip) === 4) return privateV4(ip)
  const v = ip.toLowerCase()
  if (v.startsWith('::ffff:')) return privateV4(v.slice(7))
  return v === '::' || v === '::1' || v.startsWith('fc') || v.startsWith('fd') || v.startsWith('fe8') || v.startsWith('fe9') || v.startsWith('fea') || v.startsWith('feb')
}

const TEST_ALLOW_LOCAL = process.env.YOLO_TEST_ALLOW_LOCAL === '1' && process.env.VERCEL !== '1'

export function normalizeUrl(raw: string): URL {
  let s = (raw || '').trim()
  if (!s) throw new Error('Enter a website address.')
  if (!/^https?:\/\//i.test(s)) s = `https://${s}`
  const u = new URL(s)
  if (!['http:', 'https:'].includes(u.protocol)) throw new Error('Only http and https websites can be checked.')
  if (TEST_ALLOW_LOCAL) return u
  if (u.port && !['80', '443'].includes(u.port)) throw new Error('Only standard web ports are allowed.')
  if (!u.hostname.includes('.') || u.hostname.endsWith('.local') || u.hostname.endsWith('.internal')) throw new Error('Enter a public website address.')
  return u
}

export async function assertPublic(u: URL) {
  if (TEST_ALLOW_LOCAL) return
  if (isIP(u.hostname)) {
    if (privateIp(u.hostname)) throw new Error('That address is not a public website.')
    return
  }
  const addrs = await lookup(u.hostname, { all: true }).catch(() => [])
  if (!addrs.length) throw new Error("We couldn't find that website. Check the address.")
  if (addrs.some((a) => privateIp(a.address))) throw new Error('That address is not a public website.')
}

export type Fetched = { url: string; status: number; headers: Headers; body: string; bytes: number; ms: number; redirects: number }

/** GET a public URL, following up to 5 redirects (each re-checked), reading at most `maxBytes`. */
export async function safeGet(input: URL | string, { maxBytes = 2_500_000, timeoutMs = 12_000, accept = 'text/html,*/*;q=0.8' } = {}): Promise<Fetched> {
  let u = typeof input === 'string' ? normalizeUrl(input) : input
  const started = Date.now()
  let redirects = 0
  for (;;) {
    await assertPublic(u)
    const res = await fetch(u, {
      redirect: 'manual',
      headers: { 'user-agent': UA, accept, 'accept-language': 'en-US,en;q=0.9,bn;q=0.8' },
      signal: AbortSignal.timeout(timeoutMs),
    })
    const loc = res.headers.get('location')
    if (res.status >= 300 && res.status < 400 && loc) {
      if (++redirects > 5) throw new Error('The website redirects too many times.')
      u = normalizeUrl(new URL(loc, u).toString())
      continue
    }
    const reader = res.body?.getReader()
    const chunks: Uint8Array[] = []
    let bytes = 0
    if (reader) {
      for (;;) {
        const { done, value } = await reader.read()
        if (done) break
        bytes += value.length
        if (bytes > maxBytes) {
          chunks.push(value.subarray(0, value.length - (bytes - maxBytes)))
          await reader.cancel()
          break
        }
        chunks.push(value)
      }
    }
    const body = new TextDecoder('utf-8', { fatal: false }).decode(Buffer.concat(chunks))
    return { url: u.toString(), status: res.status, headers: res.headers, body, bytes, ms: Date.now() - started, redirects }
  }
}

export function friendlyFetchError(err: unknown) {
  const m = err instanceof Error ? err.message : String(err)
  if (/timeout|aborted/i.test(m)) return 'The website took too long to respond.'
  if (/ENOTFOUND|couldn't find/i.test(m)) return "We couldn't find that website. Check the address."
  if (/certificate|SSL|TLS/i.test(m)) return 'The website has an SSL/HTTPS problem.'
  if (/public|ports|http and https|Enter a/i.test(m)) return m
  return "We couldn't load that website. It may be down or blocking automated checks."
}

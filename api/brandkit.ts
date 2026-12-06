/**
 * GET /api/brandkit?url=example.com
 *
 * Brand Kit from URL: pulls a website's name, logo candidates, brand colours, fonts and social links
 * from its HTML and up to 4 stylesheets.
 */
import { parse } from 'node-html-parser'
import { friendlyFetchError, json, normalizeUrl, safeGet } from './_lib/net.js'

type RGB = [number, number, number]

const NAMED: Record<string, string> = { white: '#ffffff', black: '#000000', red: '#ff0000', blue: '#0000ff', green: '#008000', orange: '#ffa500', purple: '#800080', navy: '#000080', teal: '#008080', maroon: '#800000', gold: '#ffd700' }
const GENERIC_FONTS = new Set(['sans-serif', 'serif', 'monospace', 'cursive', 'fantasy', 'system-ui', 'ui-sans-serif', 'ui-serif', 'ui-monospace', '-apple-system', 'blinkmacsystemfont', 'segoe ui', 'roboto', 'helvetica neue', 'helvetica', 'arial', 'noto sans', 'apple color emoji', 'segoe ui emoji', 'segoe ui symbol', 'noto color emoji', 'inherit', 'initial', 'unset', 'var', 'emoji', 'times new roman', 'times', 'courier new', 'courier', 'liberation sans', 'georgia', 'sans', 'icons', 'fontawesome', 'font awesome 5 free', 'font awesome 6 free', 'font awesome 5 brands', 'font awesome 6 brands', 'dashicons', 'eicons', 'swiper-icons', 'slick', 'revicons', 'star', 'woocommerce', 'icomoon'])

const hex = (r: number, g: number, b: number) => '#' + [r, g, b].map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0')).join('')
function toRgb(raw: string): RGB | null {
  const s = raw.trim().toLowerCase()
  if (NAMED[s]) return toRgb(NAMED[s])
  let m = s.match(/^#([0-9a-f]{3,8})$/)
  if (m) {
    let h = m[1]
    if (h.length === 3 || h.length === 4) h = h.slice(0, 3).split('').map((c) => c + c).join('')
    if (h.length === 8) {
      if (parseInt(h.slice(6), 16) < 128) return null // mostly transparent
      h = h.slice(0, 6)
    }
    if (h.length !== 6) return null
    return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)]
  }
  m = s.match(/^rgba?\(\s*(\d+)[ ,]+(\d+)[ ,]+(\d+)(?:\s*[,/]\s*([\d.]+%?))?\s*\)$/)
  if (m) {
    if (m[4] && parseFloat(m[4]) < (m[4].endsWith('%') ? 50 : 0.5)) return null
    return [+m[1], +m[2], +m[3]]
  }
  return null
}
function hsl([r, g, b]: RGB) {
  const R = r / 255, G = g / 255, B = b / 255
  const max = Math.max(R, G, B), min = Math.min(R, G, B), l = (max + min) / 2
  const d = max - min
  const s = d === 0 ? 0 : d / (1 - Math.abs(2 * l - 1))
  let h = 0
  if (d) h = max === R ? ((G - B) / d) % 6 : max === G ? (B - R) / d + 2 : (R - G) / d + 4
  return { h: (h * 60 + 360) % 360, s, l }
}
const dist = (a: RGB, b: RGB) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2])

function collectColors(css: string, score: Map<string, number>, boost = 1) {
  const add = (raw: string, w: number) => {
    const rgb = toRgb(raw)
    if (rgb) score.set(hex(...rgb), (score.get(hex(...rgb)) || 0) + w * boost)
  }
  // Brand-ish custom properties count much more than ordinary declarations
  for (const m of css.matchAll(/--[\w-]*(primary|brand|accent|secondary|theme|main|highlight|cta)[\w-]*\s*:\s*(#[0-9a-f]{3,8}\b|rgba?\([^)]+\))/gi)) add(m[2], 25)
  for (const m of css.matchAll(/(?:background(?:-color)?|color|border(?:-color)?|fill|stroke)\s*:\s*[^;{}]*?(#[0-9a-f]{3,8}\b|rgba?\([^)]+\))/gi)) add(m[1], 1)
  for (const m of css.matchAll(/(#[0-9a-f]{6}\b)/gi)) add(m[1], 0.2)
}

function collectFonts(css: string, score: Map<string, number>, boost = 1) {
  for (const m of css.matchAll(/font-family\s*:\s*([^;{}]+)/gi)) {
    const first = m[1].split(',')[0].replace(/["']/g, '').replace(/!important/i, '').trim()
    if (first && !first.startsWith('var(') && !GENERIC_FONTS.has(first.toLowerCase()) && first.length < 40) score.set(first, (score.get(first) || 0) + boost)
  }
  for (const m of css.matchAll(/@font-face\s*{[^}]*font-family\s*:\s*["']?([^;"'}]+)/gi)) {
    const f = m[1].trim()
    if (!GENERIC_FONTS.has(f.toLowerCase())) score.set(f, (score.get(f) || 0) + 2 * boost)
  }
}

export async function GET(request: Request) {
  const raw = new URL(request.url).searchParams.get('url') || ''
  let target: URL
  try {
    target = normalizeUrl(raw)
  } catch (err) {
    return json(400, { error: err instanceof Error ? err.message : 'Enter a valid website address.' })
  }
  let page
  try {
    page = await safeGet(target)
  } catch (err) {
    return json(422, { error: friendlyFetchError(err) })
  }
  if (page.status >= 400) return json(422, { error: `The website answered with an error (HTTP ${page.status}).` })

  const base = new URL(page.url)
  const abs = (h?: string | null) => {
    if (!h || h.startsWith('data:') && h.length > 200000) return null
    try {
      return new URL(h, base).toString()
    } catch {
      return null
    }
  }
  const root = parse(page.body, { lowerCaseTagName: true, comment: false })
  const metaC = (sel: string) => root.querySelector(sel)?.getAttribute('content')?.trim() || ''

  // ---- name & description
  const title = root.querySelector('title')?.text.trim() || ''
  const name = metaC('meta[property="og:site_name"]') || metaC('meta[name="application-name"]') || title.split(/\s[|\-–—:]\s/)[0].trim() || base.hostname.replace(/^www\./, '')
  const description = metaC('meta[name="description"]') || metaC('meta[property="og:description"]')

  // ---- logos
  const logos: { url: string; kind: string }[] = []
  const pushLogo = (u: string | null, kind: string) => {
    if (u && !logos.some((l) => l.url === u) && logos.length < 8) logos.push({ url: u, kind })
  }
  for (const img of root.querySelectorAll('header img, nav img, a[class*="logo" i] img, [class*="logo" i] img, img[class*="logo" i], img[id*="logo" i], img[alt*="logo" i], img[src*="logo" i]')) {
    pushLogo(abs(img.getAttribute('src') || img.getAttribute('data-src') || img.getAttribute('data-lazy-src')), 'Logo')
    if (logos.length >= 3) break
  }
  const svgLogo = root.querySelector('[class*="logo" i] svg, svg[class*="logo" i], svg[aria-label*="logo" i], a[class*="brand" i] svg')
  if (logos.length < 2 && svgLogo && svgLogo.toString().length > 400 && svgLogo.toString().length < 60000) logos.push({ url: 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svgLogo.toString().replace(/<svg(?![^>]*xmlns=)/, '<svg xmlns="http://www.w3.org/2000/svg"')), kind: 'Inline SVG logo' })
  pushLogo(abs(root.querySelector('link[rel="apple-touch-icon"], link[rel="apple-touch-icon-precomposed"]')?.getAttribute('href')), 'App icon')
  const icons = root.querySelectorAll('link[rel~="icon"]').sort((a, b) => parseInt(b.getAttribute('sizes') || '0') - parseInt(a.getAttribute('sizes') || '0'))
  pushLogo(abs(icons[0]?.getAttribute('href')), 'Favicon')
  pushLogo(abs(metaC('meta[property="og:image"]')), 'Share image')
  if (!icons.length) pushLogo(`${base.origin}/favicon.ico`, 'Favicon')

  // ---- stylesheets (up to 4, same site or common CDNs), plus inline CSS
  const colorScore = new Map<string, number>()
  const fontScore = new Map<string, number>()
  const theme = metaC('meta[name="theme-color"]')
  if (theme) collectColors(`--brand-theme: ${theme};`, colorScore, 2)
  const inline = root.querySelectorAll('style').map((s) => s.text).join('\n') + '\n' + root.querySelectorAll('[style]').map((e) => e.getAttribute('style')).join(';\n')
  collectColors(inline, colorScore, 1.5)
  collectFonts(inline, fontScore, 1.5)

  const googleFonts = new Set<string>()
  const sheetUrls: string[] = []
  for (const l of root.querySelectorAll('link[rel="stylesheet"], link[as="style"]')) {
    const href = abs(l.getAttribute('href'))
    if (!href) continue
    if (/fonts\.googleapis\.com/.test(href)) {
      for (const m of href.matchAll(/family=([^&:]+)/g)) googleFonts.add(decodeURIComponent(m[1]).replace(/\+/g, ' ').split(':')[0])
      continue
    }
    if (/font-?awesome|bootstrap-icons|dashicons|elementor-icons|swiper|slick|animate\.|wp-block-library|woocommerce-smallscreen/i.test(href)) continue
    if (sheetUrls.length < 4) sheetUrls.push(href)
  }
  for (const m of inline.matchAll(/@import\s+url\(["']?(https:\/\/fonts\.googleapis\.com[^)"']+)/g)) for (const f of m[1].matchAll(/family=([^&:]+)/g)) googleFonts.add(decodeURIComponent(f[1]).replace(/\+/g, ' '))

  const sheets = await Promise.all(sheetUrls.map((u) => safeGet(u, { maxBytes: 900_000, timeoutMs: 8000, accept: 'text/css,*/*;q=0.5' }).then((r) => (r.status < 400 ? r.body : '')).catch(() => '')))
  for (const css of sheets) {
    collectColors(css, colorScore)
    collectFonts(css, fontScore)
    for (const m of css.matchAll(/fonts\.googleapis\.com\/css2?\?[^)"']*family=([^&:)"']+)/g)) googleFonts.add(decodeURIComponent(m[1]).replace(/\+/g, ' '))
  }

  // ---- pick colours: brand (saturated) vs neutrals, merging near-duplicates
  const ranked = [...colorScore.entries()].sort((a, b) => b[1] - a[1]).map(([h, s]) => ({ hex: h, score: s, rgb: toRgb(h)! }))
  const brand: typeof ranked = []
  const neutral: typeof ranked = []
  for (const c of ranked) {
    const { s, l } = hsl(c.rgb)
    const isNeutral = s < 0.18 || l < 0.13 || l > 0.96
    const bucket = isNeutral ? neutral : brand
    if (bucket.some((x) => dist(x.rgb, c.rgb) < 34)) continue
    if (bucket.length < (isNeutral ? 4 : 6)) bucket.push(c)
  }

  // ---- fonts
  const fonts = [...fontScore.entries()].sort((a, b) => b[1] - a[1]).map(([f]) => f).filter((f) => !/fallback$/i.test(f) && !f.startsWith('__'))
  for (const g of googleFonts) if (!fonts.some((f) => f.toLowerCase() === g.toLowerCase())) fonts.push(g)
  const fontList = fonts.slice(0, 4).map((f) => ({ family: f, google: [...googleFonts].some((g) => g.toLowerCase() === f.toLowerCase()) }))

  // ---- socials
  const socialHosts: [string, RegExp][] = [
    ['Facebook', /facebook\.com\/(?!sharer|share|dialog|plugins|tr\b)/i], ['Instagram', /instagram\.com\//i], ['LinkedIn', /linkedin\.com\/(company|in|school)\//i],
    ['YouTube', /youtube\.com\/(@|c\/|channel\/|user\/)/i], ['TikTok', /tiktok\.com\/@/i], ['X', /(?:twitter|x)\.com\/(?!intent|share|home)[A-Za-z0-9_]+/i],
    ['WhatsApp', /wa\.me\/|api\.whatsapp\.com/i], ['Pinterest', /pinterest\.[a-z.]+\/(?!pin\/create)/i],
  ]
  const socials: { name: string; url: string }[] = []
  for (const a of root.querySelectorAll('a[href]')) {
    const href = a.getAttribute('href') || ''
    for (const [n, re] of socialHosts) if (re.test(href) && !socials.some((s) => s.name === n)) socials.push({ name: n, url: href.split('?')[0] })
  }

  return json(200, {
    url: base.toString(),
    host: base.hostname.replace(/^www\./, ''),
    name,
    description,
    logos,
    colors: { brand: brand.map((c) => c.hex), neutral: neutral.map((c) => c.hex), theme: theme || null },
    fonts: fontList,
    socials,
  }, { 'cache-control': 'public, s-maxage=3600' })
}

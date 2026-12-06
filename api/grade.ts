/**
 * GET /api/grade?url=example.com
 *
 * Website Grader: Google PageSpeed (mobile) + on-page checks a marketer cares about,
 * scored in five categories. Env PSI_API_KEY (free, Google Cloud) is optional but avoids PageSpeed's shared quota.
 */
import { parse, type HTMLElement } from 'node-html-parser'
import { assertPublic, friendlyFetchError, json, normalizeUrl, safeGet, UA } from './_lib/net.js'

type Status = 'pass' | 'warn' | 'fail'
type Category = 'performance' | 'seo' | 'mobile' | 'trust' | 'marketing'
type Check = { id: string; category: Category; label: string; status: Status; detail: string; fix?: string; weight: number }

const WEIGHTS: Record<Category, number> = { performance: 25, seo: 25, mobile: 15, trust: 15, marketing: 20 }

async function pagespeed(url: string) {
  const qs = new URLSearchParams({ url, strategy: 'mobile', category: 'performance' })
  if (process.env.PSI_API_KEY) qs.set('key', process.env.PSI_API_KEY)
  try {
    const r = await fetch(`https://www.googleapis.com/pagespeedonline/v5/runPagespeed?${qs}`, { signal: AbortSignal.timeout(50000) })
    if (!r.ok) {
      console.error('[grade] PSI', r.status)
      return null
    }
    const d = await r.json()
    const lh = d.lighthouseResult
    const a = lh?.audits || {}
    const n = (k: string) => (typeof a[k]?.numericValue === 'number' ? a[k].numericValue : null)
    return {
      score: Math.round((lh?.categories?.performance?.score ?? 0) * 100),
      lcp: n('largest-contentful-paint'),
      cls: n('cumulative-layout-shift'),
      tbt: n('total-blocking-time'),
      fcp: n('first-contentful-paint'),
      si: n('speed-index'),
    }
  } catch (err) {
    console.error('[grade] PSI failed', err)
    return null
  }
}

async function exists(url: string, contains?: RegExp) {
  try {
    const r = await safeGet(url, { maxBytes: 200_000, timeoutMs: 7000, accept: 'text/plain,application/xml,*/*' })
    return r.status === 200 && (!contains || contains.test(r.body))
  } catch {
    return false
  }
}

async function redirectsToHttps(host: string) {
  try {
    const u = new URL(`http://${host}/`)
    await assertPublic(u)
    const r = await fetch(u, { redirect: 'manual', headers: { 'user-agent': UA }, signal: AbortSignal.timeout(7000) })
    return r.status >= 300 && r.status < 400 && (r.headers.get('location') || '').startsWith('https://')
  } catch {
    return null
  }
}

const meta = (root: HTMLElement, attr: string, name: string) =>
  root.querySelector(`meta[${attr}="${name}"]`)?.getAttribute('content')?.trim() || ''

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

  const finalUrl = new URL(page.url)
  const [psi, robots, sitemap, httpsRedirect] = await Promise.all([
    pagespeed(finalUrl.toString()),
    exists(`${finalUrl.origin}/robots.txt`, /user-agent|sitemap|disallow|allow/i),
    exists(`${finalUrl.origin}/sitemap.xml`, /<(urlset|sitemapindex)/i),
    finalUrl.protocol === 'https:' ? redirectsToHttps(finalUrl.host) : Promise.resolve(false),
  ])

  const html = page.body
  const root = parse(html, { lowerCaseTagName: true, comment: false })
  const checks: Check[] = []
  const add = (c: Check) => checks.push(c)
  const text = root.querySelector('body')?.text || ''

  // ---------- Performance
  if (psi) {
    add({
      id: 'psi', category: 'performance', weight: 6, label: 'Mobile speed score (Google PageSpeed)',
      status: psi.score >= 90 ? 'pass' : psi.score >= 50 ? 'warn' : 'fail',
      detail: `${psi.score}/100 on a mid-range phone.`,
      fix: psi.score < 90 ? 'Compress images (WebP/AVIF), lazy-load below the fold, cut unused scripts and third-party widgets.' : undefined,
    })
    if (psi.lcp != null)
      add({
        id: 'lcp', category: 'performance', weight: 3, label: 'Main content loads fast (LCP)',
        status: psi.lcp <= 2500 ? 'pass' : psi.lcp <= 4000 ? 'warn' : 'fail',
        detail: `${(psi.lcp / 1000).toFixed(1)}s — Google wants under 2.5s.`,
        fix: psi.lcp > 2500 ? 'Make the hero image smaller and preload it; avoid sliders and heavy fonts above the fold.' : undefined,
      })
    if (psi.cls != null)
      add({
        id: 'cls', category: 'performance', weight: 2, label: 'Layout stays stable while loading (CLS)',
        status: psi.cls <= 0.1 ? 'pass' : psi.cls <= 0.25 ? 'warn' : 'fail',
        detail: `${psi.cls.toFixed(2)} — under 0.10 is good.`,
        fix: psi.cls > 0.1 ? 'Give images and embeds fixed width/height; reserve space for banners and popups.' : undefined,
      })
  } else {
    add({
      id: 'ttfb', category: 'performance', weight: 4, label: 'Server responds quickly',
      status: page.ms <= 800 ? 'pass' : page.ms <= 1800 ? 'warn' : 'fail',
      detail: `First response in ${(page.ms / 1000).toFixed(1)}s (Google PageSpeed was unavailable, so this is a basic check).`,
      fix: page.ms > 800 ? 'Use caching and a CDN; check the hosting plan.' : undefined,
    })
  }
  const kb = Math.round(page.bytes / 1024)
  add({
    id: 'html-size', category: 'performance', weight: 1, label: 'Page HTML is lean',
    status: kb <= 150 ? 'pass' : kb <= 400 ? 'warn' : 'fail', detail: `${kb} KB of HTML.`,
    fix: kb > 150 ? 'Remove inline page-builder bloat and unused sections.' : undefined,
  })
  const scripts = root.querySelectorAll('script[src]').length
  add({
    id: 'scripts', category: 'performance', weight: 1, label: 'Not too many scripts',
    status: scripts <= 15 ? 'pass' : scripts <= 30 ? 'warn' : 'fail', detail: `${scripts} external scripts.`,
    fix: scripts > 15 ? 'Remove plugins/apps you no longer use; load chat and tracking widgets after the page.' : undefined,
  })

  // ---------- SEO
  const title = root.querySelector('title')?.text.trim() || ''
  add({
    id: 'title', category: 'seo', weight: 3, label: 'Page title',
    status: !title ? 'fail' : title.length >= 15 && title.length <= 65 ? 'pass' : 'warn',
    detail: title ? `"${title.slice(0, 90)}" (${title.length} characters)` : 'No <title> found.',
    fix: !title || title.length < 15 || title.length > 65 ? 'Write a 15–65 character title: main service + city/brand.' : undefined,
  })
  const desc = meta(root, 'name', 'description')
  add({
    id: 'description', category: 'seo', weight: 2, label: 'Meta description',
    status: !desc ? 'fail' : desc.length >= 70 && desc.length <= 165 ? 'pass' : 'warn',
    detail: desc ? `${desc.length} characters.` : 'Missing — Google will pick random text for your search snippet.',
    fix: !desc || desc.length < 70 || desc.length > 165 ? 'Add a 70–160 character description with your offer and a reason to click.' : undefined,
  })
  const h1s = root.querySelectorAll('h1')
  add({
    id: 'h1', category: 'seo', weight: 2, label: 'One clear H1 heading',
    status: h1s.length === 1 ? 'pass' : h1s.length === 0 ? 'fail' : 'warn',
    detail: h1s.length === 0 ? 'No H1 on the page.' : h1s.length === 1 ? `"${h1s[0].text.trim().slice(0, 80)}"` : `${h1s.length} H1 headings.`,
    fix: h1s.length !== 1 ? 'Use exactly one H1 that says what you do.' : undefined,
  })
  const imgs = root.querySelectorAll('img')
  const withAlt = imgs.filter((i) => (i.getAttribute('alt') || '').trim()).length
  const altPct = imgs.length ? Math.round((withAlt / imgs.length) * 100) : 100
  add({
    id: 'alt', category: 'seo', weight: 1, label: 'Images have alt text',
    status: altPct >= 90 ? 'pass' : altPct >= 50 ? 'warn' : 'fail', detail: `${withAlt} of ${imgs.length} images (${altPct}%).`,
    fix: altPct < 90 ? 'Describe each meaningful image in its alt text — helps Google Images and screen readers.' : undefined,
  })
  const canonical = root.querySelector('link[rel="canonical"]')?.getAttribute('href')
  add({ id: 'canonical', category: 'seo', weight: 1, label: 'Canonical URL', status: canonical ? 'pass' : 'warn', detail: canonical ? canonical.slice(0, 100) : 'Not set.', fix: canonical ? undefined : 'Add <link rel="canonical"> to avoid duplicate-page issues.' })
  const lang = root.querySelector('html')?.getAttribute('lang')
  add({ id: 'lang', category: 'seo', weight: 1, label: 'Page language declared', status: lang ? 'pass' : 'warn', detail: lang ? `lang="${lang}"` : 'Missing.', fix: lang ? undefined : 'Add lang="en" or lang="bn" to the <html> tag.' })
  add({ id: 'robots', category: 'seo', weight: 1, label: 'robots.txt', status: robots ? 'pass' : 'warn', detail: robots ? 'Found.' : 'Not found.', fix: robots ? undefined : 'Add a robots.txt that points to your sitemap.' })
  add({ id: 'sitemap', category: 'seo', weight: 2, label: 'XML sitemap', status: sitemap ? 'pass' : 'warn', detail: sitemap ? 'Found at /sitemap.xml.' : 'Not found at /sitemap.xml.', fix: sitemap ? undefined : 'Generate a sitemap and submit it in Google Search Console.' })
  const ld = root.querySelectorAll('script[type="application/ld+json"]').length
  add({ id: 'schema', category: 'seo', weight: 1, label: 'Structured data (Schema.org)', status: ld ? 'pass' : 'warn', detail: ld ? `${ld} block(s).` : 'None.', fix: ld ? undefined : 'Add LocalBusiness / Organization schema so Google shows richer results.' })
  const noindex = /noindex/i.test(meta(root, 'name', 'robots'))
  if (noindex) add({ id: 'noindex', category: 'seo', weight: 4, label: 'Page is allowed in Google', status: 'fail', detail: 'The page tells Google not to index it (noindex).', fix: 'Remove the noindex robots tag unless this is intentional.' })

  // ---------- Mobile
  const viewport = meta(root, 'name', 'viewport')
  add({ id: 'viewport', category: 'mobile', weight: 4, label: 'Mobile-friendly viewport', status: /width=device-width/i.test(viewport) ? 'pass' : 'fail', detail: viewport || 'No viewport tag — the page will look zoomed-out on phones.', fix: /width=device-width/i.test(viewport) ? undefined : 'Add <meta name="viewport" content="width=device-width, initial-scale=1">.' })
  if (psi)
    add({
      id: 'mobile-speed', category: 'mobile', weight: 3, label: 'Usable quickly on a phone',
      status: (psi.tbt ?? 0) <= 200 ? 'pass' : (psi.tbt ?? 0) <= 600 ? 'warn' : 'fail',
      detail: `Main thread blocked for ${Math.round(psi.tbt ?? 0)} ms (Total Blocking Time).`,
      fix: (psi.tbt ?? 0) > 200 ? 'Defer heavy JavaScript (chat widgets, sliders, trackers) until after load.' : undefined,
    })
  const tap = root.querySelectorAll('a[href^="tel:"]').length
  add({ id: 'tel', category: 'mobile', weight: 2, label: 'Tap-to-call phone link', status: tap ? 'pass' : 'warn', detail: tap ? 'Found.' : 'No tel: link — mobile visitors can’t call in one tap.', fix: tap ? undefined : 'Link your phone number with href="tel:+8801…".' })
  const icon = root.querySelector('link[rel~="icon"], link[rel="apple-touch-icon"]')
  add({ id: 'favicon', category: 'mobile', weight: 1, label: 'Favicon / app icon', status: icon ? 'pass' : 'warn', detail: icon ? 'Found.' : 'Missing.', fix: icon ? undefined : 'Add a favicon and an apple-touch-icon.' })

  // ---------- Trust
  const https = finalUrl.protocol === 'https:'
  add({ id: 'https', category: 'trust', weight: 5, label: 'Secure connection (HTTPS)', status: https ? 'pass' : 'fail', detail: https ? 'The site loads over HTTPS.' : 'The site is not on HTTPS — browsers show "Not secure".', fix: https ? undefined : 'Install a free SSL certificate and force HTTPS.' })
  if (https && httpsRedirect !== null)
    add({ id: 'http-redirect', category: 'trust', weight: 2, label: 'http:// redirects to https://', status: httpsRedirect ? 'pass' : 'warn', detail: httpsRedirect ? 'Yes.' : 'Visitors typing http:// are not sent to the secure version.', fix: httpsRedirect ? undefined : 'Turn on "Force HTTPS" in hosting or Cloudflare.' })
  const mixed = https ? (html.match(/(?:src|href)=["']http:\/\/[^"']+\.(?:js|css|png|jpe?g|webp|gif|svg)/gi) || []).length : 0
  if (https) add({ id: 'mixed', category: 'trust', weight: 1, label: 'No insecure (http) assets', status: mixed ? 'warn' : 'pass', detail: mixed ? `${mixed} asset(s) loaded over http.` : 'All assets load securely.', fix: mixed ? 'Change asset links to https://.' : undefined })
  const hrefs = root.querySelectorAll('a[href]').map((a) => a.getAttribute('href') || '')
  const privacy = hrefs.some((h) => /privacy|policy|গোপনীয়তা/i.test(h)) || /privacy policy|গোপনীয়তা নীতি/i.test(text)
  add({ id: 'privacy', category: 'trust', weight: 1, label: 'Privacy policy', status: privacy ? 'pass' : 'warn', detail: privacy ? 'Linked.' : 'Not found — needed for ads and lead forms.', fix: privacy ? undefined : 'Add a privacy policy page and link it in the footer (Meta and Google ads expect it).' })
  const contact = hrefs.some((h) => /^mailto:|^tel:|wa\.me|whatsapp|\/contact/i.test(h))
  add({ id: 'contact', category: 'trust', weight: 2, label: 'Easy to contact', status: contact ? 'pass' : 'fail', detail: contact ? 'Contact links found.' : 'No email, phone, WhatsApp or contact page link found.', fix: contact ? undefined : 'Add a clear contact button in the header and footer.' })

  // ---------- Marketing readiness
  const ga = /gtag\(|googletagmanager\.com\/gtag|google-analytics\.com|G-[A-Z0-9]{6,}/.test(html)
  const gtm = /googletagmanager\.com\/gtm\.js|GTM-[A-Z0-9]{4,}/.test(html)
  add({ id: 'analytics', category: 'marketing', weight: 4, label: 'Google Analytics / Tag Manager', status: ga || gtm ? 'pass' : 'fail', detail: ga || gtm ? [ga && 'GA4', gtm && 'GTM'].filter(Boolean).join(' + ') + ' found.' : 'No analytics found — you can’t see where visitors come from.', fix: ga || gtm ? undefined : 'Install GA4 (ideally through Google Tag Manager).' })
  const pixel = /connect\.facebook\.net\/[^"']*fbevents\.js|fbq\(['"]init/.test(html)
  add({ id: 'pixel', category: 'marketing', weight: 4, label: 'Meta Pixel (Facebook/Instagram ads)', status: pixel ? 'pass' : 'fail', detail: pixel ? 'Found.' : 'Not found — Facebook/Instagram ads can’t optimise or retarget visitors.', fix: pixel ? undefined : 'Install the Meta Pixel and Conversions API.' })
  const ogTitle = meta(root, 'property', 'og:title'), ogImage = meta(root, 'property', 'og:image')
  add({ id: 'og', category: 'marketing', weight: 3, label: 'Social share preview (Open Graph)', status: ogTitle && ogImage ? 'pass' : ogTitle || ogImage ? 'warn' : 'fail', detail: ogTitle && ogImage ? 'Title and image set.' : 'Links shared on Facebook/WhatsApp won’t show a proper preview.', fix: ogTitle && ogImage ? undefined : 'Add og:title, og:description and a 1200×630 og:image.' })
  const socials = ['facebook.com', 'instagram.com', 'linkedin.com', 'youtube.com', 'tiktok.com', 'x.com', 'twitter.com'].filter((d) => hrefs.some((h) => h.includes(d)))
  add({ id: 'social', category: 'marketing', weight: 2, label: 'Linked social profiles', status: socials.length >= 2 ? 'pass' : socials.length ? 'warn' : 'fail', detail: socials.length ? socials.map((s) => s.replace('.com', '')).join(', ') : 'None found.', fix: socials.length >= 2 ? undefined : 'Link your active social profiles in the footer.' })
  const wa = hrefs.some((h) => /wa\.me|api\.whatsapp\.com|whatsapp:/i.test(h))
  add({ id: 'whatsapp', category: 'marketing', weight: 2, label: 'WhatsApp click-to-chat', status: wa ? 'pass' : 'warn', detail: wa ? 'Found.' : 'No WhatsApp link — the fastest lead channel in Bangladesh.', fix: wa ? undefined : 'Add a WhatsApp button with a pre-filled message (try our WhatsApp Link tool).' })
  const forms = root.querySelectorAll('form').filter((f) => f.querySelector('input[type="email"], input[type="tel"], input[name*="phone" i], input[name*="email" i], textarea')).length
  add({ id: 'form', category: 'marketing', weight: 3, label: 'Lead capture form', status: forms ? 'pass' : 'warn', detail: forms ? `${forms} form(s) found.` : 'No enquiry or signup form on this page.', fix: forms ? undefined : 'Add a short enquiry form (name, phone, need) above the footer.' })

  // ---------- Scores
  const pts = (s: Status) => (s === 'pass' ? 1 : s === 'warn' ? 0.5 : 0)
  const categories = (Object.keys(WEIGHTS) as Category[]).map((cat) => {
    const list = checks.filter((c) => c.category === cat)
    const total = list.reduce((a, c) => a + c.weight, 0)
    let score = total ? Math.round((list.reduce((a, c) => a + pts(c.status) * c.weight, 0) / total) * 100) : 0
    if (cat === 'performance' && psi) score = Math.round(psi.score * 0.7 + score * 0.3)
    return { id: cat, score, issues: list.filter((c) => c.status !== 'pass').length }
  })
  const overall = Math.round(categories.reduce((a, c) => a + c.score * WEIGHTS[c.id], 0) / 100)
  const order: Record<Status, number> = { fail: 0, warn: 1, pass: 2 }
  checks.sort((a, b) => order[a.status] - order[b.status] || b.weight - a.weight)

  return json(200, {
    url: finalUrl.toString(),
    host: finalUrl.host,
    title,
    overall,
    categories,
    pagespeed: psi,
    checks,
    checked_at: new Date().toISOString(),
  }, { 'cache-control': psi ? 'public, s-maxage=600' : 'no-store' })
}

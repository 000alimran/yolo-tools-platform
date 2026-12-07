/**
 * Draws the 1200×630 share image for the homepage and every tool into public/og/<slug>.jpg.
 * Run after adding or renaming a tool:
 *   npm i --no-save playwright && npx playwright install chromium && node scripts/make-og.mjs
 * (needs Playwright's Chromium; fonts load from Google Fonts, or from OG_FONT_DIR if set).
 */
import { existsSync, mkdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import * as icons from 'lucide-react'
import { chromium } from 'playwright'
import { HOME, readTools } from './tools-meta.mjs'

const out = fileURLToPath(new URL('../public/og/', import.meta.url))
mkdirSync(out, { recursive: true })

const fontDir = process.env.OG_FONT_DIR
const face = (family, file, style = 'normal', weight = '400') =>
  `@font-face{font-family:'${family}';font-style:${style};font-weight:${weight};src:url(data:font/woff2;base64,${readFileSync(join(fontDir, file)).toString('base64')}) format('woff2');}`
const fonts =
  fontDir && existsSync(fontDir)
    ? `<style>${face('Geist', 'geist.woff2', 'normal', '300 700')}${face('Instrument Serif', 'instrument-serif-italic.woff2', 'italic')}</style>`
    : `<link href="https://fonts.googleapis.com/css2?family=Geist:wght@300..700&family=Instrument+Serif:ital@0;1&display=swap" rel="stylesheet">`

const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;')
/** Last word(s) of the title in the site's serif italic accent. */
function titleHtml(title) {
  const words = title.split(' ')
  const tail = words.length > 2 ? words.splice(-1).join(' ') : ''
  return `${esc(words.join(' '))}${tail ? ` <em>${esc(tail)}</em>` : ''}`
}

function page(t) {
  const icon = renderToStaticMarkup(createElement(icons[t.icon] || icons.Sparkles, { size: 150, strokeWidth: 1.25 }))
  const size = t.title.length > 26 ? 76 : t.title.length > 18 ? 88 : 104
  return `<!doctype html><html><head><meta charset="utf-8">${fonts}<style>
*{box-sizing:border-box;margin:0}
body{width:1200px;height:630px;background:#000;color:#fff;font-family:'Geist',system-ui,sans-serif;position:relative;overflow:hidden}
.dots{position:absolute;inset:0;background-image:radial-gradient(rgba(255,255,255,.09) 1.2px,transparent 1.2px);background-size:28px 28px}
.glow{position:absolute;width:900px;height:900px;right:-260px;top:-380px;border-radius:50%;background:radial-gradient(closest-side,rgba(176,74,168,.55),rgba(80,33,80,.25) 55%,transparent)}
.glow.b{left:-420px;right:auto;top:auto;bottom:-560px;opacity:.6}
.wrap{position:absolute;inset:0;padding:64px 72px;display:flex;flex-direction:column;justify-content:space-between}
.top{display:flex;align-items:center;justify-content:space-between}
.brand{display:flex;align-items:center;gap:16px;font-size:30px;font-weight:500;letter-spacing:-.02em}
.badge{width:52px;height:52px;border-radius:50%;background:#34102f;color:#e6b19d;display:grid;place-items:center;font-weight:700;font-size:28px}
.chip{font-size:20px;letter-spacing:.16em;text-transform:uppercase;color:#e793b4;border:1px solid rgba(231,147,180,.4);border-radius:999px;padding:10px 22px;background:rgba(176,74,168,.12)}
.mid{display:flex;align-items:center;justify-content:space-between;gap:48px}
h1{font-size:${size}px;line-height:1.02;font-weight:500;letter-spacing:-.045em;max-width:820px}
h1 em{font-family:'Instrument Serif',Georgia,serif;font-style:italic;font-weight:400;letter-spacing:-.02em;color:#e793b4}
p{margin-top:26px;font-size:30px;line-height:1.35;color:#a1a1aa;max-width:800px;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
.icon{flex-shrink:0;width:250px;height:250px;border-radius:56px;display:grid;place-items:center;color:#fff;border:1px solid rgba(255,255,255,.16);background:linear-gradient(rgba(255,255,255,.08),rgba(255,255,255,.02));box-shadow:0 0 120px rgba(176,74,168,.45)}
.foot{display:flex;align-items:center;justify-content:space-between;font-size:24px;color:#d4d4d8}
.foot b{font-weight:500;color:#fff}
.pill{background:#fff;color:#000;border-radius:999px;padding:12px 28px;font-weight:500}
</style></head><body><div class="dots"></div><div class="glow"></div><div class="glow b"></div>
<div class="wrap">
  <div class="top"><div class="brand"><span class="badge">Y</span>YOLO Tools</div><span class="chip">${esc(t.category)}</span></div>
  <div class="mid"><div><h1>${titleHtml(t.title)}</h1><p>${esc(t.ogText || t.description)}</p></div><div class="icon">${icon}</div></div>
  <div class="foot"><span>by <b>The YOLO Studio</b> · tools.theyolostudio.com</span><span class="pill">${t.team ? 'Team tool' : 'Free tool'}</span></div>
</div></body></html>`
}

const browser = await chromium.launch()
const tab = await browser.newPage({ viewport: { width: 1200, height: 630 } })
for (const t of [HOME, ...readTools()]) {
  await tab.setContent(page(t), { waitUntil: 'networkidle' })
  await tab.evaluate(() => document.fonts.ready)
  await tab.screenshot({ path: join(out, `${t.slug}.jpg`), type: 'jpeg', quality: 90 })
  console.log('og', t.slug)
}
await browser.close()

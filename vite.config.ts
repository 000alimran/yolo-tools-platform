import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { defineConfig, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'
// @ts-ignore — plain .mjs helper shared with scripts/make-og.mjs
import { SITE, readTools } from './scripts/tools-meta.mjs'

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;')

/**
 * Link previews (WhatsApp, Facebook, LinkedIn, X…) never run JavaScript, so they only see index.html.
 * After the build, write dist/<slug>/index.html for every tool: the same app, with that tool's
 * title, description and share image in the <head>.
 */
function toolSharePages(): Plugin {
  let outDir = 'dist'
  return {
    name: 'yolo-tool-share-pages',
    apply: 'build',
    configResolved(c) {
      outDir = c.build.outDir
    },
    closeBundle() {
      const html = readFileSync(join(outDir, 'index.html'), 'utf8')
      const block = /<!-- share:start[\s\S]*?<!-- share:end -->/
      if (!block.test(html)) throw new Error('share pages: the share:start … share:end block is missing from index.html')
      for (const t of readTools() as { slug: string; seoTitle: string; description: string; team: boolean }[]) {
        const url = `${SITE}/${t.slug}`
        const title = esc(`${t.seoTitle} · YOLO Tools`)
        const text = esc(t.description)
        const image = `${SITE}/og/${existsSync(join('public', 'og', `${t.slug}.jpg`)) ? t.slug : 'home'}.jpg`
        const head = [
          `<title>${title}</title>`,
          `<meta name="description" content="${text}" />`,
          `<link rel="canonical" href="${url}" />`,
          t.team ? `<meta name="robots" content="noindex" />` : '',
          `<meta property="og:type" content="website" />`,
          `<meta property="og:site_name" content="YOLO Tools" />`,
          `<meta property="og:url" content="${url}" />`,
          `<meta property="og:title" content="${title}" />`,
          `<meta property="og:description" content="${text}" />`,
          `<meta property="og:image" content="${image}" />`,
          `<meta property="og:image:width" content="1200" />`,
          `<meta property="og:image:height" content="630" />`,
          `<meta name="twitter:card" content="summary_large_image" />`,
          `<meta name="twitter:image" content="${image}" />`,
        ]
        mkdirSync(join(outDir, t.slug), { recursive: true })
        writeFileSync(join(outDir, t.slug, 'index.html'), html.replace(block, () => head.filter(Boolean).join('\n    ')))
      }
    },
  }
}

export default defineConfig({
  plugins: [react(), toolSharePages()],
  worker: { format: 'es' },
})

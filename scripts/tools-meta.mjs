/**
 * Reads the tool list out of src/tools/registry.ts without running it (the registry pulls in React).
 * Used by the build (per-tool share pages) and by scripts/make-og.mjs (share images).
 */
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

export const SITE = 'https://tools.theyolostudio.com'
export const HOME = {
  slug: 'home',
  title: 'YOLO Tools',
  seoTitle: 'YOLO Tools — Free tools by The YOLO Studio',
  description: 'Free business, e-commerce and media tools by The YOLO Studio — calculators, downloaders, graders and more.',
  ogText: 'Free business, e-commerce and media tools — calculators, downloaders, graders and more.',
  category: 'Free tools',
  icon: 'Sparkles',
}

const str = (block, key) => {
  const m = block.match(new RegExp(`\\b${key}: '((?:[^'\\\\]|\\\\.)*)'`))
  return m ? m[1].replace(/\\(.)/g, '$1') : ''
}

/** Every tool that has its own page (a component), in registry order. */
export function readTools() {
  const src = readFileSync(fileURLToPath(new URL('../src/tools/registry.ts', import.meta.url)), 'utf8')
  const list = src.slice(src.indexOf('export const TOOLS'))
  const blocks = list.split(/\n  \{\n/).slice(1)
  const tools = blocks
    .filter((b) => /\bcomponent:/.test(b))
    .map((b) => ({
      slug: str(b, 'slug'),
      title: str(b, 'title'),
      seoTitle: str(b, 'seoTitle'),
      description: str(b, 'description'),
      category: str(b, 'category'),
      icon: (b.match(/\bicon: (\w+)/) || [])[1] || 'Sparkles',
      team: str(b, 'status') === 'team',
    }))
  const bad = tools.find((t) => !t.slug || !t.title || !t.seoTitle || !t.description)
  if (!tools.length || bad) throw new Error(`tools-meta: could not read ${bad ? `"${bad.slug || bad.title}"` : 'any tool'} from src/tools/registry.ts`)
  return tools
}

import { useEffect, useMemo, useState } from 'react'
import { ExternalLink } from 'lucide-react'
import { CopyButton, Dialog, useCopy } from '../ui'

/**
 * Bangla Font Previewer — every Bengali family on Google Fonts, rendered with your own text.
 * Fonts load straight from Google Fonts on demand; copy the <link> tag or CSS for the one you pick.
 */

type Font = { family: string; cat: 'Sans' | 'Serif' | 'Display'; weights: number[]; note: string }

const FONTS: Font[] = [
  { family: 'Hind Siliguri', cat: 'Sans', weights: [300, 400, 500, 600, 700], note: 'Clean everyday UI and body text' },
  { family: 'Noto Sans Bengali', cat: 'Sans', weights: [100, 200, 300, 400, 500, 600, 700, 800, 900], note: 'Widest weight range, very readable' },
  { family: 'Anek Bangla', cat: 'Sans', weights: [100, 200, 300, 400, 500, 600, 700, 800], note: 'Modern, compact headlines' },
  { family: 'Mina', cat: 'Sans', weights: [400, 700], note: 'Friendly rounded sans' },
  { family: 'Noto Serif Bengali', cat: 'Serif', weights: [100, 200, 300, 400, 500, 600, 700, 800, 900], note: 'Editorial and long reading' },
  { family: 'Tiro Bangla', cat: 'Serif', weights: [400], note: 'Classic, bookish serif' },
  { family: 'Baloo Da 2', cat: 'Display', weights: [400, 500, 600, 700, 800], note: 'Playful, bold social posts' },
  { family: 'Alkatra', cat: 'Display', weights: [400, 500, 600, 700], note: 'Warm hand-drawn headlines' },
  { family: 'Atma', cat: 'Display', weights: [300, 400, 500, 600, 700], note: 'Brush-like, festive' },
  { family: 'Galada', cat: 'Display', weights: [400], note: 'Calligraphic, poster titles' },
]

const SAMPLES = [
  'আমাদের ব্র্যান্ডের গল্প শুরু হয় এখান থেকে',
  'ঈদ অফার! সব পণ্যে ২০% ছাড় — আজই অর্ডার করুন',
  'ডাক্তারের সাথে অ্যাপয়েন্টমেন্ট বুক করুন মাত্র এক ক্লিকে',
  'আমি বাংলায় গান গাই, আমি বাংলার গান গাই',
]

const cssUrl = (f: Font) => `https://fonts.googleapis.com/css2?family=${f.family.replace(/ /g, '+')}:wght@${f.weights.join(';')}&display=swap`
const fallback = (f: Font) => (f.cat === 'Serif' ? 'serif' : 'sans-serif')

export function FontPreviewer({ close }: { close: () => void }) {
  const [text, setText] = useState(SAMPLES[0])
  const [size, setSize] = useState(36)
  const [weight, setWeight] = useState(400)
  const [cat, setCat] = useState<'All' | Font['cat']>('All')
  const [picked, setPicked] = useState<Font>(FONTS[0])
  const [copied, copy] = useCopy()

  // Load every family once (one request per family, only while this tool is open).
  useEffect(() => {
    const links = FONTS.map((f) => {
      const l = document.createElement('link')
      l.rel = 'stylesheet'
      l.href = cssUrl(f)
      l.dataset.yoloFont = f.family
      document.head.appendChild(l)
      return l
    })
    return () => links.forEach((l) => l.remove())
  }, [])

  const shown = useMemo(() => FONTS.filter((f) => cat === 'All' || f.cat === cat), [cat])
  const nearest = (f: Font) => f.weights.reduce((a, w) => (Math.abs(w - weight) < Math.abs(a - weight) ? w : a), f.weights[0])

  const linkTag = `<link rel="preconnect" href="https://fonts.googleapis.com">\n<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>\n<link href="${cssUrl(picked)}" rel="stylesheet">`
  const cssRule = `font-family: '${picked.family}', ${fallback(picked)};\nfont-weight: ${nearest(picked)};`

  return (
    <Dialog overline="Free tool · Design · Bangla typography" title="Bangla Font Previewer" onClose={close} wide progress={1}>
      <div className="fontCtl">
        <textarea className="input" rows={2} value={text} onChange={(e) => setText(e.target.value)} lang="bn" aria-label="Preview text" placeholder="বাংলায় কিছু লিখুন…" />
        <div className="fontBar">
          <span className="chips">
            {SAMPLES.map((s, i) => (
              <button key={i} className="chipBtn" onClick={() => setText(s)}>নমুনা {i + 1}</button>
            ))}
          </span>
          <div className="seg">
            {(['All', 'Sans', 'Serif', 'Display'] as const).map((c) => (
              <button key={c} className={cat === c ? 'on' : ''} onClick={() => setCat(c)}>{c}</button>
            ))}
          </div>
        </div>
        <div className="ctl two">
          <label>
            <span className="overline">Size · {size}px</span>
            <input type="range" min={14} max={96} value={size} onChange={(e) => setSize(+e.target.value)} />
          </label>
          <label>
            <span className="overline">Weight · {weight}</span>
            <input type="range" min={100} max={900} step={100} value={weight} onChange={(e) => setWeight(+e.target.value)} />
          </label>
        </div>
      </div>

      <div className="fontGallery">
        {shown.map((f) => (
          <button key={f.family} className={`fontCard ${picked.family === f.family ? 'on' : ''}`} onClick={() => setPicked(f)}>
            <span className="fcHead">
              <b>{f.family}</b>
              <small>{f.cat} · {f.weights.length > 1 ? `${f.weights[0]}–${f.weights[f.weights.length - 1]}` : f.weights[0]}{nearest(f) !== weight ? ` · showing ${nearest(f)}` : ''}</small>
            </span>
            <span className="fcSample" lang="bn" style={{ fontFamily: `'${f.family}', ${fallback(f)}`, fontSize: size, fontWeight: nearest(f) }}>
              {text || ' '}
            </span>
            <small className="muted">{f.note}</small>
          </button>
        ))}
      </div>

      <div className="fontUse">
        <div>
          <p className="overline">Use {picked.family}</p>
          <pre>{linkTag}</pre>
          <pre>{cssRule}</pre>
        </div>
        <div className="tActions">
          <CopyButton text={linkTag} label="Copy <link>" id="link" copied={copied} copy={copy} />
          <CopyButton text={cssRule} label="Copy CSS" id="css" copied={copied} copy={copy} />
          <a className="yolo-btn yolo-btn--ghost" href={`https://fonts.google.com/specimen/${picked.family.replace(/ /g, '+')}`} target="_blank" rel="noreferrer">
            <ExternalLink size={16} /> Download (Google Fonts)
          </a>
        </div>
      </div>
      <p className="caption">All fonts are free under the SIL Open Font License — fine for client work, print and social posts. Need a custom Bangla logotype? That's what The YOLO Studio does.</p>
    </Dialog>
  )
}

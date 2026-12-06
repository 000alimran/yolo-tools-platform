import { useEffect, useRef, useState } from 'react'
import { Download, ImagePlus, Loader2, Trash2, Upload } from 'lucide-react'
import { zipSync } from 'fflate'
import { Dialog, downloadBlob, safeFileName } from '../ui'

/**
 * Client Preview Watermarker — stamp previews before the client pays.
 * Everything happens in the browser with <canvas>; images never leave the computer.
 */

type Layout = 'tile' | 'center' | 'corner'
type Settings = {
  mode: 'text' | 'logo'
  text: string
  layout: Layout
  opacity: number
  size: number
  color: 'white' | 'black'
  maxEdge: number
  format: 'jpeg' | 'png' | 'webp'
}
type Item = { id: string; file: File; url: string; img: HTMLImageElement }

const DEFAULT: Settings = { mode: 'text', text: 'PREVIEW · THE YOLO STUDIO', layout: 'tile', opacity: 28, size: 50, color: 'white', maxEdge: 1600, format: 'jpeg' }

const loadImage = (src: string) =>
  new Promise<HTMLImageElement>((resolve, reject) => {
    const img = new Image()
    img.onload = () => resolve(img)
    img.onerror = reject
    img.src = src
  })

function render(canvas: HTMLCanvasElement, img: HTMLImageElement, s: Settings, logo: HTMLImageElement | null) {
  const scale = s.maxEdge ? Math.min(1, s.maxEdge / Math.max(img.naturalWidth, img.naturalHeight)) : 1
  const w = Math.round(img.naturalWidth * scale), h = Math.round(img.naturalHeight * scale)
  canvas.width = w
  canvas.height = h
  const ctx = canvas.getContext('2d')!
  ctx.imageSmoothingQuality = 'high'
  if (s.format === 'jpeg') {
    ctx.fillStyle = '#fff'
    ctx.fillRect(0, 0, w, h)
  }
  ctx.drawImage(img, 0, 0, w, h)

  const base = Math.min(w, h)
  const fill = s.color === 'white' ? '#ffffff' : '#000000'
  const shadow = s.color === 'white' ? 'rgba(0,0,0,0.45)' : 'rgba(255,255,255,0.45)'
  ctx.save()
  ctx.globalAlpha = s.opacity / 100
  ctx.shadowColor = shadow
  ctx.shadowBlur = Math.max(2, base * 0.004)

  if (s.mode === 'text') {
    const text = s.text.trim() || 'PREVIEW'
    const font = (px: number) => `700 ${px}px Geist, 'Hind Siliguri', Inter, system-ui, sans-serif`
    ctx.fillStyle = fill
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    if (s.layout === 'tile') {
      const px = Math.max(12, base * 0.045 * (s.size / 50))
      ctx.font = font(px)
      const tw = ctx.measureText(text).width
      const gapX = tw + px * 2.5, gapY = px * 4
      ctx.translate(w / 2, h / 2)
      ctx.rotate(-Math.PI / 7)
      const span = Math.hypot(w, h)
      for (let y = -span / 2, row = 0; y < span / 2; y += gapY, row++)
        for (let x = -span / 2 + (row % 2) * (gapX / 2); x < span / 2; x += gapX) ctx.fillText(text, x, y)
    } else if (s.layout === 'center') {
      let px = base * 0.1 * (s.size / 50)
      ctx.font = font(px)
      const maxW = w * 0.86
      const tw = ctx.measureText(text).width
      if (tw > maxW) {
        px *= maxW / tw
        ctx.font = font(px)
      }
      ctx.fillText(text, w / 2, h / 2)
    } else {
      const px = Math.max(11, base * 0.035 * (s.size / 50))
      ctx.font = font(px)
      ctx.textAlign = 'right'
      ctx.textBaseline = 'bottom'
      ctx.fillText(text, w - px, h - px * 0.8)
    }
  } else if (logo) {
    const ratio = logo.naturalWidth / logo.naturalHeight || 1
    if (s.layout === 'tile') {
      const lw = base * 0.16 * (s.size / 50), lh = lw / ratio
      ctx.translate(w / 2, h / 2)
      ctx.rotate(-Math.PI / 7)
      const span = Math.hypot(w, h)
      for (let y = -span / 2, row = 0; y < span / 2; y += lh * 2.6, row++)
        for (let x = -span / 2 + (row % 2) * lw; x < span / 2; x += lw * 2.2) ctx.drawImage(logo, x - lw / 2, y - lh / 2, lw, lh)
    } else if (s.layout === 'center') {
      const lw = Math.min(w * 0.7, base * 0.45 * (s.size / 50)), lh = lw / ratio
      ctx.drawImage(logo, (w - lw) / 2, (h - lh) / 2, lw, lh)
    } else {
      const lw = base * 0.14 * (s.size / 50), lh = lw / ratio, m = base * 0.035
      ctx.drawImage(logo, w - lw - m, h - lh - m, lw, lh)
    }
  }
  ctx.restore()
}

const toBlob = (canvas: HTMLCanvasElement, format: Settings['format']) =>
  new Promise<Blob>((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('Export failed'))), `image/${format}`, format === 'png' ? undefined : 0.86))

export function Watermarker({ close }: { close: () => void }) {
  const [items, setItems] = useState<Item[]>([])
  const [active, setActive] = useState<string | null>(null)
  const [s, setS] = useState<Settings>(DEFAULT)
  const [logo, setLogo] = useState<HTMLImageElement | null>(null)
  const [busy, setBusy] = useState(false)
  const [drag, setDrag] = useState(false)
  const preview = useRef<HTMLCanvasElement>(null)
  const fileInput = useRef<HTMLInputElement>(null)
  const logoInput = useRef<HTMLInputElement>(null)
  const current = items.find((i) => i.id === active) ?? items[0]
  const set = <K extends keyof Settings>(k: K, v: Settings[K]) => setS((x) => ({ ...x, [k]: v }))

  useEffect(() => {
    if (current && preview.current) render(preview.current, current.img, { ...s, maxEdge: Math.min(s.maxEdge || 1400, 1400) }, logo)
  }, [current, s, logo])

  useEffect(() => () => items.forEach((i) => URL.revokeObjectURL(i.url)), []) // eslint-disable-line react-hooks/exhaustive-deps

  async function add(files: FileList | File[] | null | undefined) {
    if (!files) return
    const list = [...files].filter((f) => f.type.startsWith('image/')).slice(0, 60)
    const loaded: Item[] = []
    for (const file of list) {
      const url = URL.createObjectURL(file)
      try {
        loaded.push({ id: `${file.name}-${file.size}-${Math.random().toString(36).slice(2, 7)}`, file, url, img: await loadImage(url) })
      } catch {
        URL.revokeObjectURL(url)
      }
    }
    setItems((x) => [...x, ...loaded])
    if (!active && loaded[0]) setActive(loaded[0].id)
  }

  async function exportOne(item: Item) {
    const c = document.createElement('canvas')
    render(c, item.img, s, logo)
    return toBlob(c, s.format)
  }
  const ext = s.format === 'jpeg' ? 'jpg' : s.format
  const outName = (item: Item) => `${safeFileName(item.file.name.replace(/\.[^.]+$/, ''), 'image')}-preview.${ext}`

  async function downloadAll() {
    if (!items.length) return
    setBusy(true)
    try {
      if (items.length === 1) {
        downloadBlob(await exportOne(items[0]), outName(items[0]))
      } else {
        const files: Record<string, Uint8Array> = {}
        for (const it of items) {
          let n = outName(it), k = 1
          while (files[n]) n = outName(it).replace(`.${ext}`, `-${++k}.${ext}`)
          files[n] = new Uint8Array(await (await exportOne(it)).arrayBuffer())
        }
        downloadBlob(new Blob([zipSync(files, { level: 0 }) as BlobPart], { type: 'application/zip' }), `yolo-previews-${items.length}.zip`)
      }
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog overline="Free tool · Designers · Freelancers · Agencies" title="Client Preview Watermarker" onClose={close} wide progress={items.length ? 1 : 0.3}>
      <p className="muted">Send previews the client can judge but can't use before paying. Add a watermark to a whole batch — images never leave your computer.</p>

      {!items.length ? (
        <div
          className={`drop tall${drag ? ' over' : ''}`}
          onDragOver={(e) => {
            e.preventDefault()
            setDrag(true)
          }}
          onDragLeave={() => setDrag(false)}
          onDrop={(e) => {
            e.preventDefault()
            setDrag(false)
            add(e.dataTransfer.files)
          }}
          onClick={() => fileInput.current?.click()}
          role="button"
          tabIndex={0}
        >
          <Upload size={26} />
          <b>Drop images here, or click to choose</b>
          <small>JPG, PNG, WebP — up to 60 at a time</small>
        </div>
      ) : (
        <div className="wmGrid">
          <div className="wmPreview">
            <canvas ref={preview} />
            <div className="thumbs">
              {items.map((it) => (
                <button key={it.id} className={it.id === current?.id ? 'on' : ''} onClick={() => setActive(it.id)} title={it.file.name}>
                  <img src={it.url} alt="" />
                </button>
              ))}
              <button className="addThumb" onClick={() => fileInput.current?.click()} aria-label="Add images">
                <ImagePlus size={18} />
              </button>
            </div>
          </div>

          <div className="wmControls">
            <div className="seg">
              {(['text', 'logo'] as const).map((m) => (
                <button key={m} className={s.mode === m ? 'on' : ''} onClick={() => set('mode', m)}>{m === 'text' ? 'Text' : 'Logo'}</button>
              ))}
            </div>
            {s.mode === 'text' ? (
              <label className="ctl">
                <span className="overline">Watermark text</span>
                <input className="input" value={s.text} onChange={(e) => set('text', e.target.value)} maxLength={60} />
              </label>
            ) : (
              <label className="ctl">
                <span className="overline">Logo (transparent PNG works best)</span>
                <button className="yolo-btn yolo-btn--ghost" onClick={() => logoInput.current?.click()}>
                  <ImagePlus size={16} /> {logo ? 'Change logo' : 'Upload logo'}
                </button>
              </label>
            )}
            <div className="ctl">
              <span className="overline">Layout</span>
              <div className="seg">
                {([['tile', 'Tiled'], ['center', 'Center'], ['corner', 'Corner']] as const).map(([v, l]) => (
                  <button key={v} className={s.layout === v ? 'on' : ''} onClick={() => set('layout', v)}>{l}</button>
                ))}
              </div>
            </div>
            <label className="ctl">
              <span className="overline">Opacity · {s.opacity}%</span>
              <input type="range" min={5} max={70} value={s.opacity} onChange={(e) => set('opacity', +e.target.value)} />
            </label>
            <label className="ctl">
              <span className="overline">Size · {s.size}%</span>
              <input type="range" min={15} max={100} value={s.size} onChange={(e) => set('size', +e.target.value)} />
            </label>
            <div className="ctl">
              <span className="overline">Colour</span>
              <div className="seg">
                {(['white', 'black'] as const).map((c) => (
                  <button key={c} className={s.color === c ? 'on' : ''} onClick={() => set('color', c)}>{c === 'white' ? 'White' : 'Black'}</button>
                ))}
              </div>
            </div>
            <div className="ctl two">
              <label>
                <span className="overline">Max size</span>
                <select className="select" value={s.maxEdge} onChange={(e) => set('maxEdge', +e.target.value)}>
                  <option value={1080}>1080 px (light preview)</option>
                  <option value={1600}>1600 px</option>
                  <option value={2400}>2400 px</option>
                  <option value={0}>Original</option>
                </select>
              </label>
              <label>
                <span className="overline">Format</span>
                <select className="select" value={s.format} onChange={(e) => set('format', e.target.value as Settings['format'])}>
                  <option value="jpeg">JPG</option>
                  <option value="webp">WebP</option>
                  <option value="png">PNG</option>
                </select>
              </label>
            </div>
            <button className="yolo-btn wide-btn" onClick={downloadAll} disabled={busy || (s.mode === 'logo' && !logo)}>
              {busy ? <Loader2 className="spin" size={16} /> : <Download size={16} />}
              {items.length > 1 ? `Download all ${items.length} (ZIP)` : 'Download preview'}
            </button>
            <button className="textBtn" onClick={() => { items.forEach((i) => URL.revokeObjectURL(i.url)); setItems([]); setActive(null) }}>
              <Trash2 size={13} /> Clear images
            </button>
          </div>
        </div>
      )}

      <input ref={fileInput} type="file" accept="image/*" multiple hidden onChange={(e) => { add(e.target.files); e.target.value = '' }} />
      <input
        ref={logoInput}
        type="file"
        accept="image/png,image/svg+xml,image/webp,image/jpeg"
        hidden
        onChange={async (e) => {
          const f = e.target.files?.[0]
          if (f) setLogo(await loadImage(URL.createObjectURL(f)))
          e.target.value = ''
        }}
      />
      <p className="caption">Tip: tiled + 1080 px makes previews safe to share on WhatsApp — readable for feedback, useless for printing or posting.</p>
    </Dialog>
  )
}

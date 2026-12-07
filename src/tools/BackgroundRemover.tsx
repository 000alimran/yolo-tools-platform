import { useEffect, useRef, useState } from 'react'
import { Download, Eraser, ImagePlus, Loader2, PackageOpen, Trash2 } from 'lucide-react'
import { zipSync } from 'fflate'
import { Dialog, downloadBlob, safeFileName } from '../ui'

/**
 * Background Remover — runs BiRefNet-lite (MIT) in the browser with transformers.js.
 * Images never leave the device. The model (~115 MB) downloads once and is cached by the browser.
 * transformers.js is imported from jsDelivr at runtime so it adds nothing to the site bundle.
 */

const LIB = 'https://cdn.jsdelivr.net/npm/@huggingface/transformers@4.3.2/dist/transformers.min.js'
const MODEL = 'onnx-community/BiRefNet_lite-ONNX'

type Item = { id: number; name: string; src: string; out?: string; blob?: Blob; state: 'wait' | 'busy' | 'done' | 'error'; error?: string }
type Segmenter = (img: string) => Promise<{ toCanvas: () => HTMLCanvasElement | OffscreenCanvas }>

let segmenterPromise: Promise<{ run: Segmenter; device: string }> | null = null

async function loadSegmenter(onProgress: (pct: number, label: string) => void) {
  if (!segmenterPromise) {
    segmenterPromise = (async () => {
      const tf = await import(/* @vite-ignore */ LIB)
      const totals: Record<string, { loaded: number; total: number }> = {}
      const progress_callback = (p: { status: string; file?: string; loaded?: number; total?: number }) => {
        if (p.status === 'progress' && p.file && p.total) {
          totals[p.file] = { loaded: p.loaded || 0, total: p.total }
          const all = Object.values(totals).reduce((a, f) => ({ l: a.l + f.loaded, t: a.t + f.total }), { l: 0, t: 0 })
          onProgress(all.t ? all.l / all.t : 0, `Downloading the AI model — ${Math.round(all.l / 1e6)} of ${Math.round(all.t / 1e6)} MB (one time only)`)
        }
      }
      const gpu = typeof navigator !== 'undefined' && 'gpu' in navigator && (await (navigator as unknown as { gpu: { requestAdapter: () => Promise<unknown> } }).gpu.requestAdapter().catch(() => null))
      const attempts = gpu ? [{ device: 'webgpu', dtype: 'fp16' }, { device: 'wasm', dtype: 'fp16' }, { device: 'wasm', dtype: 'fp32' }] : [{ device: 'wasm', dtype: 'fp16' }, { device: 'wasm', dtype: 'fp32' }]
      let lastErr: unknown
      for (const a of attempts) {
        try {
          const pipe = await tf.pipeline('background-removal', MODEL, { ...a, progress_callback })
          return { run: pipe as Segmenter, device: a.device }
        } catch (e) {
          lastErr = e
        }
      }
      throw lastErr
    })()
    segmenterPromise.catch(() => (segmenterPromise = null))
  }
  return segmenterPromise
}

const BGS = [
  { id: 'none', label: 'Transparent' },
  { id: '#ffffff', label: 'White' },
  { id: '#f3f0ea', label: 'Cream' },
  { id: '#111111', label: 'Black' },
  { id: 'custom', label: 'Custom' },
]

function toBlob(c: HTMLCanvasElement | OffscreenCanvas, type: string): Promise<Blob> {
  if ('convertToBlob' in c) return c.convertToBlob({ type, quality: 0.92 })
  return new Promise((res, rej) => c.toBlob((b) => (b ? res(b) : rej(new Error('Could not export image'))), type, 0.92))
}

export function BackgroundRemover({ close }: { close: () => void }) {
  const [items, setItems] = useState<Item[]>([])
  const [bg, setBg] = useState('none')
  const [custom, setCustom] = useState('#d9f99d')
  const [over, setOver] = useState(false)
  const [busy, setBusy] = useState(false)
  const [model, setModel] = useState<{ pct: number; label: string } | null>(null)
  const [device, setDevice] = useState('')
  const [error, setError] = useState('')
  const input = useRef<HTMLInputElement>(null)
  const cutouts = useRef<Map<number, HTMLCanvasElement | OffscreenCanvas>>(new Map())

  const color = bg === 'custom' ? custom : bg
  const update = (id: number, patch: Partial<Item>) => setItems((xs) => xs.map((x) => (x.id === id ? { ...x, ...patch } : x)))

  function add(files: FileList | File[]) {
    const imgs = Array.from(files).filter((f) => f.type.startsWith('image/')).slice(0, 30)
    setItems((xs) => [...xs, ...imgs.map((f, i) => ({ id: Date.now() + i, name: f.name, src: URL.createObjectURL(f), state: 'wait' as const }))])
  }

  async function compose(id: number, name: string) {
    const cut = cutouts.current.get(id)
    if (!cut) return
    const c = document.createElement('canvas')
    c.width = cut.width
    c.height = cut.height
    const g = c.getContext('2d')!
    if (color !== 'none') {
      g.fillStyle = color
      g.fillRect(0, 0, c.width, c.height)
    }
    g.drawImage(cut as CanvasImageSource, 0, 0)
    const type = color === 'none' ? 'image/png' : 'image/jpeg'
    const blob = await toBlob(c, type)
    update(id, { out: URL.createObjectURL(blob), blob, name })
  }

  // Re-colour finished cut-outs when the background changes (no AI re-run needed).
  useEffect(() => {
    items.filter((i) => i.state === 'done').forEach((i) => compose(i.id, i.name))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [color])

  async function run() {
    setBusy(true)
    setError('')
    try {
      setModel({ pct: 0, label: 'Loading the AI model…' })
      const seg = await loadSegmenter((pct, label) => setModel({ pct, label }))
      setDevice(seg.device)
      setModel(null)
      for (const it of items.filter((x) => x.state !== 'done')) {
        update(it.id, { state: 'busy', error: '' })
        try {
          const out = await seg.run(it.src)
          cutouts.current.set(it.id, out.toCanvas())
          await compose(it.id, it.name)
          update(it.id, { state: 'done' })
        } catch (e) {
          update(it.id, { state: 'error', error: e instanceof Error ? e.message : 'Failed' })
        }
      }
    } catch (e) {
      setError(`Couldn't load the AI model in this browser. Try the latest Chrome or Edge on a computer. (${e instanceof Error ? e.message : e})`)
      setModel(null)
    } finally {
      setBusy(false)
    }
  }

  const ext = color === 'none' ? 'png' : 'jpg'
  const fileName = (n: string) => `${safeFileName(n.replace(/\.[^.]+$/, ''))}-no-bg.${ext}`
  const done = items.filter((i) => i.blob)

  async function zipAll() {
    const files: Record<string, Uint8Array> = {}
    for (const i of done) files[fileName(i.name)] = new Uint8Array(await i.blob!.arrayBuffer())
    downloadBlob(new Blob([zipSync(files, { level: 0 })], { type: 'application/zip' }), 'no-background.zip')
  }

  const pending = items.some((i) => i.state !== 'done')

  return (
    <Dialog overline="Free tool · Design · Runs on your device" title="Background Remover" onClose={close} wide progress={done.length && !pending ? 1 : items.length ? 0.5 : 0} locked={busy}>
      <div
        className={`drop ${over ? 'over' : ''} ${items.length ? 'has' : 'tall'}`}
        onClick={() => input.current?.click()}
        onDragOver={(e) => (e.preventDefault(), setOver(true))}
        onDragLeave={() => setOver(false)}
        onDrop={(e) => (e.preventDefault(), setOver(false), add(e.dataTransfer.files))}
        role="button"
        tabIndex={0}
      >
        <ImagePlus size={26} />
        <b>{items.length ? 'Add more photos' : 'Drop product or portrait photos here'}</b>
        <small className="muted">JPG, PNG or WebP · up to 30 at once · photos never leave your device</small>
      </div>
      <input ref={input} type="file" accept="image/*" multiple hidden onChange={(e) => (e.target.files && add(e.target.files), (e.target.value = ''))} />

      {items.length > 0 && (
        <>
          <div className="bgBar">
            <div className="bgSwatches">
              {BGS.map((b) => (
                <button key={b.id} className={`bgSw ${bg === b.id ? 'on' : ''}`} onClick={() => setBg(b.id)} title={b.label}>
                  <i className={b.id === 'none' ? 'checker' : ''} style={b.id === 'none' ? undefined : { background: b.id === 'custom' ? custom : b.id }} />
                  {b.label}
                </button>
              ))}
              {bg === 'custom' && <input type="color" value={custom} onChange={(e) => setCustom(e.target.value)} aria-label="Custom background colour" />}
            </div>
            <div className="tActions">
              <button className="yolo-btn" onClick={run} disabled={busy || !pending}>
                {busy ? <Loader2 className="spin" size={16} /> : <Eraser size={16} />} {busy ? 'Working…' : pending ? `Remove background${items.length > 1 ? ` (${items.filter((i) => i.state !== 'done').length})` : ''}` : 'All done'}
              </button>
              {done.length > 1 && <button className="yolo-btn yolo-btn--ghost" onClick={zipAll}><PackageOpen size={16} /> Download all (ZIP)</button>}
            </div>
          </div>

          {model && (
            <div className="modelLoad">
              <small>{model.label}</small>
              <span className="bar"><i style={{ width: `${Math.round(model.pct * 100)}%` }} /></span>
            </div>
          )}
          {error && <div className="notice danger" role="alert">{error}</div>}

          <div className="bgGrid">
            {items.map((it) => (
              <figure key={it.id} className={`bgItem ${it.state}`}>
                <div className={`bgImg ${it.out && color === 'none' ? 'checker' : ''}`}>
                  <img src={it.out || it.src} alt={it.name} />
                  {it.state === 'busy' && <span className="bgBusy"><Loader2 className="spin" size={22} /></span>}
                </div>
                <figcaption>
                  <small title={it.name}>{it.state === 'error' ? it.error : it.name}</small>
                  <span>
                    {it.blob && (
                      <button className="iconBtn" onClick={() => downloadBlob(it.blob!, fileName(it.name))} aria-label="Download"><Download size={15} /></button>
                    )}
                    {!busy && (
                      <button className="iconBtn" onClick={() => (cutouts.current.delete(it.id), setItems((xs) => xs.filter((x) => x.id !== it.id)))} aria-label="Remove"><Trash2 size={15} /></button>
                    )}
                  </span>
                </figcaption>
              </figure>
            ))}
          </div>
        </>
      )}
      <p className="caption">
        Uses the open BiRefNet-lite model (MIT licence). First run downloads it once (~115 MB), then it works offline from cache.{device && ` Running on ${device === 'webgpu' ? 'your graphics card (fast)' : 'your processor — about 10–30 s a photo'}.`} Need studio-grade product photos? The YOLO Studio shoots and retouches them.
      </p>
    </Dialog>
  )
}

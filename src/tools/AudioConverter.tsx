import { useEffect, useRef, useState } from 'react'
import { Check, Download, FileAudio, Link2, Loader2, Plus, Trash2, Upload, X } from 'lucide-react'
import { zipSync } from 'fflate'
import { Dialog, downloadBlob, safeFileName } from '../ui'

/**
 * Audio Compressor & Converter — shrink audio or switch between MP3 and WAV.
 * Decoding (Web Audio) and encoding (lamejs in a worker / plain PCM) both run in the browser; files are never uploaded.
 */

type Format = 'mp3' | 'wav'
type Settings = { format: Format; kbps: number; wavRate: number; mono: boolean }
type Item = {
  id: string
  file: File
  state: 'ready' | 'working' | 'done' | 'error'
  progress: number
  out?: Blob
  seconds?: number
  error?: string
}

const DEFAULT: Settings = { format: 'mp3', kbps: 128, wavRate: 44100, mono: false }
const MAX_FILES = 30
const MAX_BYTES = 400 * 1024 * 1024

const QUALITIES: { kbps: number; label: string }[] = [
  { kbps: 320, label: '320 kbps — best quality' },
  { kbps: 192, label: '192 kbps — high quality' },
  { kbps: 128, label: '128 kbps — standard (music, reels)' },
  { kbps: 96, label: '96 kbps — small' },
  { kbps: 64, label: '64 kbps — podcast / voice-over' },
  { kbps: 32, label: '32 kbps — smallest (voice notes, calls)' },
]

/** MP3 sample rate that suits the bitrate — low bitrates sound better at a lower rate. */
const mp3Rate = (kbps: number) => (kbps >= 96 ? 44100 : kbps >= 64 ? 32000 : kbps >= 48 ? 24000 : 16000)

const size = (bytes: number) => (bytes >= 1048576 ? `${(bytes / 1048576).toFixed(bytes >= 10485760 ? 0 : 1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`)
const clock = (s: number) => `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, '0')}`

function encodeWav(channels: Float32Array[], sampleRate: number) {
  const n = channels[0].length, ch = channels.length
  const buffer = new ArrayBuffer(44 + n * ch * 2)
  const view = new DataView(buffer)
  const text = (at: number, s: string) => [...s].forEach((c, i) => view.setUint8(at + i, c.charCodeAt(0)))
  text(0, 'RIFF')
  view.setUint32(4, 36 + n * ch * 2, true)
  text(8, 'WAVE')
  text(12, 'fmt ')
  view.setUint32(16, 16, true)
  view.setUint16(20, 1, true)
  view.setUint16(22, ch, true)
  view.setUint32(24, sampleRate, true)
  view.setUint32(28, sampleRate * ch * 2, true)
  view.setUint16(32, ch * 2, true)
  view.setUint16(34, 16, true)
  text(36, 'data')
  view.setUint32(40, n * ch * 2, true)
  let at = 44
  for (let i = 0; i < n; i++)
    for (let c = 0; c < ch; c++) {
      const s = Math.max(-1, Math.min(1, channels[c][i]))
      view.setInt16(at, s < 0 ? s * 0x8000 : s * 0x7fff, true)
      at += 2
    }
  return new Blob([buffer], { type: 'audio/wav' })
}

function encodeMp3(channels: Float32Array[], sampleRate: number, kbps: number, onProgress: (p: number) => void) {
  const worker = new Worker(new URL('../mp3Worker.ts', import.meta.url), { type: 'module' })
  return new Promise<Blob>((resolve, reject) => {
    worker.onmessage = (ev) => {
      const m = ev.data
      if (m.type === 'progress') onProgress(m.value)
      else if (m.type === 'done') resolve(m.blob)
      else if (m.type === 'error') reject(new Error(m.message))
    }
    worker.onerror = () => reject(new Error('The MP3 encoder stopped unexpectedly.'))
    worker.postMessage({ channels, sampleRate, kbps }, channels.map((c) => c.buffer))
  }).finally(() => worker.terminate())
}

/** File id (and resource key, on older shared files) from any Google Drive file link. */
function driveId(raw: string) {
  let u: URL
  try {
    u = new URL(raw.trim())
  } catch {
    return null
  }
  if (!/(^|\.)google\.com$/i.test(u.hostname)) return null
  if (/\/folders\//.test(u.pathname)) return 'folder' as const
  const id = u.pathname.match(/\/d\/([A-Za-z0-9_-]{10,})/)?.[1] || u.searchParams.get('id')
  return id && /^[A-Za-z0-9_-]{10,}$/.test(id) ? { id, rk: u.searchParams.get('resourcekey') || '' } : null
}

async function fetchDrive(link: string, onProgress: (p: number | null) => void) {
  const ref = driveId(link)
  if (ref === 'folder') throw new Error('That is a folder link. Open the file in Drive and copy its own link.')
  if (!ref) throw new Error('Paste a Google Drive file link (drive.google.com/file/d/…).')
  const r = await fetch(`/api/drive?id=${ref.id}${ref.rk ? `&rk=${encodeURIComponent(ref.rk)}` : ''}`)
  if (!r.ok || !r.body) {
    const d = await r.json().catch(() => ({}))
    throw new Error(d.error || 'Could not get that file from Google Drive.')
  }
  const total = Number(r.headers.get('content-length') || 0)
  const reader = r.body.getReader()
  const parts: Uint8Array[] = []
  let got = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    parts.push(value)
    got += value.length
    onProgress(total ? got / total : null)
  }
  let name = 'drive-audio'
  try {
    name = decodeURIComponent(r.headers.get('x-file-name') || '') || name
  } catch {}
  return new File(parts as BlobPart[], name, { type: r.headers.get('content-type') || '' })
}

async function convert(file: File, s: Settings, onProgress: (p: number) => void) {
  const rate = s.format === 'mp3' ? mp3Rate(s.kbps) : s.wavRate
  let audio: AudioBuffer
  try {
    // Decoding in a context at the target rate makes the browser do the resampling for us.
    audio = await new OfflineAudioContext(1, 1, rate).decodeAudioData(await file.arrayBuffer())
  } catch {
    throw new Error("This browser couldn't read the file. Try Chrome on a computer.")
  }
  onProgress(0.15)

  let channels: Float32Array[]
  if (s.mono || audio.numberOfChannels === 1) {
    const mix = new Float32Array(audio.length)
    for (let c = 0; c < audio.numberOfChannels; c++) {
      const data = audio.getChannelData(c)
      for (let i = 0; i < data.length; i++) mix[i] += data[i] / audio.numberOfChannels
    }
    channels = [mix]
  } else {
    channels = [new Float32Array(audio.getChannelData(0)), new Float32Array(audio.getChannelData(1))]
  }

  const blob = s.format === 'wav' ? encodeWav(channels, rate) : await encodeMp3(channels, rate, s.kbps, (p) => onProgress(0.15 + p * 0.85))
  return { blob, seconds: audio.duration }
}

export function AudioConverter({ close }: { close: () => void }) {
  const [items, setItems] = useState<Item[]>([])
  const [s, setS] = useState<Settings>(DEFAULT)
  const [busy, setBusy] = useState(false)
  const [drag, setDrag] = useState(false)
  const [note, setNote] = useState('')
  const [link, setLink] = useState('')
  const [linkState, setLinkState] = useState<{ busy: boolean; progress: number | null; error: string }>({ busy: false, progress: null, error: '' })
  const fileInput = useRef<HTMLInputElement>(null)
  const set = <K extends keyof Settings>(k: K, v: Settings[K]) => setS((x) => ({ ...x, [k]: v }))
  const patch = (id: string, p: Partial<Item>) => setItems((list) => list.map((it) => (it.id === id ? { ...it, ...p } : it)))

  // New settings make earlier results stale.
  useEffect(() => {
    setItems((list) => list.map((it) => (it.state === 'working' ? it : { ...it, state: 'ready', progress: 0, out: undefined, error: undefined })))
  }, [s])

  function add(files: FileList | File[] | null | undefined, trusted = false) {
    if (!files) return
    const all = [...files]
    const ok = all.filter((f) => (trusted || /^(audio|video)\//.test(f.type) || /\.(mp3|wav|m4a|aac|ogg|oga|opus|flac|wma|aiff?|mp4|mov|webm|mkv|3gp|amr)$/i.test(f.name)) && f.size <= MAX_BYTES)
    setNote(ok.length < all.length ? `${all.length - ok.length} file(s) skipped — not audio/video, or larger than ${size(MAX_BYTES)}.` : '')
    setItems((list) =>
      [...list, ...ok.map((file) => ({ id: `${file.name}-${file.size}-${Math.random().toString(36).slice(2, 7)}`, file, state: 'ready' as const, progress: 0 }))].slice(0, MAX_FILES),
    )
  }

  async function addLink(e: React.FormEvent) {
    e.preventDefault()
    if (!link.trim() || linkState.busy) return
    setLinkState({ busy: true, progress: null, error: '' })
    try {
      // The file type is checked when it is decoded, so a Drive file with an odd name is still let in.
      add([await fetchDrive(link, (p) => setLinkState((x) => ({ ...x, progress: p })))], true)
      setLink('')
      setLinkState({ busy: false, progress: null, error: '' })
    } catch (err) {
      setLinkState({ busy: false, progress: null, error: err instanceof Error ? err.message : 'Could not get that file from Google Drive.' })
    }
  }

  const linkForm = (
    <>
      <form className="inline" onSubmit={addLink}>
        <label className="field">
          <Link2 size={17} />
          <input type="url" inputMode="url" placeholder="…or paste a Google Drive file link" value={link} disabled={linkState.busy || busy} onChange={(e) => setLink(e.target.value)} aria-label="Google Drive file link" />
        </label>
        <button className="yolo-btn yolo-btn--ghost" type="submit" disabled={linkState.busy || busy || !link.trim()}>
          {linkState.busy ? <Loader2 className="spin" size={16} /> : null}
          {linkState.busy ? (linkState.progress === null ? 'Getting file…' : `Getting ${Math.round(linkState.progress * 100)}%`) : 'Add from Drive'}
        </button>
      </form>
      {linkState.error ? (
        <div className="notice danger" role="alert">{linkState.error}</div>
      ) : (
        <p className="caption">The Drive file must be shared as "Anyone with the link". It passes through our server to reach your browser and is not stored.</p>
      )}
    </>
  )

  const outName = (it: Item) => `${safeFileName(it.file.name.replace(/\.[^.]+$/, ''), 'audio')}${s.format === 'mp3' ? `-${s.kbps}kbps` : ''}.${s.format}`

  async function run() {
    setBusy(true)
    const settings = s
    for (const it of items.filter((x) => x.state !== 'done')) {
      patch(it.id, { state: 'working', progress: 0.03, error: undefined })
      try {
        const { blob, seconds } = await convert(it.file, settings, (p) => patch(it.id, { progress: p }))
        patch(it.id, { state: 'done', progress: 1, out: blob, seconds })
      } catch (err) {
        patch(it.id, { state: 'error', error: err instanceof Error ? err.message : 'Could not convert this file.' })
      }
    }
    setBusy(false)
  }

  const done = items.filter((x) => x.state === 'done' && x.out)
  const pending = items.some((x) => x.state !== 'done')
  const before = done.reduce((n, x) => n + x.file.size, 0), after = done.reduce((n, x) => n + x.out!.size, 0)

  async function downloadAll() {
    if (done.length === 1) return downloadBlob(done[0].out!, outName(done[0]))
    const files: Record<string, Uint8Array> = {}
    for (const it of done) {
      let n = outName(it), k = 1
      while (files[n]) n = outName(it).replace(/(\.[^.]+)$/, `-${++k}$1`)
      files[n] = new Uint8Array(await it.out!.arrayBuffer())
    }
    downloadBlob(new Blob([zipSync(files, { level: 0 }) as BlobPart], { type: 'application/zip' }), `yolo-audio-${done.length}.zip`)
  }

  const change = (it: Item) => {
    const pct = Math.round((1 - it.out!.size / it.file.size) * 100)
    return pct > 0 ? `${pct}% smaller` : pct < 0 ? `${-pct}% larger` : 'same size'
  }

  return (
    <Dialog overline="Free tool · Editors · Podcasters · Content teams" title="Audio Compressor & Converter" onClose={close} wide locked={busy} progress={!items.length ? 0.3 : done.length === items.length ? 1 : 0.6}>
      <p className="muted">Shrink audio for WhatsApp, email or upload — or convert between MP3 and WAV. Works with MP3, WAV, M4A, OGG, FLAC and video files, from your device or a Google Drive link. Files from your device are never uploaded; converting runs in your browser.</p>

      {!items.length ? (
        <>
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
          onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && fileInput.current?.click()}
          role="button"
          tabIndex={0}
        >
          <Upload size={26} />
          <b>Drop audio files here, or click to choose</b>
          <small>MP3, WAV, M4A, OGG, FLAC, or a video to pull the sound from — up to {MAX_FILES} at a time</small>
        </div>
        {linkForm}
        </>
      ) : (
        <div className="wmGrid">
          <div>
            <div className="rows">
              {items.map((it) => (
                <div className="row" key={it.id}>
                  <div className="rowLabel">
                    <FileAudio size={18} />
                    <b title={it.file.name}>{it.file.name}</b>
                    <small>
                      {size(it.file.size)}
                      {it.state === 'done' && it.out ? ` → ${size(it.out.size)} · ${change(it)}${it.seconds ? ` · ${clock(it.seconds)}` : ''}` : ''}
                      {it.state === 'working' ? ` · converting ${Math.round(it.progress * 100)}%` : ''}
                      {it.state === 'error' ? <span className="warnText"> · {it.error}</span> : null}
                    </small>
                  </div>
                  <div className="rowActions">
                    {it.state === 'working' && <Loader2 className="spin" size={16} />}
                    {it.state === 'done' && it.out && (
                      <button className="yolo-btn yolo-btn--ghost" onClick={() => downloadBlob(it.out!, outName(it))}>
                        <Download size={15} /> {s.format.toUpperCase()}
                      </button>
                    )}
                    {!busy && (
                      <button className="iconBtn" aria-label={`Remove ${it.file.name}`} onClick={() => setItems((list) => list.filter((x) => x.id !== it.id))}>
                        <X size={15} />
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
            {note && <p className="caption">{note}</p>}
            {!busy && items.length < MAX_FILES && (
              <button className="textBtn" onClick={() => fileInput.current?.click()}>
                <Plus size={13} /> Add more files
              </button>
            )}
            {!busy && items.length < MAX_FILES && linkForm}
          </div>

          <div className="wmControls">
            <div className="ctl">
              <span className="overline">Convert to</span>
              <div className="seg">
                {(['mp3', 'wav'] as const).map((f) => (
                  <button key={f} disabled={busy} className={s.format === f ? 'on' : ''} onClick={() => set('format', f)}>{f.toUpperCase()}</button>
                ))}
              </div>
            </div>
            {s.format === 'mp3' ? (
              <label className="ctl">
                <span className="overline">Quality · lower = smaller file</span>
                <select className="select" disabled={busy} value={s.kbps} onChange={(e) => set('kbps', +e.target.value)}>
                  {QUALITIES.map((q) => <option key={q.kbps} value={q.kbps}>{q.label}</option>)}
                </select>
              </label>
            ) : (
              <label className="ctl">
                <span className="overline">Sample rate</span>
                <select className="select" disabled={busy} value={s.wavRate} onChange={(e) => set('wavRate', +e.target.value)}>
                  <option value={48000}>48 kHz — video editing</option>
                  <option value={44100}>44.1 kHz — CD quality</option>
                  <option value={22050}>22.05 kHz — half size</option>
                  <option value={16000}>16 kHz — voice, smallest</option>
                </select>
              </label>
            )}
            <div className="ctl">
              <span className="overline">Channels</span>
              <div className="seg">
                <button disabled={busy} className={!s.mono ? 'on' : ''} onClick={() => set('mono', false)}>Stereo</button>
                <button disabled={busy} className={s.mono ? 'on' : ''} onClick={() => set('mono', true)}>Mono</button>
              </div>
            </div>
            <p className="caption">
              {s.format === 'mp3'
                ? `About ${size(s.kbps * 7500)} per minute.${s.kbps <= 64 && !s.mono ? ' For speech, Mono sounds cleaner at this size.' : ''}`
                : `About ${size(s.wavRate * (s.mono ? 1 : 2) * 2 * 60)} per minute — WAV is uncompressed, so it is usually bigger than the MP3 it came from.`}
            </p>

            {pending ? (
              <button className="yolo-btn wide-btn" onClick={run} disabled={busy}>
                {busy ? <Loader2 className="spin" size={16} /> : <FileAudio size={16} />}
                {busy ? 'Converting…' : `Convert ${items.length > 1 ? `${items.length} files` : 'file'} to ${s.format.toUpperCase()}`}
              </button>
            ) : (
              <button className="yolo-btn wide-btn" onClick={downloadAll}>
                <Download size={16} /> {done.length > 1 ? `Download all ${done.length} (ZIP)` : `Download ${s.format.toUpperCase()}`}
              </button>
            )}
            {done.length > 0 && !busy && (
              <div className="notice success">
                <Check size={18} />
                <span>
                  <b>{size(before)} → {size(after)}</b>
                  {after < before ? ` — saved ${Math.round((1 - after / before) * 100)}%.` : ' — the result is not smaller; pick a lower quality to shrink it.'}
                </span>
              </div>
            )}
            {!busy && (
              <button className="textBtn" onClick={() => { setItems([]); setNote('') }}>
                <Trash2 size={13} /> Clear files
              </button>
            )}
          </div>
        </div>
      )}

      <input ref={fileInput} type="file" accept="audio/*,video/*,.mp3,.wav,.m4a,.aac,.ogg,.opus,.flac,.amr" multiple hidden onChange={(e) => { add(e.target.files); e.target.value = '' }} />
      <p className="caption">Tip: 64 kbps Mono keeps a voice-over or call recording clear at about a twentieth of the WAV size.</p>
    </Dialog>
  )
}

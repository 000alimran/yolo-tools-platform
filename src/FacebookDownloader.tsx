import { useEffect, useRef, useState } from 'react'
import { ArrowRight, Check, ClipboardPaste, Download, ExternalLink, Film, Loader2, Music2, RotateCcw, X } from 'lucide-react'

type VideoOption = { label: string; quality: 'hd' | 'sd'; height?: number | null; ext: string; size?: number | null; url: string }
type AudioOption = { ext: string; abr?: number | null; size?: number | null; url: string }
type VideoInfo = {
  id?: string
  title: string
  uploader?: string | null
  duration?: number | null
  thumbnail?: string | null
  webpage_url: string
  videos: VideoOption[]
  audio: AudioOption | null
}
type Mp3State =
  | { stage: 'idle' }
  | { stage: 'fetching' | 'decoding' | 'encoding'; progress: number }
  | { stage: 'done' }
  | { stage: 'error'; message: string }

const BITRATES = [128, 192, 320]

const fmtDuration = (s?: number | null) => {
  if (!s) return null
  const t = Math.round(s), h = Math.floor(t / 3600), m = Math.floor((t % 3600) / 60), sec = t % 60
  return h ? `${h}:${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}` : `${m}:${String(sec).padStart(2, '0')}`
}
const fmtSize = (b?: number | null) => (b ? (b > 1e9 ? `${(b / 1e9).toFixed(2)} GB` : `${(b / 1e6).toFixed(1)} MB`) : null)
const cleanTitle = (t: string) =>
  (t.replace(/[\\/:*?"<>|\u0000-\u001f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80) || 'facebook-video')
const proxied = (src: string, name: string, inline = false) =>
  `/api/download?src=${encodeURIComponent(src)}&name=${encodeURIComponent(name)}${inline ? '&inline=1' : ''}`

async function readWithProgress(res: Response, onProgress: (p: number) => void) {
  const total = Number(res.headers.get('content-length')) || 0
  if (!res.body || !total) return res.arrayBuffer()
  const reader = res.body.getReader()
  const out = new Uint8Array(total)
  let received = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    if (received + value.length > out.length) return new Blob([out.subarray(0, received), value]).arrayBuffer() // size header was wrong
    out.set(value, received)
    received += value.length
    onProgress(received / total)
  }
  return out.buffer.slice(0, received)
}

function saveBlob(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = name
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 60_000)
}

export function FacebookDownloader({ close, initialLink = '' }: { close: () => void; initialLink?: string }) {
  const [link, setLink] = useState(initialLink)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [info, setInfo] = useState<VideoInfo | null>(null)
  const [kbps, setKbps] = useState(128)
  const [mp3, setMp3] = useState<Mp3State>({ stage: 'idle' })
  const workerRef = useRef<Worker | null>(null)
  const inputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (initialLink) void fetchInfo()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => {
    if (!initialLink) inputRef.current?.focus()
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && close()
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('keydown', onKey)
      workerRef.current?.terminate()
    }
  }, [close])

  async function fetchInfo(e?: React.FormEvent) {
    e?.preventDefault()
    if (!link.trim() || loading) return
    setLoading(true)
    setError('')
    setInfo(null)
    setMp3({ stage: 'idle' })
    try {
      const res = await fetch(`/api/facebook?url=${encodeURIComponent(link.trim())}`)
      const data = await res.json().catch(() => ({ error: 'Unexpected server response. Please try again.' }))
      if (!res.ok) throw new Error(data.error || 'Something went wrong.')
      setInfo(data)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Something went wrong.')
    } finally {
      setLoading(false)
    }
  }

  async function paste() {
    try {
      const text = await navigator.clipboard.readText()
      if (text) setLink(text.trim())
    } catch {
      inputRef.current?.focus()
    }
  }

  async function makeMp3() {
    if (!info) return
    const source = info.audio?.url ?? [...info.videos].sort((a, b) => (a.size ?? 9e12) - (b.size ?? 9e12))[0]?.url
    if (!source) return
    const name = cleanTitle(info.title)
    try {
      setMp3({ stage: 'fetching', progress: 0 })
      const res = await fetch(proxied(source, name, true))
      if (!res.ok) {
        const data = await res.json().catch(() => ({}))
        throw new Error(data.error || 'Could not download the audio.')
      }
      const bytes = await readWithProgress(res, (p) => setMp3({ stage: 'fetching', progress: p }))

      setMp3({ stage: 'decoding', progress: 0 })
      const ctx = new OfflineAudioContext(2, 1, 44100)
      const audio = await ctx.decodeAudioData(bytes)
      const channels = Array.from({ length: Math.min(2, audio.numberOfChannels) }, (_, i) => new Float32Array(audio.getChannelData(i)))

      setMp3({ stage: 'encoding', progress: 0 })
      workerRef.current?.terminate()
      const worker = new Worker(new URL('./mp3Worker.ts', import.meta.url), { type: 'module' })
      workerRef.current = worker
      const blob = await new Promise<Blob>((resolve, reject) => {
        worker.onmessage = (ev) => {
          const msg = ev.data
          if (msg.type === 'progress') setMp3({ stage: 'encoding', progress: msg.value })
          else if (msg.type === 'done') resolve(msg.blob)
          else if (msg.type === 'error') reject(new Error(msg.message))
        }
        worker.onerror = () => reject(new Error('The MP3 encoder stopped unexpectedly.'))
        worker.postMessage({ channels, sampleRate: audio.sampleRate, kbps }, channels.map((c) => c.buffer))
      })
      worker.terminate()
      workerRef.current = null
      saveBlob(blob, `${name}.mp3`)
      setMp3({ stage: 'done' })
    } catch (err) {
      const message =
        err instanceof DOMException && err.name === 'EncodingError'
          ? "This browser couldn't read the video's audio. Try the M4A download or another browser."
          : err instanceof Error
            ? err.message
            : 'MP3 conversion failed.'
      setMp3({ stage: 'error', message })
    }
  }

  const reset = () => {
    setInfo(null)
    setError('')
    setLink('')
    setMp3({ stage: 'idle' })
    setTimeout(() => inputRef.current?.focus(), 0)
  }

  const busy = mp3.stage === 'fetching' || mp3.stage === 'decoding' || mp3.stage === 'encoding'
  const stageLabel =
    mp3.stage === 'fetching' ? 'Downloading audio' : mp3.stage === 'decoding' ? 'Reading audio' : mp3.stage === 'encoding' ? 'Encoding MP3' : ''
  const overall =
    mp3.stage === 'fetching' ? mp3.progress * 0.45 : mp3.stage === 'decoding' ? 0.5 : mp3.stage === 'encoding' ? 0.55 + mp3.progress * 0.45 : 0
  const name = info ? cleanTitle(info.title) : ''

  return (
    <div className="modal" onMouseDown={(e) => e.target === e.currentTarget && !busy && close()}>
      <div className="dialog fb" role="dialog" aria-label="Facebook Video Downloader">
        <div className="dialogHead">
          <div>
            <p className="overline">Yolo tools · Video · MP4 · MP3</p>
            <h2>Facebook Video Downloader</h2>
          </div>
          <button className="iconBtn" onClick={close} aria-label="Close">
            <X size={18} />
          </button>
        </div>
        <div className="meter">
          <i style={{ width: info ? '100%' : loading ? '60%' : '18%' }} />
        </div>

        <div className="dialogBody">
          <p className="muted">Works with public videos, reels and watch links. Get the MP4 in HD or SD, or just the sound as MP3.</p>

          <form className="inline" onSubmit={fetchInfo}>
            <label className="field">
              <Film size={17} />
              <input
                ref={inputRef}
                type="url"
                inputMode="url"
                placeholder="https://www.facebook.com/reel/…"
                value={link}
                onChange={(e) => setLink(e.target.value)}
                aria-label="Facebook video link"
                required
              />
              <button type="button" className="pasteBtn" onClick={paste} title="Paste from clipboard" aria-label="Paste from clipboard">
                <ClipboardPaste size={16} />
              </button>
            </label>
            <button className="yolo-btn" type="submit" disabled={loading}>
              {loading ? <Loader2 className="spin" size={17} /> : <ArrowRight size={17} />}
              {loading ? 'Fetching' : 'Get video'}
            </button>
          </form>

          {error && (
            <div className="notice danger" role="alert">
              {error}
            </div>
          )}

          {loading && (
            <div className="skeleton" aria-hidden="true">
              <i />
              <span>
                <b />
                <b />
              </span>
            </div>
          )}

          {info && (
            <div className="fbResult">
              <div className="fbMeta">
                {info.thumbnail ? (
                  <img src={info.thumbnail} alt="" referrerPolicy="no-referrer" />
                ) : (
                  <div className="thumbFallback">
                    <Film />
                  </div>
                )}
                <div>
                  <strong title={info.title}>{info.title}</strong>
                  <small>{[info.uploader, fmtDuration(info.duration)].filter(Boolean).join(' · ') || 'Facebook video'}</small>
                  <button className="textBtn" onClick={reset}>
                    <RotateCcw size={13} /> New link
                  </button>
                </div>
              </div>

              {info.videos.length > 0 && (
                <div className="group">
                  <p className="overline">Video · MP4 with sound</p>
                  <div className="rows">
                    {info.videos.map((v) => (
                      <div className="row" key={v.url}>
                        <span className="rowLabel">
                          <b>{v.label}</b>
                          {v.quality === 'hd' && <span className="yolo-chip">Best</span>}
                          <small>{['MP4', fmtSize(v.size)].filter(Boolean).join(' · ')}</small>
                        </span>
                        <span className="rowActions">
                          <a className="iconBtn" href={v.url} target="_blank" rel="noreferrer" title="Open the original file" aria-label="Open the original file">
                            <ExternalLink size={16} />
                          </a>
                          <a className="yolo-btn" href={proxied(v.url, `${name}${v.quality === 'hd' ? ' (HD)' : ''}.mp4`)} download>
                            <Download size={16} /> Download
                          </a>
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              <div className="group">
                <p className="overline">Audio only</p>
                <div className="rows">
                  <div className="row">
                    <span className="rowLabel">
                      <b>MP3</b>
                      <small>Converted in your browser</small>
                    </span>
                    <span className="rowActions">
                      <select className="select" value={kbps} onChange={(e) => setKbps(+e.target.value)} disabled={busy} aria-label="MP3 quality">
                        {BITRATES.map((b) => (
                          <option key={b} value={b}>
                            {b} kbps
                          </option>
                        ))}
                      </select>
                      <button className="yolo-btn" onClick={makeMp3} disabled={busy}>
                        {busy ? <Loader2 className="spin" size={16} /> : <Music2 size={16} />} {busy ? 'Working' : 'Get MP3'}
                      </button>
                    </span>
                  </div>
                  {info.audio && (
                    <div className="row">
                      <span className="rowLabel">
                        <b>M4A</b>
                        <small>{['Original audio, fastest', fmtSize(info.audio.size)].filter(Boolean).join(' · ')}</small>
                      </span>
                      <span className="rowActions">
                        <a className="yolo-btn yolo-btn--ghost" href={proxied(info.audio.url, `${name}.m4a`)} download>
                          <Download size={16} /> Download
                        </a>
                      </span>
                    </div>
                  )}
                </div>
                {busy && (
                  <div className="progress" aria-live="polite">
                    <span>
                      {stageLabel}… <b>{Math.round(overall * 100)}%</b>
                    </span>
                    <i>
                      <em style={{ width: `${Math.max(4, overall * 100)}%` }} />
                    </i>
                  </div>
                )}
                {mp3.stage === 'done' && (
                  <div className="notice success">
                    <Check size={18} />
                    <span>
                      <b>MP3 ready.</b> Check your downloads folder.
                    </span>
                  </div>
                )}
                {mp3.stage === 'error' && (
                  <div className="notice danger" role="alert">
                    {mp3.message}
                  </div>
                )}
              </div>
            </div>
          )}

          <p className="caption">
            Only download videos you own or have permission to use. Facebook's links expire after a few hours, so fetch again if a download fails.
          </p>
        </div>
      </div>
    </div>
  )
}

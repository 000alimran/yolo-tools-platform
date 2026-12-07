import { useEffect, useMemo, useRef, useState } from 'react'
import { Captions, Download, FileVideo, Loader2, Trash2, Wand2 } from 'lucide-react'
import { Dialog, TeamGate, downloadBlob, safeFileName, useTeamKey } from '../ui'
import { prepareChunks } from '../audioPrep'

/**
 * Reel Captioner (team) — burned-in Bangla/English captions for reels and shorts.
 * 1. The browser pulls the audio out and sends small MP3 parts to /api/transcribe-free (Groq Whisper, free) with word timings.
 * 2. Words are grouped into short captions you can edit.
 * 3. Captions are drawn on a canvas — the browser's text engine shapes Bangla conjuncts correctly (ffmpeg drawtext does not) —
 *    and recorded together with the original sound into MP4 (or WebM where the browser can't record MP4). Plus an SRT file.
 */

type W = { text: string; start: number; end: number }
type Cue = { id: number; start: number; end: number; text: string; words: W[] }
type Preset = 'pop' | 'box' | 'clean' | 'yolo'
type Style = { preset: Preset; font: string; size: number; pos: 'top' | 'middle' | 'bottom'; highlight: boolean }

const FONTS = [
  { family: 'Hind Siliguri', weight: 700 },
  { family: 'Noto Sans Bengali', weight: 800 },
  { family: 'Baloo Da 2', weight: 800 },
  { family: 'Anek Bangla', weight: 800 },
]
const FONT_CSS = 'https://fonts.googleapis.com/css2?family=Hind+Siliguri:wght@700&family=Noto+Sans+Bengali:wght@800&family=Baloo+Da+2:wght@800&family=Anek+Bangla:wght@800&display=swap'

const PRESETS: Record<Preset, { label: string; fill: string; active: string; stroke?: string; box?: string; shadow?: boolean }> = {
  pop: { label: 'Bold pop', fill: '#ffffff', active: '#facc15', stroke: '#000000' },
  box: { label: 'Boxed', fill: '#ffffff', active: '#facc15', box: 'rgba(0,0,0,0.72)' },
  clean: { label: 'Clean', fill: '#ffffff', active: '#a3e635', shadow: true },
  yolo: { label: 'YOLO', fill: '#ffffff', active: '#c4b5fd', stroke: '#2e1065' },
}

const srtTime = (s: number) => {
  const ms = Math.max(0, Math.round(s * 1000))
  const h = Math.floor(ms / 3600000), m = Math.floor((ms % 3600000) / 60000), sec = Math.floor((ms % 60000) / 1000)
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')},${String(ms % 1000).padStart(3, '0')}`
}
const mmss = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}.${Math.floor((s % 1) * 10)}`

/** Spread a line of text over a time range, weighting by word length. */
function spread(text: string, start: number, end: number): W[] {
  const parts = text.split(/\s+/).filter(Boolean)
  const total = parts.reduce((a, p) => a + p.length + 1, 0) || 1
  let t = start
  return parts.map((p) => {
    const d = ((end - start) * (p.length + 1)) / total
    const w = { text: p, start: t, end: t + d }
    t += d
    return w
  })
}

/** Group words into short captions: at most `max` words, break on long pauses and sentence ends. */
function buildCues(words: W[], max: number): Cue[] {
  const cues: Cue[] = []
  let cur: W[] = []
  const flush = () => {
    if (!cur.length) return
    cues.push({ id: cues.length + 1, start: cur[0].start, end: cur[cur.length - 1].end, text: cur.map((w) => w.text).join(' '), words: cur })
    cur = []
  }
  words.forEach((w, i) => {
    const prev = words[i - 1]
    if (cur.length && (cur.length >= max || (prev && w.start - prev.end > 0.6))) flush()
    cur.push(w)
    if (/[।?!.]$/.test(w.text) && cur.length >= Math.min(2, max)) flush()
  })
  flush()
  // Keep captions on screen until the next one starts (up to 0.4 s), never overlapping.
  return cues.map((c, i) => ({ ...c, end: Math.min(cues[i + 1]?.start ?? c.end + 0.4, c.end + 0.4) }))
}

function wrap(g: CanvasRenderingContext2D, words: string[], maxW: number) {
  const space = g.measureText(' ').width
  const lines: { words: string[]; width: number }[] = []
  let line: string[] = [], width = 0
  for (const w of words) {
    const ww = g.measureText(w).width
    if (line.length && width + space + ww > maxW) {
      lines.push({ words: line, width })
      line = []
      width = 0
    }
    width += (line.length ? space : 0) + ww
    line.push(w)
  }
  if (line.length) lines.push({ words: line, width })
  return { lines, space }
}

function drawCaption(g: CanvasRenderingContext2D, W: number, H: number, cue: Cue | undefined, t: number, s: Style) {
  if (!cue) return
  const p = PRESETS[s.preset]
  const f = FONTS.find((x) => x.family === s.font) || FONTS[0]
  const px = Math.round((Math.min(W, H) * s.size) / 100)
  g.font = `${f.weight} ${px}px '${f.family}', 'Hind Siliguri', sans-serif`
  g.textBaseline = 'middle'
  g.lineJoin = 'round'
  const { lines, space } = wrap(g, cue.words.map((w) => w.text), W * 0.86)
  const lh = px * 1.3
  const blockH = lines.length * lh
  const top = s.pos === 'top' ? H * 0.16 : s.pos === 'middle' ? H / 2 - blockH / 2 : H * 0.74 - blockH
  const activeIdx = s.highlight ? cue.words.findIndex((w, i) => t >= w.start && t < (cue.words[i + 1]?.start ?? cue.end)) : -1
  let wi = 0
  lines.forEach((ln, li) => {
    const y = top + li * lh + lh / 2
    let x = (W - ln.width) / 2
    if (p.box) {
      const padX = px * 0.35, padY = px * 0.16
      g.fillStyle = p.box
      g.beginPath()
      g.roundRect(x - padX, y - lh / 2 - padY + px * 0.06, ln.width + padX * 2, lh + padY * 2 - px * 0.12, px * 0.22)
      g.fill()
    }
    for (const word of ln.words) {
      const ww = g.measureText(word).width
      g.save()
      if (p.shadow) {
        g.shadowColor = 'rgba(0,0,0,0.75)'
        g.shadowBlur = px * 0.35
        g.shadowOffsetY = px * 0.06
      }
      if (p.stroke) {
        g.strokeStyle = p.stroke
        g.lineWidth = px * 0.18
        g.strokeText(word, x, y)
      }
      g.fillStyle = wi === activeIdx ? p.active : p.fill
      g.fillText(word, x, y)
      g.restore()
      x += ww + space
      wi++
    }
  })
}

function pickMime() {
  const opts = ['video/mp4;codecs=avc1.640028,mp4a.40.2', 'video/mp4;codecs=avc1.42E01E,mp4a.40.2', 'video/mp4', 'video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm']
  return opts.find((m) => typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported(m)) || ''
}

export function ReelCaptioner({ close }: { close: () => void }) {
  const [key, setKey] = useTeamKey()
  const [gateError, setGateError] = useState('')
  const [file, setFile] = useState<File | null>(null)
  const [src, setSrc] = useState('')
  const [language, setLanguage] = useState('auto')
  const [maxWords, setMaxWords] = useState(3)
  const [words, setWords] = useState<W[]>([])
  const [cues, setCues] = useState<Cue[]>([])
  const [style, setStyle] = useState<Style>({ preset: 'pop', font: 'Hind Siliguri', size: 6.5, pos: 'bottom', highlight: true })
  const [stage, setStage] = useState<'idle' | 'transcribing' | 'ready' | 'exporting'>('idle')
  const [label, setLabel] = useState('')
  const [progress, setProgress] = useState(0)
  const [error, setError] = useState('')
  const [over, setOver] = useState(false)
  const video = useRef<HTMLVideoElement>(null)
  const overlay = useRef<HTMLCanvasElement>(null)
  const input = useRef<HTMLInputElement>(null)
  const audio = useRef<{ ctx: AudioContext; src: MediaElementAudioSourceNode } | null>(null)
  const styleRef = useRef(style)
  const cuesRef = useRef(cues)
  styleRef.current = style
  cuesRef.current = cues

  // Caption fonts
  useEffect(() => {
    const l = document.createElement('link')
    l.rel = 'stylesheet'
    l.href = FONT_CSS
    document.head.appendChild(l)
    return () => l.remove()
  }, [])
  useEffect(() => {
    const f = FONTS.find((x) => x.family === style.font)!
    document.fonts?.load(`${f.weight} 40px '${f.family}'`, 'বাংলা').catch(() => {})
  }, [style.font])

  // Live preview: draw the caption for the current time over the video.
  useEffect(() => {
    let raf = 0
    const tick = () => {
      const v = video.current, c = overlay.current
      if (v && c && v.videoWidth) {
        if (c.width !== v.videoWidth) (c.width = v.videoWidth), (c.height = v.videoHeight)
        const g = c.getContext('2d')!
        g.clearRect(0, 0, c.width, c.height)
        const t = v.currentTime
        drawCaption(g, c.width, c.height, cuesRef.current.find((q) => t >= q.start && t < q.end), t, styleRef.current)
      }
      raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [src])

  useEffect(() => () => void audio.current?.ctx.close(), [])

  function pick(f?: File | null) {
    if (!f) return
    if (!f.type.startsWith('video/')) return setError('Choose a video file (MP4, MOV or WebM).')
    setError('')
    setFile(f)
    setSrc(URL.createObjectURL(f))
    setWords([])
    setCues([])
    setStage('idle')
  }

  async function transcribe() {
    if (!file) return
    setStage('transcribing')
    setError('')
    try {
      const { chunks } = await prepareChunks(file, (l, p) => (setLabel(l), setProgress(p * 0.4)), 300)
      const all: W[] = []
      for (let i = 0; i < chunks.length; i++) {
        setLabel(chunks.length > 1 ? `Listening — part ${i + 1} of ${chunks.length}` : 'Listening to the reel')
        setProgress(0.4 + (i / chunks.length) * 0.6)
        const form = new FormData()
        form.append('file', chunks[i].blob, `part-${i + 1}.mp3`)
        form.append('words', '1')
        if (language === 'bn' || language === 'en') form.append('language', language)
        if (language === 'mix') form.append('prompt', 'আসসালামু আলাইকুম। আজকে আমরা কথা বলবো brand, marketing আর business নিয়ে।')
        let r = await fetch('/api/transcribe-free', { method: 'POST', headers: { 'X-Team-Key': key }, body: form })
        if (r.status === 429) {
          const d = await r.json().catch(() => ({}))
          const wait = Math.min(Number(d.retry_after) || 30, 90)
          setLabel(`Free limit busy — waiting ${wait}s`)
          await new Promise((res) => setTimeout(res, wait * 1000))
          r = await fetch('/api/transcribe-free', { method: 'POST', headers: { 'X-Team-Key': key }, body: form })
        }
        const d = await r.json().catch(() => ({}))
        if (r.status === 401) {
          setKey('')
          setGateError('That team key was not accepted. Enter it again.')
          setStage('idle')
          return
        }
        if (!r.ok) throw new Error(d.error || 'Transcription failed.')
        const off = chunks[i].start
        const ws: W[] = (d.words || []).filter((w: W) => w.text)
        if (ws.length) all.push(...ws.map((w) => ({ text: w.text, start: w.start + off, end: w.end + off })))
        else for (const s of d.segments || []) all.push(...spread(s.text, s.start + off, s.end + off))
      }
      if (!all.length) throw new Error('No speech was found in this video.')
      setWords(all)
      setCues(buildCues(all, maxWords))
      setStage('ready')
      video.current?.play().catch(() => {})
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Transcription failed.')
      setStage('idle')
    }
  }

  function editCue(id: number, text: string) {
    setCues((cs) => cs.map((c) => (c.id === id ? { ...c, text, words: spread(text, c.start, c.end) } : c)))
  }

  const srt = useMemo(() => cues.map((c, i) => `${i + 1}\n${srtTime(c.start)} --> ${srtTime(c.end)}\n${c.text}\n`).join('\n'), [cues])
  const base = file ? safeFileName(file.name.replace(/\.[^.]+$/, '')) : 'reel'

  async function exportVideo() {
    const v = video.current
    if (!v || !v.videoWidth) return
    const mime = pickMime()
    if (!mime) return setError('This browser cannot record video. Use the latest Chrome or Edge on a computer.')
    setStage('exporting')
    setError('')
    try {
      const k = Math.min(1, 1920 / Math.max(v.videoWidth, v.videoHeight))
      const W = Math.round((v.videoWidth * k) / 2) * 2, H = Math.round((v.videoHeight * k) / 2) * 2
      const canvas = document.createElement('canvas')
      canvas.width = W
      canvas.height = H
      const g = canvas.getContext('2d')!
      if (!audio.current) {
        const ctx = new AudioContext()
        const s = ctx.createMediaElementSource(v)
        s.connect(ctx.destination)
        audio.current = { ctx, src: s }
      }
      await audio.current.ctx.resume()
      const dest = audio.current.ctx.createMediaStreamDestination()
      audio.current.src.connect(dest)
      const stream = canvas.captureStream(30)
      dest.stream.getAudioTracks().forEach((t) => stream.addTrack(t))
      const rec = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: 8_000_000, audioBitsPerSecond: 160_000 })
      const parts: Blob[] = []
      rec.ondataavailable = (e) => e.data.size && parts.push(e.data)
      const stopped = new Promise<void>((res) => (rec.onstop = () => res()))

      v.pause()
      v.loop = false
      v.currentTime = 0
      await new Promise((res) => v.addEventListener('seeked', res, { once: true }))
      const draw = () => {
        g.drawImage(v, 0, 0, W, H)
        const t = v.currentTime
        drawCaption(g, W, H, cuesRef.current.find((q) => t >= q.start && t < q.end), t, styleRef.current)
        setProgress(v.duration ? t / v.duration : 0)
      }
      draw()
      rec.start(500)
      let running = true
      const loop = () => {
        if (!running) return
        draw()
        if ('requestVideoFrameCallback' in v) (v as HTMLVideoElement & { requestVideoFrameCallback: (cb: () => void) => void }).requestVideoFrameCallback(loop)
        else requestAnimationFrame(loop)
      }
      await v.play()
      loop()
      await new Promise((res) => v.addEventListener('ended', res, { once: true }))
      running = false
      draw()
      await new Promise((r) => setTimeout(r, 300))
      rec.stop()
      await stopped
      audio.current.src.disconnect(dest)
      const type = mime.split(';')[0]
      downloadBlob(new Blob(parts, { type }), `${base}-captioned.${type === 'video/mp4' ? 'mp4' : 'webm'}`)
      setStage('ready')
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Export failed.')
      setStage('ready')
    }
  }

  const busy = stage === 'transcribing' || stage === 'exporting'
  const set = <K extends keyof Style>(k: K, val: Style[K]) => setStyle((s) => ({ ...s, [k]: val }))

  return (
    <Dialog overline="Team tool · Reels · Bangla captions" title="Reel Captioner" onClose={close} wide progress={!key ? 0.1 : stage === 'ready' ? 0.8 : file ? 0.4 : 0.2} locked={busy}>
      {!key ? (
        <TeamGate error={gateError} onUnlock={(k) => (setKey(k), setGateError(''))} />
      ) : !file ? (
        <div
          className={`drop tall ${over ? 'over' : ''}`}
          onClick={() => input.current?.click()}
          onDragOver={(e) => (e.preventDefault(), setOver(true))}
          onDragLeave={() => setOver(false)}
          onDrop={(e) => (e.preventDefault(), setOver(false), pick(e.dataTransfer.files[0]))}
          role="button"
          tabIndex={0}
        >
          <FileVideo size={28} />
          <b>Drop a reel or short here</b>
          <small className="muted">MP4, MOV or WebM · best under 3 minutes · Bangla, English or mixed</small>
          {error && <div className="notice danger" role="alert">{error}</div>}
        </div>
      ) : (
        <div className="reelGrid">
          <div className="reelStage">
            <div className="reelFrame">
              <video ref={video} src={src} controls={!busy} playsInline loop={stage !== 'exporting'} />
              <canvas ref={overlay} />
            </div>
            {busy && (
              <div className="modelLoad">
                <small>{stage === 'exporting' ? `Recording the captioned video — ${Math.round(progress * 100)}% (plays once in real time, keep this tab open)` : label}</small>
                <span className="bar"><i style={{ width: `${Math.round(progress * 100)}%` }} /></span>
              </div>
            )}
          </div>

          <div className="reelSide">
            {stage === 'idle' || stage === 'transcribing' ? (
              <>
                <label className="ctl">
                  <span className="overline">Language</span>
                  <select className="select" value={language} onChange={(e) => setLanguage(e.target.value)} disabled={busy}>
                    <option value="auto">Detect automatically</option>
                    <option value="mix">বাংলা + English mixed</option>
                    <option value="bn">বাংলা only</option>
                    <option value="en">English only</option>
                  </select>
                </label>
                <button className="yolo-btn" onClick={transcribe} disabled={busy}>
                  {busy ? <Loader2 className="spin" size={16} /> : <Wand2 size={16} />} {busy ? 'Making captions…' : 'Make captions'}
                </button>
                <button className="textBtn" onClick={() => (setFile(null), setSrc(''))} disabled={busy}><Trash2 size={13} /> Choose another video</button>
              </>
            ) : (
              <>
                <div className="seg wrapSeg">
                  {(Object.keys(PRESETS) as Preset[]).map((p) => (
                    <button key={p} className={style.preset === p ? 'on' : ''} onClick={() => set('preset', p)} disabled={busy}>{PRESETS[p].label}</button>
                  ))}
                </div>
                <div className="ctl two">
                  <label>
                    <span className="overline">Font</span>
                    <select className="select" value={style.font} onChange={(e) => set('font', e.target.value)} disabled={busy}>
                      {FONTS.map((f) => <option key={f.family}>{f.family}</option>)}
                    </select>
                  </label>
                  <label>
                    <span className="overline">Position</span>
                    <select className="select" value={style.pos} onChange={(e) => set('pos', e.target.value as Style['pos'])} disabled={busy}>
                      <option value="bottom">Lower third</option><option value="middle">Centre</option><option value="top">Top</option>
                    </select>
                  </label>
                </div>
                <div className="ctl two">
                  <label>
                    <span className="overline">Size</span>
                    <input type="range" min={4} max={11} step={0.5} value={style.size} onChange={(e) => set('size', +e.target.value)} disabled={busy} />
                  </label>
                  <label>
                    <span className="overline">Words per caption · {maxWords}</span>
                    <input type="range" min={1} max={8} value={maxWords} onChange={(e) => (setMaxWords(+e.target.value), setCues(buildCues(words, +e.target.value)))} disabled={busy} />
                  </label>
                </div>
                <label className="check">
                  <input type="checkbox" checked={style.highlight} onChange={(e) => set('highlight', e.target.checked)} disabled={busy} />
                  <span><b>Highlight the spoken word</b></span>
                </label>

                <div className="cueList">
                  {cues.map((c) => (
                    <div className="cue" key={c.id}>
                      <button className="cueTime" onClick={() => video.current && ((video.current.currentTime = c.start + 0.01), video.current.pause())}>{mmss(c.start)}</button>
                      <input className="input" lang="bn" value={c.text} onChange={(e) => editCue(c.id, e.target.value)} disabled={busy} />
                      <button className="iconBtn" onClick={() => setCues((cs) => cs.filter((x) => x.id !== c.id))} aria-label="Delete caption" disabled={busy}><Trash2 size={14} /></button>
                    </div>
                  ))}
                </div>

                <div className="tActions">
                  <button className="yolo-btn" onClick={exportVideo} disabled={busy || !cues.length}>
                    {stage === 'exporting' ? <Loader2 className="spin" size={16} /> : <Captions size={16} />} {stage === 'exporting' ? 'Recording…' : 'Export captioned video'}
                  </button>
                  <button className="yolo-btn yolo-btn--ghost" onClick={() => downloadBlob(new Blob([srt], { type: 'application/x-subrip;charset=utf-8' }), `${base}.srt`)} disabled={busy}>
                    <Download size={16} /> SRT
                  </button>
                </div>
                <small className="muted">Click a time to jump there. Fix spellings right in the list — the preview updates live.</small>
              </>
            )}
            {error && <div className="notice danger" role="alert">{error}</div>}
          </div>
        </div>
      )}
      <input ref={input} type="file" accept="video/*" hidden onChange={(e) => (pick(e.target.files?.[0]), (e.target.value = ''))} />
    </Dialog>
  )
}

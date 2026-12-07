import { useEffect, useMemo, useRef, useState } from 'react'
import { AudioLines, Download, FileAudio, LogOut, RotateCcw, Sparkles, Upload, Users } from 'lucide-react'
import { CopyButton, Dialog, TeamGate, downloadBlob, safeFileName, useCopy, useTeamKey } from '../ui'
import { prepareChunks } from '../audioPrep'
import { CallNotes } from './CallNotes'

/**
 * Call Transcript — upload a call/meeting recording, get a transcript in whatever language was spoken.
 *
 * Two engines:
 *  • Free (default) — Whisper large-v3 on Groq's free tier via /api/transcribe-free. The browser shrinks the audio
 *    to 16 kHz mono MP3 and sends ~10-minute chunks. No speaker labels. Costs nothing.
 *  • Speakers — ElevenLabs Scribe v3 with a single-use token from /api/transcribe-token; the file goes straight from
 *    the browser to ElevenLabs. Labels each speaker. Uses the ElevenLabs plan's credits.
 */

const STT_URL = 'https://api.elevenlabs.io/v1/speech-to-text'
const MODEL = 'scribe_v3'

type Engine = 'free' | 'speakers'
type Word = { text: string; start: number | null; end: number | null; type: 'word' | 'spacing' | 'audio_event'; speaker_id?: string | null }
type Turn = { speaker: string | null; start: number; end: number; text: string }
type Cue = { start: number; end: number; text: string; speaker: string | null }
type Transcript = { language: string; probability?: number; duration: number; turns: Turn[]; cues: Cue[]; names: Record<string, string>; engine: Engine }
type Stage = 'idle' | 'preparing' | 'token' | 'uploading' | 'transcribing' | 'done' | 'error'

const LANGS: Record<string, string> = {
  bn: 'বাংলা (Bengali)', ben: 'বাংলা (Bengali)', en: 'English', eng: 'English', hi: 'Hindi', hin: 'Hindi',
  ur: 'Urdu', urd: 'Urdu', ar: 'Arabic', ara: 'Arabic', ms: 'Malay', msa: 'Malay', zh: 'Chinese', zho: 'Chinese',
}
const LANGUAGE_OPTIONS = [
  { id: 'auto', label: 'Detect automatically' },
  { id: 'mix', label: 'বাংলা + English mixed' },
  { id: 'bn', label: 'বাংলা only' },
  { id: 'en', label: 'English only' },
]

const clock = (s: number) => {
  const t = Math.max(0, Math.floor(s)), h = Math.floor(t / 3600), m = Math.floor((t % 3600) / 60), sec = t % 60
  return h ? `${h}:${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}` : `${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}`
}
const srtTime = (s: number) => {
  const ms = Math.max(0, Math.round(s * 1000))
  const h = Math.floor(ms / 3600000), m = Math.floor((ms % 3600000) / 60000), sec = Math.floor((ms % 60000) / 1000)
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')},${String(ms % 1000).padStart(3, '0')}`
}
const fmtMB = (b: number) => (b > 1e9 ? `${(b / 1e9).toFixed(2)} GB` : `${(b / 1e6).toFixed(1)} MB`)
const clean = (t: string) => t.replace(/\s+/g, ' ').trim()

// ---------------------------------------------------------------- ElevenLabs words → turns / cues

function wordsToTurns(words: Word[]): Turn[] {
  const turns: Turn[] = []
  let cur: Turn | null = null
  let lastEnd = 0
  for (const w of words) {
    const spk = w.speaker_id || 'speaker_0'
    const start = w.start ?? lastEnd
    if (w.type === 'word' || w.type === 'audio_event') {
      if (!cur || cur.speaker !== spk || (start - lastEnd > 2.5 && cur.text.length > 160)) {
        if (cur) turns.push(cur)
        cur = { speaker: spk, start, end: w.end ?? start, text: '' }
      }
    }
    if (!cur) continue
    cur.text += w.type === 'audio_event' ? ` ${w.text} ` : w.text
    if (w.end != null) {
      cur.end = w.end
      lastEnd = w.end
    }
  }
  if (cur) turns.push(cur)
  return turns.map((t) => ({ ...t, text: clean(t.text) })).filter((t) => t.text)
}

function wordsToCues(words: Word[]): Cue[] {
  const cues: Cue[] = []
  let cur: Cue | null = null
  for (const w of words) {
    if (w.type === 'spacing') {
      if (cur) cur.text += w.text
      continue
    }
    if (w.start == null || w.end == null) continue
    const spk = w.speaker_id || 'speaker_0'
    if (!cur || cur.speaker !== spk || cur.text.length > 84 || w.end - cur.start > 6) {
      if (cur) cues.push(cur)
      cur = { start: w.start, end: w.end, text: '', speaker: spk }
    }
    cur.text += w.text
    cur.end = w.end
    if (/[.?!।]$/.test(w.text) && cur.text.length > 30) {
      cues.push(cur)
      cur = null
    }
  }
  if (cur) cues.push(cur)
  return cues.map((c) => ({ ...c, text: clean(c.text) })).filter((c) => c.text)
}

// ---------------------------------------------------------------- Whisper segments → turns / cues

type Segment = { start: number; end: number; text: string }

function segmentsToTurns(segs: Segment[]): Turn[] {
  const turns: Turn[] = []
  for (const s of segs) {
    const last = turns[turns.length - 1]
    if (last && s.start - last.end < 1.5 && last.text.length < 420) {
      last.text += ' ' + s.text
      last.end = s.end
    } else turns.push({ speaker: null, start: s.start, end: s.end, text: s.text })
  }
  return turns.map((t) => ({ ...t, text: clean(t.text) })).filter((t) => t.text)
}

/** Split long Whisper segments into subtitle-sized cues, sharing the time by text length. */
function segmentsToCues(segs: Segment[]): Cue[] {
  const cues: Cue[] = []
  for (const s of segs) {
    const words = clean(s.text).split(' ').filter(Boolean)
    if (!words.length) continue
    const parts: string[] = []
    let cur = ''
    for (const w of words) {
      if (cur && (cur + ' ' + w).length > 84) {
        parts.push(cur)
        cur = w
      } else cur = cur ? `${cur} ${w}` : w
    }
    if (cur) parts.push(cur)
    const total = parts.reduce((a, p) => a + p.length, 0)
    let t = s.start
    for (const p of parts) {
      const d = ((s.end - s.start) * p.length) / total
      cues.push({ start: t, end: t + d, text: p, speaker: null })
      t += d
    }
  }
  return cues
}

function inferredNames(raw: unknown): Record<string, string> {
  const out: Record<string, string> = {}
  if (Array.isArray(raw))
    for (const r of raw as Record<string, string>[]) {
      const id = r?.speaker_id, name = r?.name || r?.speaker_name
      if (id && name) out[id] = name
    }
  else if (raw && typeof raw === 'object') for (const [k, v] of Object.entries(raw as Record<string, unknown>)) if (typeof v === 'string' && v) out[k] = v
  return out
}

const majority = (xs: string[]) => {
  const c = new Map<string, number>()
  xs.filter(Boolean).forEach((x) => c.set(x, (c.get(x) || 0) + 1))
  return [...c.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] || ''
}

export function CallTranscript({ close }: { close: () => void }) {
  const [key, setKey] = useTeamKey()
  const [gateError, setGateError] = useState('')
  const [file, setFile] = useState<File | null>(null)
  const [duration, setDuration] = useState<number | null>(null)
  const [engine, setEngine] = useState<Engine>('free')
  const [language, setLanguage] = useState('auto')
  const [speakers, setSpeakers] = useState('auto')
  const [cleanRead, setCleanRead] = useState(false)
  const [keyterms, setKeyterms] = useState('')
  const [stage, setStage] = useState<Stage>('idle')
  const [progress, setProgress] = useState(0)
  const [label, setLabel] = useState('')
  const [elapsed, setElapsed] = useState(0)
  const [error, setError] = useState('')
  const [result, setResult] = useState<Transcript | null>(null)
  const [names, setNames] = useState<Record<string, string>>({})
  const [dragOver, setDragOver] = useState(false)
  const xhrRef = useRef<XMLHttpRequest | null>(null)
  const cancelled = useRef(false)
  const inputRef = useRef<HTMLInputElement>(null)
  const [copied, copy] = useCopy()
  const busy = ['preparing', 'token', 'uploading', 'transcribing'].includes(stage)

  useEffect(() => {
    if (!busy) return
    const started = Date.now()
    const t = setInterval(() => setElapsed((Date.now() - started) / 1000), 1000)
    const warn = (e: BeforeUnloadEvent) => e.preventDefault()
    window.addEventListener('beforeunload', warn)
    return () => {
      clearInterval(t)
      window.removeEventListener('beforeunload', warn)
    }
  }, [busy])
  useEffect(() => () => xhrRef.current?.abort(), [])

  function pick(f: File | undefined | null) {
    if (!f) return
    setFile(f)
    setResult(null)
    setError('')
    setStage('idle')
    setDuration(null)
    const url = URL.createObjectURL(f)
    const media = document.createElement(f.type.startsWith('video') ? 'video' : 'audio')
    media.preload = 'metadata'
    media.onloadedmetadata = () => {
      if (isFinite(media.duration)) setDuration(media.duration)
      URL.revokeObjectURL(url)
    }
    media.onerror = () => URL.revokeObjectURL(url)
    media.src = url
  }

  const badKey = () => {
    setKey('')
    setGateError('That team key was not accepted. Enter it again.')
    setStage('idle')
  }
  const terms = () => keyterms.split(/[,\n]/).map((s) => s.trim()).filter(Boolean)

  function cancel() {
    cancelled.current = true
    xhrRef.current?.abort()
    setStage('idle')
  }

  // ---------------- Free engine: Groq Whisper, chunked
  async function runFree() {
    if (!file) return
    const { chunks, duration: total } = await prepareChunks(file, (l, p) => {
      setLabel(l)
      setProgress(p)
    })
    if (cancelled.current) return
    setStage('transcribing')
    const segs: Segment[] = []
    const langs: string[] = []
    for (let i = 0; i < chunks.length; i++) {
      if (cancelled.current) return
      setLabel(chunks.length > 1 ? `Transcribing part ${i + 1} of ${chunks.length}` : 'Transcribing')
      setProgress(i / chunks.length)
      const form = new FormData()
      form.append('file', chunks[i].blob, `part-${i + 1}.mp3`)
      if (language === 'bn' || language === 'en') form.append('language', language)
      const hint = [language === 'mix' ? 'আসসালামু আলাইকুম। Meeting about the website and Facebook ads, budget আর timeline।' : '', terms().join(', ')].filter(Boolean).join(' ')
      if (hint) form.append('prompt', hint)
      let r: Response | null = null
      for (let attempt = 0; attempt < 2; attempt++) {
        r = await fetch('/api/transcribe-free', { method: 'POST', headers: { 'X-Team-Key': key }, body: form })
        if (r.status !== 429 || attempt === 1) break
        const d = await r.clone().json().catch(() => ({}))
        const wait = Math.min(Number(d.retry_after) || 30, 120)
        setLabel(`Free limit reached — waiting ${wait}s, then continuing`)
        await new Promise((res) => setTimeout(res, wait * 1000))
      }
      const d = await r!.json().catch(() => ({}))
      if (r!.status === 401) return badKey()
      if (!r!.ok) throw new Error(d.error || `Part ${i + 1} failed.`)
      langs.push(d.language)
      for (const s of d.segments || []) segs.push({ start: s.start + chunks[i].start, end: s.end + chunks[i].start, text: s.text })
    }
    const lang = majority(langs)
    setResult({ language: lang, duration: total, turns: segmentsToTurns(segs), cues: segmentsToCues(segs), names: {}, engine: 'free' })
    setNames({})
    setStage('done')
  }

  // ---------------- Speakers engine: ElevenLabs Scribe v3, direct upload
  async function runSpeakers() {
    if (!file) return
    setStage('token')
    const r = await fetch('/api/transcribe-token', { method: 'POST', headers: { 'X-Team-Key': key } })
    const d = await r.json().catch(() => ({}))
    if (r.status === 401) return badKey()
    if (!r.ok || !d.token) throw new Error(d.error || 'Could not start transcription.')

    const form = new FormData()
    form.append('model_id', MODEL)
    form.append('file', file)
    form.append('diarize', 'true')
    form.append('tag_audio_events', 'true')
    form.append('timestamps_granularity', 'word')
    form.append('infer_speaker_names', 'true')
    if (language === 'mix') {
      form.append('language_code', 'bn')
      form.append('secondary_language_codes', 'en')
    } else if (language !== 'auto') form.append('language_code', language)
    if (speakers !== 'auto') form.append('num_speakers', speakers)
    if (cleanRead) form.append('no_verbatim', 'true')
    for (const t of terms().slice(0, 100)) form.append('keyterms', t.slice(0, 50))

    setStage('uploading')
    setLabel('Uploading')
    await new Promise<void>((resolve, reject) => {
      const xhr = new XMLHttpRequest()
      xhrRef.current = xhr
      xhr.open('POST', `${STT_URL}?token=${encodeURIComponent(d.token)}`)
      xhr.responseType = 'json'
      xhr.upload.onprogress = (e) => e.lengthComputable && setProgress(e.loaded / e.total)
      xhr.upload.onload = () => {
        setStage('transcribing')
        setLabel('Transcribing')
      }
      xhr.onload = () => {
        xhrRef.current = null
        const body = xhr.response
        if (xhr.status >= 200 && xhr.status < 300 && body?.words) {
          const res = body.transcripts?.[0] ?? body
          const words = res.words as Word[]
          const inferred = inferredNames(res.speaker_names)
          setResult({ language: res.language_code, probability: res.language_probability, duration: res.audio_duration_secs ?? duration ?? 0, turns: wordsToTurns(words), cues: wordsToCues(words), names: inferred, engine: 'speakers' })
          setNames(inferred)
          setStage('done')
          return resolve()
        }
        const det = body?.detail
        const msg = typeof det === 'string' ? det : Array.isArray(det) ? det.map((x: { msg?: string }) => x.msg).join('; ') : det?.message
        reject(new Error(xhr.status === 401 || xhr.status === 403 ? 'The session expired or the ElevenLabs plan has no credits left. Try the Free engine.' : msg || `Transcription failed (HTTP ${xhr.status}).`))
      }
      xhr.onerror = () => reject(new Error('The upload was interrupted. Check your internet connection and try again.'))
      xhr.onabort = () => resolve()
      xhr.send(form)
    })
  }

  async function start() {
    if (!file || busy) return
    cancelled.current = false
    setError('')
    setResult(null)
    setProgress(0)
    setElapsed(0)
    setStage(engine === 'free' ? 'preparing' : 'token')
    try {
      await (engine === 'free' ? runFree() : runSpeakers())
    } catch (err) {
      if (cancelled.current) return
      setError(err instanceof Error ? err.message : 'Transcription failed.')
      setStage('error')
    }
  }

  const speakerIds = useMemo(() => (result ? [...new Set(result.turns.map((t) => t.speaker).filter(Boolean) as string[])] : []), [result])
  const nameOf = (id: string | null) => (id ? names[id] || `Speaker ${speakerIds.indexOf(id) + 1}` : '')
  const langName = result ? LANGS[result.language] || (result.language || '').toUpperCase() || 'Unknown' : ''
  const base = file ? safeFileName(file.name.replace(/\.[^.]+$/, ''), 'call') : 'call'
  const wordCount = result ? result.turns.reduce((a, t) => a + t.text.split(/\s+/).length, 0) : 0

  const txt = useMemo(() => {
    if (!result) return ''
    const head = [
      `Transcript — ${file?.name ?? 'recording'}`,
      `Language: ${langName} · Duration: ${clock(result.duration)}${speakerIds.length ? ` · Speakers: ${speakerIds.length}` : ''}`,
      `Made with YOLO Tools on ${new Date().toLocaleString('en-GB')}`,
      '',
    ]
    return head.concat(result.turns.map((t) => `[${clock(t.start)}]${t.speaker ? ` ${nameOf(t.speaker)}:` : ''} ${t.text}`)).join('\n')
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [result, names, langName])

  const srt = () => {
    const cues = result?.cues ?? []
    return cues
      .map((c, i) => {
        const end = i < cues.length - 1 ? Math.min(c.end, cues[i + 1].start - 0.01) : c.end
        return `${i + 1}\n${srtTime(c.start)} --> ${srtTime(Math.max(end, c.start + 0.3))}\n${speakerIds.length > 1 && c.speaker ? `${nameOf(c.speaker)}: ` : ''}${c.text}\n`
      })
      .join('\n')
  }

  const aiPrompt = () =>
    `Below is the transcript of a client call for The YOLO Studio (a creative and digital marketing agency in Dhaka).${speakerIds.length ? '' : ' Speakers are not labelled — infer who is speaking from context.'} Write the call notes in Bengali (keep brand names, numbers and technical terms in English):\n\n1. Summary in 5 lines\n2. What the client wants (requirements, goals)\n3. Budget, timeline and deadlines mentioned\n4. Decisions made\n5. Open questions / risks\n6. Action items — owner and due date\n7. A short, warm follow-up WhatsApp message to the client\n\nTranscript:\n${txt}`

  const overall = stage === 'done' ? 1 : stage === 'preparing' ? 0.2 + progress * 0.2 : stage === 'uploading' ? 0.3 + progress * 0.4 : stage === 'transcribing' ? 0.45 + progress * 0.5 : file ? 0.2 : 0.12

  return (
    <Dialog
      overline="Yolo team · Calls · Meetings · Interviews"
      title="Call Transcript"
      onClose={() => {
        if (busy && !confirm('Transcription is still running. Close and cancel it?')) return
        cancel()
        close()
      }}
      wide
      progress={!key ? 0.1 : overall}
    >
      {!key ? (
        <TeamGate
          error={gateError}
          onUnlock={(k) => {
            setKey(k)
            setGateError('')
          }}
        />
      ) : (
        <>
          {!result && (
            <>
              <p className="muted">Upload a call, meeting or voice note. You get a timestamped transcript in the language that was spoken — Bangla, English or both.</p>

              <div className="engines" role="radiogroup" aria-label="Transcription engine">
                <button role="radio" aria-checked={engine === 'free'} className={engine === 'free' ? 'on' : ''} onClick={() => !busy && setEngine('free')}>
                  <b>Free</b>
                  <small>Whisper large-v3 · costs nothing · no speaker labels · up to ~2 h of audio per hour</small>
                </button>
                <button role="radio" aria-checked={engine === 'speakers'} className={engine === 'speakers' ? 'on' : ''} onClick={() => !busy && setEngine('speakers')}>
                  <b>With speakers</b>
                  <small>ElevenLabs Scribe v3 · labels who said what · uses ElevenLabs plan credits</small>
                </button>
              </div>

              <div
                className={`drop${dragOver ? ' over' : ''}${file ? ' has' : ''}`}
                onDragOver={(e) => {
                  e.preventDefault()
                  setDragOver(true)
                }}
                onDragLeave={() => setDragOver(false)}
                onDrop={(e) => {
                  e.preventDefault()
                  setDragOver(false)
                  pick(e.dataTransfer.files?.[0])
                }}
                onClick={() => !busy && inputRef.current?.click()}
                role="button"
                tabIndex={0}
                onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && inputRef.current?.click()}
              >
                <input ref={inputRef} type="file" accept="audio/*,video/*,.m4a,.mp3,.wav,.ogg,.opus,.aac,.amr,.3gp,.mp4,.mov,.webm" hidden onChange={(e) => pick(e.target.files?.[0])} />
                {file ? (
                  <>
                    <FileAudio size={26} />
                    <b>{file.name}</b>
                    <small>{[fmtMB(file.size), duration ? clock(duration) : null].filter(Boolean).join(' · ')} — click to change</small>
                  </>
                ) : (
                  <>
                    <Upload size={26} />
                    <b>Drop the recording here, or click to choose</b>
                    <small>MP3, M4A, WAV, OGG, WhatsApp voice notes, MP4 video…</small>
                  </>
                )}
              </div>

              <div className="optGrid">
                <label>
                  <span className="overline">Language</span>
                  <select className="select" value={language} onChange={(e) => setLanguage(e.target.value)} disabled={busy}>
                    {LANGUAGE_OPTIONS.map((o) => (
                      <option key={o.id} value={o.id}>{o.label}</option>
                    ))}
                  </select>
                </label>
                {engine === 'speakers' && (
                  <>
                    <label>
                      <span className="overline">Speakers</span>
                      <select className="select" value={speakers} onChange={(e) => setSpeakers(e.target.value)} disabled={busy}>
                        <option value="auto">Detect automatically</option>
                        {[1, 2, 3, 4, 5, 6].map((n) => (
                          <option key={n} value={n}>{n} {n === 1 ? 'person' : 'people'}</option>
                        ))}
                      </select>
                    </label>
                    <label className="check">
                      <input type="checkbox" checked={cleanRead} onChange={(e) => setCleanRead(e.target.checked)} disabled={busy} />
                      <span>
                        <b>Clean read</b>
                        <small>Drop "umm", "মানে", repeats</small>
                      </span>
                    </label>
                  </>
                )}
              </div>
              <label className="keyterms">
                <span className="overline">Names &amp; words to get right (optional)</span>
                <input className="input" placeholder="e.g. YOLO Studio, Dentestha, Shopify, Meta Ads — comma separated" value={keyterms} onChange={(e) => setKeyterms(e.target.value)} disabled={busy} />
              </label>

              {busy ? (
                <div className="progress big" aria-live="polite">
                  <span>
                    {stage === 'token' ? 'Starting a secure session…' : `${label || 'Working'}… ${stage === 'transcribing' && engine === 'speakers' ? clock(elapsed) : `${Math.round(progress * 100)}%`}`}
                    <button className="textBtn" onClick={cancel}>Cancel</button>
                  </span>
                  <i>
                    <em className={stage === 'transcribing' && engine === 'speakers' ? 'indeterminate' : ''} style={{ width: `${Math.max(3, overall * 100)}%` }} />
                  </i>
                  <small>{engine === 'free' ? 'Audio is compressed on your computer first, then sent in 10-minute parts. Keep this tab open.' : 'Usually a minute or two for an hour-long call. Keep this tab open.'}</small>
                </div>
              ) : (
                <button className="yolo-btn wide-btn" onClick={start} disabled={!file}>
                  <AudioLines size={17} /> Transcribe
                </button>
              )}
              {error && <div className="notice danger" role="alert">{error}</div>}
            </>
          )}

          {result && (
            <div className="transcript">
              <div className="tHead">
                <div className="stats">
                  <span><b>{langName}</b><small>Language{result.probability ? ` · ${Math.round(result.probability * 100)}% sure` : ''}</small></span>
                  <span><b>{clock(result.duration)}</b><small>Duration</small></span>
                  {speakerIds.length > 0 && <span><b>{speakerIds.length}</b><small>Speakers</small></span>}
                  <span><b>{wordCount.toLocaleString()}</b><small>Words</small></span>
                </div>
                <div className="tActions">
                  <CopyButton text={txt} label="Copy" id="txt" copied={copied} copy={copy} />
                  <button className="yolo-btn yolo-btn--ghost" onClick={() => downloadBlob(new Blob([txt], { type: 'text/plain;charset=utf-8' }), `${base} transcript.txt`)}>
                    <Download size={16} /> TXT
                  </button>
                  <button className="yolo-btn yolo-btn--ghost" onClick={() => downloadBlob(new Blob([srt()], { type: 'application/x-subrip;charset=utf-8' }), `${base}.srt`)}>
                    <Download size={16} /> SRT
                  </button>
                  <CopyButton text={aiPrompt()} label="Copy for AI notes" id="ai" copied={copied} copy={copy} ghost={false} />
                </div>
              </div>

              {speakerIds.length > 1 && (
                <div className="speakers">
                  <Users size={16} />
                  {speakerIds.map((id, i) => (
                    <label key={id} className={`spk s${i % 6}`}>
                      <i />
                      <input value={names[id] ?? ''} placeholder={`Speaker ${i + 1}`} onChange={(e) => setNames((n) => ({ ...n, [id]: e.target.value }))} aria-label={`Name for speaker ${i + 1}`} />
                    </label>
                  ))}
                  <small className="muted">Rename speakers — exports update.</small>
                </div>
              )}

              <CallNotes teamKey={key} transcript={result.turns.map((t) => `[${clock(t.start)}]${t.speaker ? ` ${nameOf(t.speaker)}:` : ''} ${t.text}`).join('\n')} title={base} onBadKey={badKey} />

              <div className="turns">
                {result.turns.map((t, i) => (
                  <div className={`turn${t.speaker ? '' : ' plain'}`} key={i}>
                    <span className={`who s${t.speaker ? speakerIds.indexOf(t.speaker) % 6 : 0}`}>
                      {t.speaker && <b>{nameOf(t.speaker)}</b>}
                      <time>{clock(t.start)}</time>
                    </span>
                    <p lang={result.language.startsWith('b') ? 'bn' : undefined}>{t.text}</p>
                  </div>
                ))}
              </div>

              <div className="tFoot">
                <button
                  className="textBtn"
                  onClick={() => {
                    setResult(null)
                    setFile(null)
                    setStage('idle')
                  }}
                >
                  <RotateCcw size={13} /> Transcribe another file
                </button>
                <span className="muted small">
                  <Sparkles size={13} /> {result.engine === 'free' ? 'Need who-said-what? Run it again with "With speakers".' : 'Tip: "Copy for AI notes" gives you a ready prompt for summary, decisions and action items in Bangla.'}
                </span>
              </div>
            </div>
          )}

          <p className="caption">
            {engine === 'free'
              ? 'Free engine: audio is compressed on your computer and sent through the YOLO server to Groq (which does not train on it); nothing is stored.'
              : 'With speakers: audio goes directly from your browser to ElevenLabs; nothing is stored on YOLO servers.'}{' '}
            The transcript lives only in this tab until you download it.{' '}
            <button className="textBtn" onClick={() => setKey('')}>
              <LogOut size={13} /> Forget key on this device
            </button>
          </p>
        </>
      )}
    </Dialog>
  )
}

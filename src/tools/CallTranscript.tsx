import { useEffect, useMemo, useRef, useState } from 'react'
import { AudioLines, Check, Download, FileAudio, Loader2, LogOut, RotateCcw, Sparkles, Upload, Users } from 'lucide-react'
import { CopyButton, Dialog, TeamGate, downloadBlob, safeFileName, useCopy, useTeamKey } from '../ui'

/**
 * Call Transcript — upload a call/meeting recording, get a speaker-labelled transcript
 * in whatever language was spoken (Bangla, English or both).
 *
 * The browser asks /api/transcribe-token (team key required) for a single-use ElevenLabs token,
 * then uploads the file straight to ElevenLabs Scribe — the API key never reaches the browser
 * and the audio never touches our servers.
 */

const STT_URL = 'https://api.elevenlabs.io/v1/speech-to-text'
const MODEL = 'scribe_v3'

type Word = { text: string; start: number | null; end: number | null; type: 'word' | 'spacing' | 'audio_event'; speaker_id?: string | null }
type Result = {
  language_code: string
  language_probability?: number
  text: string
  words: Word[]
  audio_duration_secs?: number
  speaker_names?: unknown
}
type Turn = { speaker: string; start: number; end: number; text: string }
type Stage = 'idle' | 'token' | 'uploading' | 'transcribing' | 'done' | 'error'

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

/** Group words into speaker turns; start a new paragraph on a speaker change or a long pause. */
function toTurns(words: Word[]): Turn[] {
  const turns: Turn[] = []
  let cur: Turn | null = null
  let lastEnd = 0
  for (const w of words) {
    const spk = w.speaker_id || 'speaker_0'
    const start = w.start ?? lastEnd
    if (w.type === 'word' || w.type === 'audio_event') {
      const pause = start - lastEnd
      if (!cur || cur.speaker !== spk || (pause > 2.5 && cur.text.length > 160)) {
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
  return turns.map((t) => ({ ...t, text: t.text.replace(/\s+/g, ' ').trim() })).filter((t) => t.text)
}

/** Subtitle cues: ≤ 84 characters and ≤ 6 seconds, broken at speaker changes and sentence ends. */
function toCues(words: Word[]) {
  const cues: { start: number; end: number; text: string; speaker: string }[] = []
  let cur: (typeof cues)[number] | null = null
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
  for (let i = 0; i < cues.length - 1; i++) cues[i].end = Math.min(cues[i].end, cues[i + 1].start - 0.01)
  return cues.map((c) => ({ ...c, text: c.text.replace(/\s+/g, ' ').trim() })).filter((c) => c.text)
}

function inferredNames(raw: unknown): Record<string, string> {
  const out: Record<string, string> = {}
  if (Array.isArray(raw)) for (const r of raw) {
    const id = (r as Record<string, string>)?.speaker_id, name = (r as Record<string, string>)?.name || (r as Record<string, string>)?.speaker_name
    if (id && name) out[id] = name
  } else if (raw && typeof raw === 'object') for (const [k, v] of Object.entries(raw as Record<string, unknown>)) if (typeof v === 'string' && v) out[k] = v
  return out
}

export function CallTranscript({ close }: { close: () => void }) {
  const [key, setKey] = useTeamKey()
  const [gateError, setGateError] = useState('')
  const [file, setFile] = useState<File | null>(null)
  const [duration, setDuration] = useState<number | null>(null)
  const [language, setLanguage] = useState('auto')
  const [speakers, setSpeakers] = useState('auto')
  const [clean, setClean] = useState(false)
  const [keyterms, setKeyterms] = useState('')
  const [stage, setStage] = useState<Stage>('idle')
  const [upload, setUpload] = useState(0)
  const [elapsed, setElapsed] = useState(0)
  const [error, setError] = useState('')
  const [result, setResult] = useState<Result | null>(null)
  const [names, setNames] = useState<Record<string, string>>({})
  const [dragOver, setDragOver] = useState(false)
  const xhrRef = useRef<XMLHttpRequest | null>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  const [copied, copy] = useCopy()
  const busy = stage === 'token' || stage === 'uploading' || stage === 'transcribing'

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

  async function start() {
    if (!file || busy) return
    setError('')
    setResult(null)
    setStage('token')
    setUpload(0)
    setElapsed(0)
    let token: string
    try {
      const r = await fetch('/api/transcribe-token', { method: 'POST', headers: { 'X-Team-Key': key } })
      const d = await r.json().catch(() => ({}))
      if (r.status === 401) {
        setKey('')
        setGateError('That team key was not accepted. Enter it again.')
        setStage('idle')
        return
      }
      if (!r.ok || !d.token) throw new Error(d.error || 'Could not start transcription.')
      token = d.token
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not start transcription.')
      setStage('error')
      return
    }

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
    if (clean) form.append('no_verbatim', 'true')
    for (const t of keyterms.split(/[,\n]/).map((s) => s.trim()).filter(Boolean).slice(0, 100)) form.append('keyterms', t.slice(0, 50))

    setStage('uploading')
    const xhr = new XMLHttpRequest()
    xhrRef.current = xhr
    xhr.open('POST', `${STT_URL}?token=${encodeURIComponent(token)}`)
    xhr.responseType = 'json'
    xhr.upload.onprogress = (e) => e.lengthComputable && setUpload(e.loaded / e.total)
    xhr.upload.onload = () => setStage('transcribing')
    xhr.onload = () => {
      xhrRef.current = null
      const body = xhr.response
      if (xhr.status >= 200 && xhr.status < 300 && body?.words) {
        const res = (body.transcripts?.[0] ?? body) as Result
        setResult(res)
        setNames(inferredNames(res.speaker_names))
        setStage('done')
        return
      }
      const detail = body?.detail
      const msg = typeof detail === 'string' ? detail : Array.isArray(detail) ? detail.map((d: { msg?: string }) => d.msg).join('; ') : detail?.message
      setError(
        xhr.status === 401 || xhr.status === 403
          ? 'The transcription session expired. Press Transcribe again.'
          : xhr.status === 413
            ? 'This file is too large. Try a shorter recording or an MP3/M4A version.'
            : msg || `Transcription failed (HTTP ${xhr.status}). Try again.`,
      )
      setStage('error')
    }
    xhr.onerror = () => {
      xhrRef.current = null
      setError('The upload was interrupted. Check your internet connection and try again.')
      setStage('error')
    }
    xhr.onabort = () => {
      xhrRef.current = null
      setStage('idle')
    }
    xhr.send(form)
  }

  const turns = useMemo(() => (result ? toTurns(result.words) : []), [result])
  const speakerIds = useMemo(() => [...new Set(turns.map((t) => t.speaker))], [turns])
  const nameOf = (id: string) => names[id] || `Speaker ${speakerIds.indexOf(id) + 1}`
  const langName = result ? LANGS[result.language_code] || result.language_code.toUpperCase() : ''
  const base = file ? safeFileName(file.name.replace(/\.[^.]+$/, ''), 'call') : 'call'

  const txt = useMemo(() => {
    if (!result) return ''
    const head = [
      `Transcript — ${file?.name ?? 'recording'}`,
      `Language: ${langName} · Duration: ${clock(result.audio_duration_secs ?? duration ?? 0)} · Speakers: ${speakerIds.length}`,
      `Made with YOLO Tools on ${new Date().toLocaleString('en-GB')}`,
      '',
    ]
    return head.concat(turns.map((t) => `[${clock(t.start)}] ${nameOf(t.speaker)}: ${t.text}`)).join('\n')
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [result, turns, names, langName])

  const srt = () =>
    toCues(result?.words ?? [])
      .map((c, i) => `${i + 1}\n${srtTime(c.start)} --> ${srtTime(c.end)}\n${speakerIds.length > 1 ? `${nameOf(c.speaker)}: ` : ''}${c.text}\n`)
      .join('\n')

  const aiPrompt = () =>
    `Below is the transcript of a client call for The YOLO Studio (a creative and digital marketing agency in Dhaka). Write the call notes in Bengali (keep brand names, numbers and technical terms in English):\n\n1. Summary in 5 lines\n2. What the client wants (requirements, goals)\n3. Budget, timeline and deadlines mentioned\n4. Decisions made\n5. Open questions / risks\n6. Action items — owner and due date\n7. A short, warm follow-up WhatsApp message to the client\n\nTranscript:\n${txt}`

  return (
    <Dialog
      overline="Yolo team · Calls · Meetings · Interviews"
      title="Call Transcript"
      onClose={() => {
        if (busy && !confirm('Transcription is still running. Close and cancel it?')) return
        xhrRef.current?.abort()
        close()
      }}
      wide
      progress={!key ? 0.1 : stage === 'done' ? 1 : stage === 'transcribing' ? 0.75 : stage === 'uploading' ? 0.3 + upload * 0.4 : file ? 0.25 : 0.15}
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
              <p className="muted">
                Upload a call, meeting or voice note. You get a transcript in the language that was spoken — Bangla, English or both — with each speaker labelled and timestamped.
              </p>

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
                    <small>MP3, M4A, WAV, OGG, AMR (WhatsApp/phone), MP4 video… up to 1 GB</small>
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
                  <input type="checkbox" checked={clean} onChange={(e) => setClean(e.target.checked)} disabled={busy} />
                  <span>
                    <b>Clean read</b>
                    <small>Drop "umm", "মানে", repeats</small>
                  </span>
                </label>
              </div>
              <label className="keyterms">
                <span className="overline">Names &amp; words to get right (optional)</span>
                <input className="input" placeholder="e.g. YOLO Studio, Dentestha, Shopify, Meta Ads — comma separated" value={keyterms} onChange={(e) => setKeyterms(e.target.value)} disabled={busy} />
              </label>

              {busy ? (
                <div className="progress big" aria-live="polite">
                  <span>
                    {stage === 'token' ? 'Starting a secure session…' : stage === 'uploading' ? `Uploading ${Math.round(upload * 100)}%` : `Transcribing… ${clock(elapsed)}`}
                    <button className="textBtn" onClick={() => xhrRef.current?.abort()}>Cancel</button>
                  </span>
                  <i>
                    <em className={stage === 'transcribing' ? 'indeterminate' : ''} style={{ width: `${stage === 'uploading' ? Math.max(3, upload * 100) : stage === 'token' ? 3 : 100}%` }} />
                  </i>
                  <small>{stage === 'transcribing' ? 'Usually a minute or two for an hour-long call. Keep this tab open.' : 'Keep this tab open.'}</small>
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
                  <span><b>{langName}</b><small>Language{result.language_probability ? ` · ${Math.round(result.language_probability * 100)}% sure` : ''}</small></span>
                  <span><b>{clock(result.audio_duration_secs ?? duration ?? 0)}</b><small>Duration</small></span>
                  <span><b>{speakerIds.length}</b><small>Speakers</small></span>
                  <span><b>{result.text.split(/\s+/).filter(Boolean).length.toLocaleString()}</b><small>Words</small></span>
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

              <div className="turns">
                {turns.map((t, i) => (
                  <div className="turn" key={i}>
                    <span className={`who s${speakerIds.indexOf(t.speaker) % 6}`}>
                      <b>{nameOf(t.speaker)}</b>
                      <time>{clock(t.start)}</time>
                    </span>
                    <p lang={result.language_code.startsWith('b') ? 'bn' : undefined}>{t.text}</p>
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
                  <Sparkles size={13} /> Tip: "Copy for AI notes" gives you a ready prompt for summary, decisions and action items in Bangla.
                </span>
              </div>
            </div>
          )}

          <p className="caption">
            Audio goes directly from your browser to ElevenLabs Scribe for transcription — it is not stored on YOLO servers, and the transcript lives only in this tab until you download it.{' '}
            <button className="textBtn" onClick={() => setKey('')}>
              <LogOut size={13} /> Forget key on this device
            </button>
          </p>
          {stage === 'done' && <span className="sr-only"><Check /> Done</span>}
        </>
      )}
    </Dialog>
  )
}

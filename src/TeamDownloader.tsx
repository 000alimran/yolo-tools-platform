import { useEffect, useRef, useState } from 'react'
import { ArrowRight, Check, ClipboardPaste, Download, Film, KeyRound, Loader2, LogOut, Music2, RotateCcw, X } from 'lucide-react'

/** Universal downloader for the YOLO team. Talks to the media API on the YOLO VPS (see media-api/). */
const API = ((import.meta.env.VITE_MEDIA_API_URL as string | undefined) || 'https://media.theyolostudio.com').replace(/\/$/, '')
const KEY_STORE = 'yolo-team-key'

type Option = { id: string; label: string; kind: 'video' | 'audio'; ext: string }
type Info = {
  platform: string
  url: string
  title: string
  uploader?: string | null
  duration?: number | null
  thumbnail?: string | null
  max_height?: number | null
  options: Option[]
}

const PLATFORM_NAMES: Record<string, string> = {
  facebook: 'Facebook', instagram: 'Instagram', tiktok: 'TikTok', youtube: 'YouTube', x: 'X / Twitter',
  reddit: 'Reddit', linkedin: 'LinkedIn', threads: 'Threads', vimeo: 'Vimeo', pinterest: 'Pinterest', other: 'Link',
}
const HOSTS: [RegExp, string][] = [
  [/(^|\.)(facebook\.com|fb\.watch|fb\.com|fb\.me)$/, 'facebook'], [/(^|\.)(instagram\.com|instagr\.am)$/, 'instagram'],
  [/(^|\.)tiktok\.com$/, 'tiktok'], [/(^|\.)(youtube\.com|youtu\.be)$/, 'youtube'], [/(^|\.)(x\.com|twitter\.com)$/, 'x'],
  [/(^|\.)(reddit\.com|redd\.it)$/, 'reddit'], [/(^|\.)linkedin\.com$/, 'linkedin'], [/(^|\.)threads\.(net|com)$/, 'threads'],
  [/(^|\.)vimeo\.com$/, 'vimeo'], [/(^|\.)(pinterest\.[a-z.]+|pin\.it)$/, 'pinterest'],
]
const guessPlatform = (link: string) => {
  try {
    const host = new URL(/^https?:\/\//i.test(link) ? link : `https://${link}`).hostname.toLowerCase()
    return HOSTS.find(([re]) => re.test(host))?.[1] ?? null
  } catch {
    return null
  }
}
const fmtDuration = (s?: number | null) => {
  if (!s) return null
  const t = Math.round(s), h = Math.floor(t / 3600), m = Math.floor((t % 3600) / 60), sec = t % 60
  return h ? `${h}:${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}` : `${m}:${String(sec).padStart(2, '0')}`
}
const readKey = () => {
  try {
    return localStorage.getItem(KEY_STORE) || ''
  } catch {
    return ''
  }
}
const writeKey = (k: string) => {
  try {
    if (k) localStorage.setItem(KEY_STORE, k)
    else localStorage.removeItem(KEY_STORE)
  } catch {}
}

class ApiError extends Error {
  constructor(public status: number, message: string) {
    super(message)
  }
}
async function call<T>(path: string, key: string, body: unknown): Promise<T> {
  let res: Response
  try {
    res = await fetch(`${API}${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Team-Key': key },
      body: JSON.stringify(body),
    })
  } catch {
    throw new ApiError(0, "Can't reach the YOLO media server. It may be offline or still being set up.")
  }
  const data = await res.json().catch(() => ({}))
  if (!res.ok) throw new ApiError(res.status, data.error || 'Something went wrong.')
  return data as T
}

export function TeamDownloader({ close }: { close: () => void }) {
  const [key, setKey] = useState(readKey)
  const [keyDraft, setKeyDraft] = useState('')
  const [link, setLink] = useState('')
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [info, setInfo] = useState<Info | null>(null)
  const [preparing, setPreparing] = useState<string | null>(null)
  const [started, setStarted] = useState<string | null>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  const platform = guessPlatform(link.trim())

  useEffect(() => {
    inputRef.current?.focus()
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && close()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [close, key])

  const lock = (message = '') => {
    writeKey('')
    setKey('')
    setInfo(null)
    setError(message)
  }

  async function fetchInfo(e?: React.FormEvent) {
    e?.preventDefault()
    if (!link.trim() || loading) return
    setLoading(true)
    setError('')
    setInfo(null)
    setStarted(null)
    try {
      setInfo(await call<Info>('/v1/info', key, { url: link.trim() }))
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) lock('That team key was not accepted. Enter it again.')
      else setError(err instanceof Error ? err.message : 'Something went wrong.')
    } finally {
      setLoading(false)
    }
  }

  async function download(option: Option) {
    if (!info) return
    setPreparing(option.id)
    setError('')
    try {
      const { path } = await call<{ path: string }>('/v1/prepare', key, { url: info.url, option: option.id, title: info.title })
      const a = document.createElement('a')
      a.href = `${API}${path}`
      a.rel = 'noopener'
      document.body.appendChild(a)
      a.click()
      a.remove()
      setStarted(option.id)
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) lock('That team key was not accepted. Enter it again.')
      else setError(err instanceof Error ? err.message : 'Something went wrong.')
    } finally {
      setPreparing(null)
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

  const videos = info?.options.filter((o) => o.kind === 'video') ?? []
  const audios = info?.options.filter((o) => o.kind === 'audio') ?? []

  return (
    <div className="modal" onMouseDown={(e) => e.target === e.currentTarget && close()}>
      <div className="dialog fb" role="dialog" aria-label="Team Downloader">
        <div className="dialogHead">
          <div>
            <p className="overline">Yolo team · Any platform · MP4 · MP3</p>
            <h2>Team Downloader</h2>
          </div>
          <button className="iconBtn" onClick={close} aria-label="Close">
            <X size={18} />
          </button>
        </div>
        <div className="meter">
          <i style={{ width: !key ? '10%' : info ? '100%' : loading ? '60%' : '30%' }} />
        </div>

        <div className="dialogBody">
          {!key ? (
            <>
              <h3>Team members only</h3>
              <p className="muted">Enter the team key once on this device. Ask Imran if you don't have it.</p>
              <form
                className="inline"
                onSubmit={(e) => {
                  e.preventDefault()
                  const k = keyDraft.trim()
                  if (!k) return
                  writeKey(k)
                  setKey(k)
                  setKeyDraft('')
                  setError('')
                }}
              >
                <label className="field">
                  <KeyRound size={17} />
                  <input
                    ref={inputRef}
                    type="password"
                    autoComplete="current-password"
                    placeholder="Team key"
                    value={keyDraft}
                    onChange={(e) => setKeyDraft(e.target.value)}
                    aria-label="Team key"
                  />
                </label>
                <button className="yolo-btn" type="submit">
                  Unlock <ArrowRight size={17} />
                </button>
              </form>
              {error && <div className="notice danger" role="alert">{error}</div>}
            </>
          ) : (
            <>
              <p className="muted">
                Facebook, Instagram, TikTok, YouTube, X, Reddit, LinkedIn, Threads, Vimeo and Pinterest. The server merges
                the best video and sound into one MP4, or makes an MP3.
              </p>
              <form className="inline" onSubmit={fetchInfo}>
                <label className="field">
                  <Film size={17} />
                  <input
                    ref={inputRef}
                    type="url"
                    inputMode="url"
                    placeholder="Paste a video, reel, post or short link…"
                    value={link}
                    onChange={(e) => setLink(e.target.value)}
                    aria-label="Video link"
                    required
                  />
                  {platform && <span className="chip">{PLATFORM_NAMES[platform]}</span>}
                  <button type="button" className="pasteBtn" onClick={paste} title="Paste from clipboard" aria-label="Paste from clipboard">
                    <ClipboardPaste size={16} />
                  </button>
                </label>
                <button className="yolo-btn" type="submit" disabled={loading}>
                  {loading ? <Loader2 className="spin" size={17} /> : <ArrowRight size={17} />}
                  {loading ? 'Fetching' : 'Get video'}
                </button>
              </form>

              {error && <div className="notice danger" role="alert">{error}</div>}

              {loading && (
                <div className="skeleton" aria-hidden="true">
                  <i />
                  <span><b /><b /></span>
                </div>
              )}

              {info && (
                <div className="fbResult">
                  <div className="fbMeta">
                    {info.thumbnail ? (
                      <img src={info.thumbnail} alt="" referrerPolicy="no-referrer" />
                    ) : (
                      <div className="thumbFallback"><Film /></div>
                    )}
                    <div>
                      <strong title={info.title}>{info.title}</strong>
                      <small>
                        {[PLATFORM_NAMES[info.platform] ?? info.platform, info.uploader, fmtDuration(info.duration)].filter(Boolean).join(' · ')}
                      </small>
                      <button
                        className="textBtn"
                        onClick={() => {
                          setInfo(null)
                          setLink('')
                          setStarted(null)
                          setTimeout(() => inputRef.current?.focus(), 0)
                        }}
                      >
                        <RotateCcw size={13} /> New link
                      </button>
                    </div>
                  </div>

                  {[['Video · MP4 with sound', videos], ['Audio only', audios]].map(([label, list]) =>
                    (list as Option[]).length ? (
                      <div className="group" key={label as string}>
                        <p className="overline">{label as string}</p>
                        <div className="rows">
                          {(list as Option[]).map((o) => (
                            <div className="row" key={o.id}>
                              <span className="rowLabel">
                                <b>{o.label}</b>
                                {o.id === 'best' && <span className="chip">Best</span>}
                                <small>{o.kind === 'video' ? 'H.264 MP4 · plays everywhere' : o.id === 'mp3' ? 'MP3 · 192 kbps' : 'Original audio track'}</small>
                              </span>
                              <span className="rowActions">
                                <button className={o.id === 'best' || o.id === 'mp3' ? 'yolo-btn' : 'yolo-btn yolo-btn--ghost'} onClick={() => download(o)} disabled={!!preparing}>
                                  {preparing === o.id ? <Loader2 className="spin" size={16} /> : o.kind === 'audio' ? <Music2 size={16} /> : <Download size={16} />}
                                  {preparing === o.id ? 'Preparing' : 'Download'}
                                </button>
                              </span>
                            </div>
                          ))}
                        </div>
                      </div>
                    ) : null,
                  )}

                  {started && (
                    <div className="notice success">
                      <Check size={18} />
                      <span>
                        <b>Started.</b> The server is fetching and merging the file — the download begins on its own. Long videos can take a minute or two.
                      </span>
                    </div>
                  )}
                </div>
              )}

              <p className="caption">
                For team work only: content we own, clients' content, or references we have permission to use.{' '}
                <button className="textBtn" onClick={() => lock()}>
                  <LogOut size={13} /> Forget key on this device
                </button>
              </p>
            </>
          )}
        </div>
      </div>
    </div>
  )
}

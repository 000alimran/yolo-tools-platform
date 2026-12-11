import { useEffect, useMemo, useRef, useState } from 'react'
import { Zip, ZipPassThrough } from 'fflate'
import { ArrowRight, AtSign, Check, ClipboardPaste, Download, Film, Images, KeyRound, Loader2, LogOut, Pin, RotateCcw, Square, X } from 'lucide-react'
import type { ToolProps } from './registry'

/**
 * Instagram Profile Downloader for the YOLO team.
 * Paste a profile link, tick the posts you want, download every picture (and video) at the largest size Instagram serves.
 * Talks to the media API on the YOLO VPS (media-api/, routes /v1/ig/*). Files stream through; nothing is stored.
 */
const API = ((import.meta.env.VITE_MEDIA_API_URL as string | undefined) || 'https://media.theyolostudio.com').replace(/\/$/, '')
const KEY_STORE = 'yolo-team-key'
const PAGE_PAUSE_MS = 2500 // between pages when loading a whole profile — stays inside the server's and Instagram's limits
const MAX_POSTS = 600
const PARALLEL = 3

type Part = { kind: 'image' | 'video'; w?: number | null; h?: number | null; file: string; thumb?: string | null }
type Post = { code: string; taken_at?: number | null; caption?: string; pinned?: boolean; parts: Part[] }
type Profile = { username: string; full_name?: string; avatar?: string | null; is_private?: boolean; posts?: number | null }
type Page = { username: string; profile: Profile | null; posts: Post[]; next_cursor: string | null; notes: string[] }

const EXT: Record<string, string> = {
  'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/heic': 'heic', 'image/avif': 'avif',
  'video/mp4': 'mp4', 'video/quicktime': 'mov', 'video/webm': 'webm',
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
const day = (t?: number | null) => (t ? new Date(t * 1000).toISOString().slice(0, 10) : 'undated')
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

class ApiError extends Error {
  constructor(public status: number, message: string) {
    super(message)
  }
}
async function loadPage(key: string, url: string, cursor?: string | null): Promise<Page> {
  let res: Response
  try {
    res = await fetch(`${API}/v1/ig/profile`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Team-Key': key },
      body: JSON.stringify({ url, cursor: cursor || undefined }),
    })
  } catch {
    throw new ApiError(0, "Can't reach the YOLO media server. It may be offline or still being updated.")
  }
  const data = await res.json().catch(() => ({}))
  if (!res.ok) throw new ApiError(res.status, res.status === 404 && !data.error ? 'The media server needs its latest update before this tool works.' : data.error || 'Something went wrong.')
  return data as Page
}
async function fetchFile(path: string): Promise<{ bytes: Uint8Array; ext: string }> {
  const res = await fetch(`${API}${path}`)
  if (!res.ok) {
    const data = await res.json().catch(() => ({}))
    throw new ApiError(res.status, data.error || 'A file could not be fetched.')
  }
  const type = (res.headers.get('content-type') || '').split(';')[0].trim().toLowerCase()
  return { bytes: new Uint8Array(await res.arrayBuffer()), ext: EXT[type] || (type.startsWith('video/') ? 'mp4' : 'jpg') }
}
function save(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = name
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 60_000)
}

export function InstagramProfile({ close }: ToolProps) {
  const [key, setKey] = useState(readKey)
  const [keyDraft, setKeyDraft] = useState('')
  const [link, setLink] = useState('')
  const [loading, setLoading] = useState(false)
  const [loadingMore, setLoadingMore] = useState<'page' | 'all' | null>(null)
  const [error, setError] = useState('')
  const [source, setSource] = useState('')
  const [profile, setProfile] = useState<Profile | null>(null)
  const [posts, setPosts] = useState<Post[]>([])
  const [cursor, setCursor] = useState<string | null>(null)
  const [notes, setNotes] = useState<string[]>([])
  const [picked, setPicked] = useState<Set<string>>(new Set())
  const [withVideos, setWithVideos] = useState(true)
  const [job, setJob] = useState<{ done: number; total: number } | null>(null)
  const [finished, setFinished] = useState<{ saved: number; failed: number } | null>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  const stopAll = useRef(false)
  const lastClicked = useRef<number | null>(null)

  useEffect(() => {
    inputRef.current?.focus()
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && close()
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('keydown', onKey)
      stopAll.current = true
    }
  }, [close, key])

  const lock = (message = '') => {
    writeKey('')
    setKey('')
    setProfile(null)
    setPosts([])
    setError(message)
  }
  const fail = (err: unknown) => {
    if (err instanceof ApiError && err.status === 401) lock('That team key was not accepted. Enter it again.')
    else setError(err instanceof Error ? err.message : 'Something went wrong.')
  }
  const reset = () => {
    stopAll.current = true
    setProfile(null)
    setPosts([])
    setCursor(null)
    setNotes([])
    setPicked(new Set())
    setFinished(null)
    setError('')
    lastClicked.current = null
  }
  const addPage = (page: Page) => {
    setPosts((old) => {
      const seen = new Set(old.map((p) => p.code))
      return [...old, ...page.posts.filter((p) => !seen.has(p.code))]
    })
    setCursor(page.next_cursor)
    if (page.notes?.length) setNotes(page.notes)
  }

  async function open(e?: React.FormEvent) {
    e?.preventDefault()
    const url = link.trim()
    if (!url || loading) return
    reset()
    setLoading(true)
    try {
      const page = await loadPage(key, url)
      setSource(url)
      setProfile(page.profile ?? { username: page.username })
      addPage(page)
    } catch (err) {
      fail(err)
    } finally {
      setLoading(false)
    }
  }

  async function more(all: boolean) {
    if (!cursor || loadingMore) return
    setLoadingMore(all ? 'all' : 'page')
    setError('')
    stopAll.current = false
    let next: string | null = cursor
    let count = posts.length
    try {
      while (next && !stopAll.current && count < MAX_POSTS) {
        const page = await loadPage(key, source, next)
        if (stopAll.current) break
        addPage(page)
        count += page.posts.length
        next = page.next_cursor
        if (!all) break
        if (next) await sleep(PAGE_PAUSE_MS)
      }
    } catch (err) {
      fail(err)
    } finally {
      setLoadingMore(null)
    }
  }

  function toggle(index: number, shift: boolean) {
    const anchor = shift ? lastClicked.current : null
    const from = anchor === null ? index : Math.min(anchor, index)
    const to = anchor === null ? index : Math.max(anchor, index)
    const turnOn = !picked.has(posts[index].code)
    const next = new Set(picked)
    for (let i = from; i <= to; i++) turnOn ? next.add(posts[i].code) : next.delete(posts[i].code)
    setPicked(next)
    setFinished(null)
    lastClicked.current = index
  }

  const files = useMemo(() => {
    const list: { path: string; base: string }[] = []
    for (const post of posts) {
      if (!picked.has(post.code)) continue
      const parts = post.parts.filter((p) => withVideos || p.kind === 'image')
      parts.forEach((part) =>
        list.push({ path: part.file, base: `${profile?.username || 'instagram'}_${day(post.taken_at)}_${post.code}${post.parts.length > 1 ? `_${post.parts.indexOf(part) + 1}` : ''}` }),
      )
    }
    return list
  }, [posts, picked, withVideos, profile])

  async function download() {
    if (!files.length || job) return
    setError('')
    setFinished(null)
    setJob({ done: 0, total: files.length })
    let failed = 0
    let lastError: unknown = null
    try {
      if (files.length === 1) {
        const { bytes, ext } = await fetchFile(files[0].path)
        save(new Blob([bytes as BlobPart]), `${files[0].base}.${ext}`)
        setFinished({ saved: 1, failed: 0 })
        return
      }
      const chunks: Uint8Array[] = []
      let zip!: Zip
      const zipped = new Promise<void>((resolve, reject) => {
        zip = new Zip((err, chunk, final) => {
          if (err) return reject(err)
          chunks.push(chunk)
          if (final) resolve()
        })
      })
      let nextIndex = 0
      let done = 0
      const worker = async () => {
        while (nextIndex < files.length) {
          const file = files[nextIndex++]
          try {
            const { bytes, ext } = await fetchFile(file.path)
            const entry = new ZipPassThrough(`${file.base}.${ext}`) // pictures and MP4s are already compressed
            zip.add(entry)
            entry.push(bytes, true)
          } catch (err) {
            failed++
            lastError = err
          }
          setJob({ done: ++done, total: files.length })
        }
      }
      await Promise.all(Array.from({ length: Math.min(PARALLEL, files.length) }, worker))
      if (failed === files.length) throw lastError
      zip.end()
      await zipped
      save(new Blob(chunks as BlobPart[], { type: 'application/zip' }), `${profile?.username || 'instagram'}_${files.length - failed}-files.zip`)
      setFinished({ saved: files.length - failed, failed })
    } catch (err) {
      fail(err)
    } finally {
      setJob(null)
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

  const allPicked = posts.length > 0 && picked.size === posts.length
  const total = profile?.posts ?? null

  return (
    <div className="modal" onMouseDown={(e) => e.target === e.currentTarget && close()}>
      <div className={`dialog fb${profile ? ' ig' : ''}`} role="dialog" aria-label="Instagram Profile Downloader">
        <div className="dialogHead">
          <div>
            <p className="overline">Yolo team · Instagram · Full-size pictures</p>
            <h2>Instagram Profile Downloader</h2>
          </div>
          <button className="iconBtn" onClick={close} aria-label="Close">
            <X size={18} />
          </button>
        </div>
        <div className="meter">
          <i style={{ width: !key ? '10%' : job ? `${Math.max(6, (job.done / job.total) * 100)}%` : profile ? '100%' : loading ? '60%' : '30%' }} />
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
                  <input ref={inputRef} type="password" autoComplete="current-password" placeholder="Team key" value={keyDraft} onChange={(e) => setKeyDraft(e.target.value)} aria-label="Team key" />
                </label>
                <button className="yolo-btn" type="submit">
                  Unlock <ArrowRight size={17} />
                </button>
              </form>
              {error && <div className="notice danger" role="alert">{error}</div>}
            </>
          ) : (
            <>
              {!profile && (
                <p className="muted">Paste a profile link, tick the posts you want, and download every picture at the largest size Instagram keeps — carousels included.</p>
              )}
              <form className="inline" onSubmit={open}>
                <label className="field">
                  <AtSign size={17} />
                  <input
                    ref={inputRef}
                    type="text"
                    inputMode="url"
                    autoCapitalize="none"
                    autoCorrect="off"
                    spellCheck={false}
                    placeholder="instagram.com/username or @username"
                    value={link}
                    onChange={(e) => setLink(e.target.value)}
                    aria-label="Instagram profile link"
                    required
                  />
                  <button type="button" className="pasteBtn" onClick={paste} title="Paste from clipboard" aria-label="Paste from clipboard">
                    <ClipboardPaste size={16} />
                  </button>
                </label>
                <button className="yolo-btn" type="submit" disabled={loading || !!job}>
                  {loading ? <Loader2 className="spin" size={17} /> : <ArrowRight size={17} />}
                  {loading ? 'Opening' : 'Open profile'}
                </button>
              </form>

              {error && <div className="notice danger" role="alert">{error}</div>}

              {loading && (
                <div className="skeleton" aria-hidden="true">
                  <i />
                  <span><b /><b /></span>
                </div>
              )}

              {profile && (
                <div className="fbResult">
                  <div className="fbMeta igMeta">
                    {profile.avatar ? <img src={`${API}${profile.avatar}`} alt="" /> : <div className="thumbFallback"><AtSign /></div>}
                    <div>
                      <strong>{profile.full_name || `@${profile.username}`}</strong>
                      <small>
                        {[`@${profile.username}`, total != null ? `${total.toLocaleString()} posts` : null, `${posts.length} loaded`].filter(Boolean).join(' · ')}
                      </small>
                      <button
                        className="textBtn"
                        onClick={() => {
                          reset()
                          setLink('')
                          setTimeout(() => inputRef.current?.focus(), 0)
                        }}
                      >
                        <RotateCcw size={13} /> New profile
                      </button>
                    </div>
                  </div>

                  {notes.map((n) => (
                    <div className="notice" key={n}>{n}</div>
                  ))}

                  {posts.length > 0 && (
                    <>
                      <div className="igBar">
                        <button className="textBtn" onClick={() => { setFinished(null); setPicked(allPicked ? new Set() : new Set(posts.map((p) => p.code))) }}>
                          {allPicked ? <Square size={13} /> : <Check size={13} />} {allPicked ? 'Clear selection' : `Select all ${posts.length} loaded`}
                        </button>
                        <label className="igCheck">
                          <input type="checkbox" checked={withVideos} onChange={(e) => setWithVideos(e.target.checked)} /> Include videos
                        </label>
                      </div>

                      <div className="igGrid">
                        {posts.map((post, i) => {
                          const on = picked.has(post.code)
                          const cover = post.parts[0]
                          const big = cover.w && cover.h ? `${cover.w}×${cover.h}` : ''
                          return (
                            <button
                              key={post.code}
                              type="button"
                              className={`igTile${on ? ' on' : ''}`}
                              aria-pressed={on}
                              title={[day(post.taken_at), big, post.caption].filter(Boolean).join(' · ')}
                              onClick={(e) => toggle(i, e.shiftKey)}
                            >
                              {cover.thumb ? <img src={`${API}${cover.thumb}`} alt={post.caption ? post.caption.slice(0, 80) : `Post from ${day(post.taken_at)}`} loading="lazy" /> : <Images />}
                              <span className="igTick">{on && <Check size={14} strokeWidth={3} />}</span>
                              <span className="igTags">
                                {post.pinned && <i><Pin size={11} /></i>}
                                {post.parts.length > 1 && <i><Images size={11} /> {post.parts.length}</i>}
                                {post.parts.some((p) => p.kind === 'video') && <i><Film size={11} /></i>}
                              </span>
                            </button>
                          )
                        })}
                      </div>

                      {cursor && (
                        <div className="igMore">
                          {loadingMore === 'all' ? (
                            <button className="yolo-btn yolo-btn--ghost" onClick={() => (stopAll.current = true)}>
                              <Loader2 className="spin" size={16} /> Loading… stop here
                            </button>
                          ) : (
                            <>
                              <button className="yolo-btn yolo-btn--ghost" onClick={() => more(false)} disabled={!!loadingMore}>
                                {loadingMore === 'page' ? <Loader2 className="spin" size={16} /> : null} Load more
                              </button>
                              <button className="textBtn" onClick={() => more(true)} disabled={!!loadingMore}>
                                Load the whole profile{total && total > MAX_POSTS ? ` (first ${MAX_POSTS})` : ''}
                              </button>
                            </>
                          )}
                        </div>
                      )}

                      <div className="igAction">
                        <span>
                          <b>{picked.size ? `${picked.size} post${picked.size > 1 ? 's' : ''} · ${files.length} file${files.length === 1 ? '' : 's'}` : 'Nothing selected yet'}</b>
                          <small>{picked.size ? (files.length > 1 ? 'Saved as one ZIP, original files untouched' : 'Saved as the original file') : 'Click posts to select them. Shift-click selects a range.'}</small>
                        </span>
                        <button className="yolo-btn" onClick={download} disabled={!files.length || !!job}>
                          {job ? <Loader2 className="spin" size={16} /> : <Download size={16} />}
                          {job ? `Fetching ${job.done}/${job.total}` : 'Download full size'}
                        </button>
                      </div>
                    </>
                  )}

                  {finished && (
                    <div className={`notice ${finished.failed ? '' : 'success'}`}>
                      <Check size={18} />
                      <span>
                        <b>{finished.saved} file{finished.saved === 1 ? '' : 's'} saved.</b>{' '}
                        {finished.failed ? `${finished.failed} could not be fetched — open the profile again and retry those.` : 'Check your Downloads folder.'}
                      </span>
                    </div>
                  )}
                </div>
              )}

              <p className="caption">
                For team work only: our own accounts, clients' accounts, or references we have permission to use. Picture links stop working about two hours after a profile is opened — open it again if a download fails.{' '}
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

/** Shared building blocks for every tool: dialog shell, team key, lead form, copy/download helpers. */
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { ArrowRight, Check, Copy, KeyRound, Loader2, X } from 'lucide-react'

// ---------------------------------------------------------------- dialog

export function Dialog({
  overline,
  title,
  onClose,
  wide,
  progress,
  locked,
  children,
}: {
  overline: string
  title: string
  onClose: () => void
  wide?: boolean
  progress?: number
  locked?: boolean
  children: ReactNode
}) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && !locked && onClose()
    window.addEventListener('keydown', onKey)
    const prev = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => {
      window.removeEventListener('keydown', onKey)
      document.body.style.overflow = prev
    }
  }, [onClose, locked])
  return (
    <div className="modal" onMouseDown={(e) => e.target === e.currentTarget && !locked && onClose()}>
      <div className={`dialog${wide ? ' wide' : ''}`} role="dialog" aria-label={title}>
        <div className="dialogHead">
          <div>
            <p className="overline">{overline}</p>
            <h2>{title}</h2>
          </div>
          <button className="iconBtn" onClick={onClose} aria-label="Close">
            <X size={18} />
          </button>
        </div>
        <div className="meter">
          <i style={{ width: `${Math.round((progress ?? 0.2) * 100)}%` }} />
        </div>
        <div className="dialogBody">{children}</div>
      </div>
    </div>
  )
}

// ---------------------------------------------------------------- team key (shared by every team tool)

const KEY_STORE = 'yolo-team-key'
export function useTeamKey(): [string, (k: string) => void] {
  const [key, setKey] = useState(() => {
    try {
      return localStorage.getItem(KEY_STORE) || ''
    } catch {
      return ''
    }
  })
  const save = (k: string) => {
    try {
      if (k) localStorage.setItem(KEY_STORE, k)
      else localStorage.removeItem(KEY_STORE)
    } catch {}
    setKey(k)
  }
  return [key, save]
}

export function TeamGate({ onUnlock, error }: { onUnlock: (key: string) => void; error?: string }) {
  const [draft, setDraft] = useState('')
  const ref = useRef<HTMLInputElement>(null)
  useEffect(() => ref.current?.focus(), [])
  return (
    <>
      <h3>Team members only</h3>
      <p className="muted">Enter the YOLO team key once on this device. Ask Imran if you don't have it.</p>
      <form
        className="inline"
        onSubmit={(e) => {
          e.preventDefault()
          if (draft.trim()) onUnlock(draft.trim())
        }}
      >
        <label className="field">
          <KeyRound size={17} />
          <input ref={ref} type="password" autoComplete="current-password" placeholder="Team key" value={draft} onChange={(e) => setDraft(e.target.value)} aria-label="Team key" />
        </label>
        <button className="yolo-btn" type="submit">
          Unlock <ArrowRight size={17} />
        </button>
      </form>
      {error && <div className="notice danger" role="alert">{error}</div>}
    </>
  )
}

// ---------------------------------------------------------------- lead form → /api/lead → GoHighLevel

export function LeadForm({
  tool,
  title,
  text,
  button = 'Send it to me',
  summary,
  data,
}: {
  tool: string
  title: string
  text: string
  button?: string
  summary?: string
  data?: unknown
}) {
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [phone, setPhone] = useState('')
  const [trap, setTrap] = useState('')
  const [state, setState] = useState<'idle' | 'sending' | 'sent' | 'error'>('idle')
  const [error, setError] = useState('')

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    setState('sending')
    setError('')
    try {
      const r = await fetch('/api/lead', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ name, email, phone, tool, summary, data, website: trap }),
      })
      const d = await r.json().catch(() => ({}))
      if (!r.ok) throw new Error(d.error || 'Could not send. Try again.')
      setState('sent')
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not send. Try again.')
      setState('error')
    }
  }

  if (state === 'sent')
    return (
      <div className="notice success">
        <Check size={18} />
        <span>
          <b>Got it.</b> Someone from The YOLO Studio will get back to you within one working day.
        </span>
      </div>
    )
  return (
    <form className="leadCard" onSubmit={submit}>
      <div>
        <p className="kicker">The YOLO Studio</p>
        <h4>{title}</h4>
        <p className="muted">{text}</p>
      </div>
      <div className="leadFields">
        <input className="input" placeholder="Your name" value={name} onChange={(e) => setName(e.target.value)} aria-label="Your name" />
        <input className="input" type="email" required placeholder="Email" value={email} onChange={(e) => setEmail(e.target.value)} aria-label="Email" />
        <input className="input" type="tel" placeholder="Phone / WhatsApp (optional)" value={phone} onChange={(e) => setPhone(e.target.value)} aria-label="Phone" />
        <input className="hp" tabIndex={-1} autoComplete="off" value={trap} onChange={(e) => setTrap(e.target.value)} aria-hidden="true" />
        <button className="yolo-btn" disabled={state === 'sending'}>
          {state === 'sending' ? <Loader2 className="spin" size={16} /> : null} {button}
        </button>
      </div>
      {error && <div className="notice danger" role="alert">{error}</div>}
    </form>
  )
}

// ---------------------------------------------------------------- small helpers

export function useCopy(): [string | null, (text: string, id?: string) => void] {
  const [copied, setCopied] = useState<string | null>(null)
  const copy = (text: string, id = 'default') => {
    const done = () => {
      setCopied(id)
      setTimeout(() => setCopied((c) => (c === id ? null : c)), 1600)
    }
    navigator.clipboard?.writeText(text).then(done, () => {
      const ta = document.createElement('textarea')
      ta.value = text
      document.body.appendChild(ta)
      ta.select()
      document.execCommand('copy')
      ta.remove()
      done()
    })
  }
  return [copied, copy]
}

export function CopyButton({ text, label = 'Copy', id, copied, copy, ghost = true }: { text: string; label?: string; id: string; copied: string | null; copy: (t: string, id?: string) => void; ghost?: boolean }) {
  return (
    <button type="button" className={ghost ? 'yolo-btn yolo-btn--ghost' : 'yolo-btn'} onClick={() => copy(text, id)}>
      {copied === id ? <Check size={16} /> : <Copy size={16} />} {copied === id ? 'Copied' : label}
    </button>
  )
}

export function downloadBlob(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = name
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 60_000)
}

export const bdt = (n: number) => `৳${Math.round(n).toLocaleString('en-IN')}`
export const safeFileName = (t: string, fallback = 'yolo') =>
  t.replace(/[\\/:*?"<>|\u0000-\u001f#%&{}$!'@+`=]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80) || fallback

// ---------------------------------------------------------------- number field (calculators)

export function NumField({
  label,
  hint,
  unit,
  step,
  value,
  onChange,
}: {
  label: string
  hint: string
  unit: '৳' | '%' | '#' | 'kg'
  step?: number
  value: number
  onChange: (v: number) => void
}) {
  return (
    <label className="numField">
      <span>
        <b>{label}</b>
        <small>{hint}</small>
      </span>
      <span className="numBox">
        {unit === '৳' && <i>৳</i>}
        <input type="number" inputMode="decimal" min={0} step={step ?? 1} value={value} onChange={(e) => onChange(Math.max(0, Number(e.target.value) || 0))} aria-label={label} />
        {(unit === '%' || unit === 'kg') && <i>{unit}</i>}
      </span>
    </label>
  )
}

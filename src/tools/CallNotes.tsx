import { useState } from 'react'
import { Download, Loader2, Sparkles } from 'lucide-react'
import { CopyButton, downloadBlob, useCopy } from '../ui'

/**
 * AI Call Notes — turns a transcript into Bangla call notes via /api/call-notes (Groq free tier).
 * Long calls are sent in parts with pauses so they stay inside the free per-minute limit, then merged.
 */

export type Notes = {
  summary: string
  client_needs: string[]
  budget_timeline: string[]
  decisions: string[]
  open_questions: string[]
  action_items: { task: string; owner?: string; due?: string }[]
  follow_up_message: string
}

const PART_CHARS = 9000
const PAUSE_SECONDS = 62

const SECTIONS: [keyof Notes, string][] = [
  ['client_needs', 'ক্লায়েন্ট যা চান'],
  ['budget_timeline', 'বাজেট ও সময়সীমা'],
  ['decisions', 'সিদ্ধান্ত'],
  ['open_questions', 'খোলা প্রশ্ন ও ঝুঁকি'],
]

function splitParts(text: string) {
  const lines = text.split('\n')
  const parts: string[] = []
  let cur = ''
  for (const l of lines) {
    if (cur && cur.length + l.length > PART_CHARS) {
      parts.push(cur)
      cur = ''
    }
    cur += (cur ? '\n' : '') + l
  }
  if (cur.trim()) parts.push(cur)
  return parts
}

export function notesToText(n: Notes) {
  const list = (xs: string[]) => (xs?.length ? xs.map((x) => `• ${x}`).join('\n') : '—')
  return [
    `সারাংশ\n${n.summary}`,
    ...SECTIONS.map(([k, label]) => `${label}\n${list(n[k] as string[])}`),
    `করণীয়\n${n.action_items?.length ? n.action_items.map((a) => `• ${a.task}${a.owner ? ` — ${a.owner}` : ''}${a.due ? ` (${a.due})` : ''}`).join('\n') : '—'}`,
    `ফলো-আপ মেসেজ\n${n.follow_up_message}`,
  ].join('\n\n')
}

export function CallNotes({ teamKey, transcript, title, onBadKey }: { teamKey: string; transcript: string; title: string; onBadKey: () => void }) {
  const [notes, setNotes] = useState<Notes | null>(null)
  const [status, setStatus] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [copied, copy] = useCopy()

  const sleep = async (secs: number, label: string) => {
    for (let s = secs; s > 0; s--) {
      setStatus(`${label} — ${s}s`)
      await new Promise((r) => setTimeout(r, 1000))
    }
  }

  async function call(body: object, label: string): Promise<Notes> {
    for (let attempt = 0; attempt < 4; attempt++) {
      setStatus(label)
      const r = await fetch('/api/call-notes', { method: 'POST', headers: { 'content-type': 'application/json', 'X-Team-Key': teamKey }, body: JSON.stringify(body) })
      const d = await r.json().catch(() => ({}))
      if (r.status === 401) {
        onBadKey()
        throw new Error('Team key not accepted.')
      }
      if (r.status === 429) {
        await sleep(Math.min(Number(d.retry_after) || 60, 90), 'Waiting for the free AI limit')
        continue
      }
      if (!r.ok) throw new Error(d.error || 'AI notes failed.')
      return d.notes as Notes
    }
    throw new Error('The free AI limit is busy. Try again in a few minutes.')
  }

  async function run() {
    setBusy(true)
    setError('')
    try {
      const parts = splitParts(transcript)
      if (parts.length === 1) {
        setNotes(await call({ mode: 'single', text: parts[0] }, 'Writing notes'))
      } else {
        const partial: Notes[] = []
        for (let i = 0; i < parts.length; i++) {
          if (i > 0) await sleep(PAUSE_SECONDS, `Part ${i} done · pausing for the free limit`)
          partial.push(await call({ mode: 'part', text: parts[i], part: i + 1, parts: parts.length }, `Reading part ${i + 1} of ${parts.length}`))
        }
        await sleep(PAUSE_SECONDS, 'All parts read · pausing before combining')
        setNotes(await call({ mode: 'combine', text: JSON.stringify(partial) }, 'Combining into final notes'))
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'AI notes failed.')
    } finally {
      setBusy(false)
      setStatus('')
    }
  }

  if (!notes)
    return (
      <div className="notesCta">
        <div>
          <b><Sparkles size={15} /> AI call notes</b>
          <small>Summary, client needs, budget, decisions, action items and a follow-up WhatsApp message — in Bangla. Free.</small>
        </div>
        <button className="yolo-btn" onClick={run} disabled={busy}>
          {busy ? <Loader2 className="spin" size={16} /> : <Sparkles size={16} />} {busy ? status || 'Working' : 'Make notes'}
        </button>
        {busy && splitParts(transcript).length > 1 && <small className="muted">Long call: done in parts with short pauses to stay free. Keep this tab open.</small>}
        {error && <div className="notice danger" role="alert">{error}</div>}
      </div>
    )

  const text = notesToText(notes)
  return (
    <div className="notesBox" lang="bn">
      <div className="notesHead">
        <b><Sparkles size={15} /> AI call notes</b>
        <span className="tActions">
          <CopyButton text={text} label="Copy notes" id="notes" copied={copied} copy={copy} />
          <button className="yolo-btn yolo-btn--ghost" onClick={() => downloadBlob(new Blob([`${title}\n\n${text}`], { type: 'text/plain;charset=utf-8' }), `${title} notes.txt`)}>
            <Download size={16} /> TXT
          </button>
        </span>
      </div>
      <div className="notesGrid">
        <section className="wideSec">
          <p className="overline">সারাংশ</p>
          <p>{notes.summary}</p>
        </section>
        {SECTIONS.map(([k, label]) =>
          (notes[k] as string[])?.length ? (
            <section key={k}>
              <p className="overline">{label}</p>
              <ul>{(notes[k] as string[]).map((x, i) => <li key={i}>{x}</li>)}</ul>
            </section>
          ) : null,
        )}
        {notes.action_items?.length > 0 && (
          <section className="wideSec">
            <p className="overline">করণীয়</p>
            <table className="yolo-table">
              <tbody>
                {notes.action_items.map((a, i) => (
                  <tr key={i}><td>{a.task}</td><td>{a.owner}</td><td className="num">{a.due}</td></tr>
                ))}
              </tbody>
            </table>
          </section>
        )}
        {notes.follow_up_message && (
          <section className="wideSec followUp">
            <p className="overline">ফলো-আপ মেসেজ</p>
            <p>{notes.follow_up_message}</p>
            <CopyButton text={notes.follow_up_message} label="Copy message" id="fu" copied={copied} copy={copy} ghost={false} />
          </section>
        )}
      </div>
      <p className="caption">AI can miss or mishear things — check amounts and dates against the transcript before sending.</p>
    </div>
  )
}

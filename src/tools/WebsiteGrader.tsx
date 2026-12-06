import { useEffect, useState } from 'react'
import { ArrowRight, Check, CircleAlert, Globe, Loader2, RotateCcw, TriangleAlert } from 'lucide-react'
import { Dialog, LeadForm } from '../ui'

/** Website Grader — speed, SEO, mobile, trust and marketing readiness in one score. Backed by /api/grade. */

type Status = 'pass' | 'warn' | 'fail'
type Check = { id: string; category: string; label: string; status: Status; detail: string; fix?: string }
type Report = {
  url: string
  host: string
  title: string
  overall: number
  categories: { id: string; score: number; issues: number }[]
  pagespeed: { score: number; lcp: number | null; cls: number | null } | null
  checks: Check[]
}
const CAT_NAMES: Record<string, string> = { performance: 'Speed', seo: 'SEO', mobile: 'Mobile', trust: 'Trust & security', marketing: 'Marketing readiness' }
const STAGES = ['Loading the page…', 'Running Google PageSpeed on a phone…', 'Checking SEO basics…', 'Checking trust & security…', 'Looking for analytics, Pixel and lead capture…', 'Adding it all up…']
const grade = (n: number) => (n >= 90 ? 'Excellent' : n >= 75 ? 'Good' : n >= 55 ? 'Needs work' : 'Poor')
const tone = (n: number) => (n >= 75 ? 'good' : n >= 55 ? 'ok' : 'bad')

function Ring({ value }: { value: number }) {
  const r = 52, c = 2 * Math.PI * r
  return (
    <svg className={`ring ${tone(value)}`} viewBox="0 0 120 120" aria-label={`Score ${value} out of 100`}>
      <circle cx="60" cy="60" r={r} className="track" />
      <circle cx="60" cy="60" r={r} className="bar" strokeDasharray={c} strokeDashoffset={c * (1 - value / 100)} />
      <text x="60" y="58" textAnchor="middle" className="num">{value}</text>
      <text x="60" y="80" textAnchor="middle" className="of">/ 100</text>
    </svg>
  )
}

export function WebsiteGrader({ close }: { close: () => void }) {
  const [url, setUrl] = useState('')
  const [loading, setLoading] = useState(false)
  const [stage, setStage] = useState(0)
  const [error, setError] = useState('')
  const [report, setReport] = useState<Report | null>(null)
  const [showPassed, setShowPassed] = useState(false)

  useEffect(() => {
    if (!loading) return
    setStage(0)
    const t = setInterval(() => setStage((s) => Math.min(s + 1, STAGES.length - 1)), 4500)
    return () => clearInterval(t)
  }, [loading])

  async function run(e?: React.FormEvent) {
    e?.preventDefault()
    if (!url.trim() || loading) return
    setLoading(true)
    setError('')
    setReport(null)
    try {
      const r = await fetch(`/api/grade?url=${encodeURIComponent(url.trim())}`)
      const d = await r.json().catch(() => ({ error: 'Unexpected response. Try again.' }))
      if (!r.ok) throw new Error(d.error || 'Could not check this website.')
      setReport(d)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not check this website.')
    } finally {
      setLoading(false)
    }
  }

  const fails = report?.checks.filter((c) => c.status === 'fail') ?? []
  const warns = report?.checks.filter((c) => c.status === 'warn') ?? []
  const passes = report?.checks.filter((c) => c.status === 'pass') ?? []

  const Item = ({ c }: { c: Check }) => (
    <div className={`chk ${c.status}`}>
      <span className="ico">{c.status === 'pass' ? <Check size={15} /> : c.status === 'warn' ? <TriangleAlert size={15} /> : <CircleAlert size={15} />}</span>
      <div>
        <b>{c.label}</b>
        <small>{c.detail}</small>
        {c.fix && <p className="fix">→ {c.fix}</p>}
      </div>
      <span className="tag">{CAT_NAMES[c.category]}</span>
    </div>
  )

  return (
    <Dialog overline="Free tool · Speed · SEO · Marketing" title="Website Grader" onClose={close} wide progress={report ? 1 : loading ? 0.3 + stage * 0.1 : 0.2}>
      {!report && (
        <>
          <p className="muted">Enter any website. In about 30 seconds you get a score for speed, SEO, mobile, trust and marketing readiness — and exactly what to fix first.</p>
          <form className="inline" onSubmit={run}>
            <label className="field">
              <Globe size={17} />
              <input type="text" inputMode="url" placeholder="yourwebsite.com" value={url} onChange={(e) => setUrl(e.target.value)} aria-label="Website address" autoFocus />
            </label>
            <button className="yolo-btn" disabled={loading}>
              {loading ? <Loader2 className="spin" size={17} /> : <ArrowRight size={17} />} {loading ? 'Checking' : 'Grade my site'}
            </button>
          </form>
          {loading && (
            <div className="stageList" aria-live="polite">
              {STAGES.map((s, i) => (
                <span key={s} className={i < stage ? 'done' : i === stage ? 'now' : ''}>
                  {i < stage ? <Check size={14} /> : i === stage ? <Loader2 className="spin" size={14} /> : <i />} {s}
                </span>
              ))}
            </div>
          )}
          {error && <div className="notice danger" role="alert">{error}</div>}
        </>
      )}

      {report && (
        <div className="report">
          <div className="scoreHead">
            <Ring value={report.overall} />
            <div>
              <p className="overline">{report.host}</p>
              <h3>{grade(report.overall)} — {fails.length ? `${fails.length} thing${fails.length > 1 ? 's' : ''} to fix first` : 'no critical issues'}</h3>
              <p className="muted">{report.title || report.url}</p>
              <button className="textBtn" onClick={() => setReport(null)}><RotateCcw size={13} /> Check another site</button>
            </div>
          </div>

          <div className="cats">
            {report.categories.map((c) => (
              <div key={c.id} className={`cat ${tone(c.score)}`}>
                <span><b>{CAT_NAMES[c.id]}</b><em>{c.score}</em></span>
                <i><u style={{ width: `${c.score}%` }} /></i>
                <small>{c.issues ? `${c.issues} issue${c.issues > 1 ? 's' : ''}` : 'All good'}</small>
              </div>
            ))}
          </div>
          {!report.pagespeed && <p className="caption">Google PageSpeed didn't answer this time, so speed uses a basic server check. Run it again in a minute for the full mobile speed test.</p>}

          {fails.length > 0 && (
            <div className="group">
              <p className="overline">Fix first</p>
              {fails.map((c) => <Item key={c.id} c={c} />)}
            </div>
          )}
          {warns.length > 0 && (
            <div className="group">
              <p className="overline">Worth improving</p>
              {warns.map((c) => <Item key={c.id} c={c} />)}
            </div>
          )}
          {passes.length > 0 && (
            <div className="group">
              <button className="textBtn" onClick={() => setShowPassed((v) => !v)}>
                {showPassed ? 'Hide' : 'Show'} {passes.length} passed checks
              </button>
              {showPassed && passes.map((c) => <Item key={c.id} c={c} />)}
            </div>
          )}

          <LeadForm
            tool="website-grader"
            title="Want a free fix plan for this site?"
            text="A YOLO web specialist will review this report and send you a prioritised fix list with time and cost — free, no obligation."
            button="Send me the fix plan"
            summary={`${report.host}: ${report.overall}/100 · ` + report.categories.map((c) => `${CAT_NAMES[c.id]} ${c.score}`).join(', ') + ` · top issues: ${fails.slice(0, 4).map((f) => f.label).join('; ')}`}
            data={{ url: report.url, overall: report.overall, categories: report.categories, failed: fails.map((f) => f.id), warned: warns.map((w) => w.id) }}
          />
        </div>
      )}
    </Dialog>
  )
}

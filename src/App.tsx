import { useEffect, useMemo, useState } from 'react'
import { ArrowRight, Check, ChevronLeft, Download, Code2, Globe2, HeartPulse, Link2, Mail, Moon, Sun, Target, Users, X } from 'lucide-react'
import { FacebookDownloader } from './FacebookDownloader'
import { TeamDownloader } from './TeamDownloader'

type ToolId = 'website-cost-calculator' | 'facebook-downloader' | 'team-downloader'
type Tool = {
  title: string
  description: string
  category: string
  icon: typeof Globe2
  id?: ToolId
  cta?: string
  status: 'live' | 'soon' | 'team'
}

const tools: Tool[] = [
  {
    title: 'Facebook Video Downloader',
    description: 'Paste a public video or reel link. Save it as an HD MP4, or pull just the sound as MP3.',
    category: 'Content & media',
    icon: Download,
    id: 'facebook-downloader',
    cta: 'Open downloader',
    status: 'live',
  },
  {
    title: 'Website Cost Calculator',
    description: 'A realistic investment range, timeline and the right technology for your next website.',
    category: 'Web & product',
    icon: Globe2,
    id: 'website-cost-calculator',
    cta: 'Open calculator',
    status: 'live',
  },
  {
    title: 'Team Downloader',
    description: 'Facebook, Instagram, TikTok, YouTube, X, Reddit and more — merged HD MP4 or MP3, for the YOLO team.',
    category: 'Internal · Team only',
    icon: Users,
    id: 'team-downloader',
    cta: 'Open with team key',
    status: 'team',
  },
  {
    title: 'Brand Health Score',
    description: 'Measure clarity, consistency, trust and growth readiness across your brand.',
    category: 'Brand strategy',
    icon: Target,
    status: 'soon',
  },
  {
    title: 'Doctor Digital Presence Score',
    description: 'Find the gaps costing your practice patient trust, visibility and appointments.',
    category: 'Healthcare growth',
    icon: HeartPulse,
    status: 'soon',
  },
]

const formats = [
  { id: 'business', label: 'Business website', base: 65000, desc: 'A polished company or service website' },
  { id: 'ecommerce', label: 'E-commerce store', base: 105000, desc: 'Products, payments and order management' },
  { id: 'platform', label: 'Web platform', base: 175000, desc: 'Accounts, dashboards and custom workflows' },
]
const featurePrices: Record<string, number> = { cms: 18000, booking: 24000, payment: 28000, multilingual: 22000, automation: 35000 }
const featureLabels: Record<string, string> = {
  cms: 'Easy content management',
  booking: 'Booking or appointments',
  payment: 'Online payment',
  multilingual: 'Multiple languages',
  automation: 'CRM & automation',
}

const REPO = 'https://github.com/000alimran/yolo-tools-platform'
const toolFromHash = (): ToolId | null => {
  const h = window.location.hash.slice(1)
  return h === 'website-cost-calculator' || h === 'facebook-downloader' || h === 'team-downloader' ? h : null
}

type Theme = 'light' | 'dark'
function useTheme(): [Theme, () => void] {
  const initial = (): Theme => {
    try {
      const saved = localStorage.getItem('yolo-theme')
      if (saved === 'light' || saved === 'dark') return saved
    } catch {}
    return 'dark'
  }
  const [theme, setTheme] = useState<Theme>(initial)
  useEffect(() => {
    document.documentElement.dataset.theme = theme
    try {
      localStorage.setItem('yolo-theme', theme)
    } catch {}
  }, [theme])
  return [theme, () => setTheme((t) => (t === 'dark' ? 'light' : 'dark'))]
}

const LOGO = 'https://theyolostudio.com/brand/yolo-studio-logo.webp'

function Mark() {
  const [broken, setBroken] = useState(false)
  return (
    <a className="mark" href="#" aria-label="YOLO Tools home">
      {broken ? (
        <span className="badge" aria-hidden="true">Y</span>
      ) : (
        <img className="logo" src={LOGO} alt="" width={28} height={28} onError={() => setBroken(true)} />
      )}
      <span className="markText">
        The YOLO Studio <span className="markSep">/</span> <em>Tools</em>
      </span>
    </a>
  )
}

function ThemeSwitch({ theme, toggle }: { theme: Theme; toggle: () => void }) {
  return (
    <button className="themeSwitch" onClick={toggle} aria-label={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}>
      <span className={theme === 'dark' ? 'on' : ''}><Moon size={14} /></span>
      <span className={theme === 'light' ? 'on' : ''}><Sun size={14} /></span>
    </button>
  )
}

export function App() {
  const [theme, toggleTheme] = useTheme()
  const [active, setActive] = useState<ToolId | null>(toolFromHash)
  const [quickLink, setQuickLink] = useState('')
  const [handoff, setHandoff] = useState('')

  useEffect(() => {
    const onHash = () => setActive(toolFromHash())
    window.addEventListener('hashchange', onHash)
    return () => window.removeEventListener('hashchange', onHash)
  }, [])

  const open = (id: ToolId) => {
    window.history.replaceState(null, '', `#${id}`)
    setActive(id)
  }
  const closeTool = () => {
    window.history.replaceState(null, '', window.location.pathname + window.location.search)
    setActive(null)
    setHandoff('')
  }

  return (
    <>
      <div className="backdrop" aria-hidden="true" />
      <header className="siteHeader">
        <div className="headerInner">
          <Mark />
          <nav>
            <a href="#tools">Tools</a>
            <a href="#how">How it works</a>
            <a href="https://theyolostudio.com">Studio</a>
          </nav>
          <div className="headerActions">
            <a className="iconBtn" href={REPO} aria-label="Source code on GitHub">
              <Code2 size={17} />
            </a>
            <ThemeSwitch theme={theme} toggle={toggleTheme} />
          </div>
        </div>
      </header>

      <main>
        <section className="hero wrap">
          <span className="pill"><i /> Free tools by The YOLO Studio</span>
          <h1>
            Small tools for <em>faster</em> content and <em>clearer</em> decisions.
          </h1>
          <p className="lead">Built for our own team first, and free for anyone who needs them. No sign-up, nothing stored, open source.</p>
          <div className="heroActions">
            <button className="yolo-btn" onClick={() => open('facebook-downloader')}>
              Download a Facebook video
            </button>
            <a className="yolo-btn yolo-btn--ghost" href="#tools">
              See all tools
            </a>
          </div>

          <form
            className="quick"
            onSubmit={(e) => {
              e.preventDefault()
              if (!quickLink.trim()) return
              setHandoff(quickLink.trim())
              open('facebook-downloader')
            }}
          >
            <label className="field">
              <Link2 size={17} />
              <input
                type="url"
                inputMode="url"
                placeholder="Paste a Facebook video or reel link…"
                value={quickLink}
                onChange={(e) => setQuickLink(e.target.value)}
                aria-label="Facebook video link"
              />
            </label>
            <button className="yolo-btn" type="submit">
              Get video <ArrowRight size={16} />
            </button>
          </form>
          <ul className="ticks">
            <li><Check size={14} /> HD &amp; SD MP4</li>
            <li><Check size={14} /> MP3 in your browser</li>
            <li><Check size={14} /> Nothing stored</li>
          </ul>
        </section>

        <section className="section wrap" id="tools">
          <div className="sectionHead">
            <p className="overline">The toolkit</p>
            <h2>One question, <em>one tool.</em></h2>
            <p>Each tool answers a single job well and gets out of the way.</p>
          </div>
          <div className="toolGrid">
            {tools.map((tool) => {
              const Icon = tool.icon
              return (
                <article className={`card tool ${tool.status}`} key={tool.title}>
                  <div className="toolTop">
                    <span className="toolIcon"><Icon size={20} /></span>
                    {tool.status === 'live' ? <span className="chip live"><i /> Live</span> : tool.status === 'team' ? <span className="chip team"><i /> Team only</span> : <span className="chip">Coming soon</span>}
                  </div>
                  <p className="kicker">{tool.category}</p>
                  <h3>{tool.title}</h3>
                  <p className="muted">{tool.description}</p>
                  {tool.id && (
                    <button className="yolo-btn yolo-btn--ghost toolCta" onClick={() => open(tool.id!)}>
                      {tool.cta} <ArrowRight size={17} />
                    </button>
                  )}
                </article>
              )
            })}
          </div>
        </section>

        <section className="section wrap" id="how">
          <div className="sectionHead">
            <p className="overline">How it works</p>
            <h2>From question to <em>next step.</em></h2>
          </div>
          <ol className="steps">
            {[
              ['Pick a tool', 'Start with the job you need done today.'],
              ['Add your input', 'A link, a few answers — no account, no jargon.'],
              ['Take the result', 'Download the file or keep the estimate and move on.'],
            ].map(([t, d], i) => (
              <li key={t}>
                <span className="stepNum">0{i + 1}</span>
                <strong>{t}</strong>
                <span>{d}</span>
              </li>
            ))}
          </ol>
        </section>

        <section className="wrap">
          <div className="closing">
            <div>
              <p className="overline">Built by The YOLO Studio</p>
              <h2>Need something bigger <em>than a tool?</em></h2>
              <p>Branding, content, web and performance marketing — from Dhaka, for teams that want to grow.</p>
            </div>
            <a className="yolo-btn" href="https://theyolostudio.com">
              Visit The YOLO Studio <ArrowRight size={18} />
            </a>
          </div>
        </section>
      </main>

      <footer className="wrap siteFooter">
        <Mark />
        <span>
          Open source on <a href={REPO}>GitHub</a>. Use the tools for content you own or have permission to use.
        </span>
        <small>© 2026 The YOLO Studio</small>
      </footer>

      {active === 'website-cost-calculator' && <Calculator close={closeTool} />}
      {active === 'facebook-downloader' && <FacebookDownloader close={closeTool} initialLink={handoff} />}
      {active === 'team-downloader' && <TeamDownloader close={closeTool} />}
    </>
  )
}

function Calculator({ close }: { close: () => void }) {
  const [step, setStep] = useState(1)
  const [format, setFormat] = useState('business')
  const [pages, setPages] = useState(6)
  const [features, setFeatures] = useState<string[]>([])
  const [timeline, setTimeline] = useState('standard')
  const [email, setEmail] = useState('')
  const [sent, setSent] = useState(false)
  const result = useMemo(() => {
    const base = formats.find((x) => x.id === format)!.base
    const extras = features.reduce((s, f) => s + featurePrices[f], 0)
    const pageCost = Math.max(0, pages - 5) * 4500
    const rush = timeline === 'rush' ? 1.25 : 1
    const mid = (base + extras + pageCost) * rush
    return { low: Math.round((mid * 0.88) / 1000) * 1000, high: Math.round((mid * 1.15) / 1000) * 1000, weeks: timeline === 'rush' ? '3–5' : '6–10' }
  }, [format, pages, features, timeline])
  const toggle = (f: string) => setFeatures((v) => (v.includes(f) ? v.filter((x) => x !== f) : [...v, f]))

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && close()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [close])

  return (
    <div className="modal" onMouseDown={(e) => e.target === e.currentTarget && close()}>
      <div className="dialog" role="dialog" aria-label="Website Cost Calculator">
        <div className="dialogHead">
          <div>
            <p className="overline">Yolo tools · Step {Math.min(step, 4)} of 4</p>
            <h2>Website Cost Calculator</h2>
          </div>
          <button className="iconBtn" onClick={close} aria-label="Close"><X size={18} /></button>
        </div>
        <div className="meter"><i style={{ width: `${step * 25}%` }} /></div>
        <div className="dialogBody">
          {step === 1 && (
            <>
              <h3>What are we building?</h3>
              <p className="muted">Choose the closest fit. You can refine everything later.</p>
              <div className="choices">
                {formats.map((x) => (
                  <button className={format === x.id ? 'selected' : ''} onClick={() => setFormat(x.id)} key={x.id}>
                    <span><b>{x.label}</b><small>{x.desc}</small></span>
                    {format === x.id && <Check size={18} />}
                  </button>
                ))}
              </div>
            </>
          )}
          {step === 2 && (
            <>
              <h3>What does it need to do?</h3>
              <p className="muted">Select every feature that matters now.</p>
              <div className="choices two">
                {Object.entries(featureLabels).map(([id, label]) => (
                  <button className={features.includes(id) ? 'selected' : ''} onClick={() => toggle(id)} key={id}>
                    <span><b>{label}</b></span>
                    {features.includes(id) && <Check size={18} />}
                  </button>
                ))}
              </div>
              <label className="range">
                <span>Estimated pages <b>{pages}</b></span>
                <input type="range" min="3" max="30" value={pages} onChange={(e) => setPages(+e.target.value)} />
              </label>
            </>
          )}
          {step === 3 && (
            <>
              <h3>How quickly do you need it?</h3>
              <p className="muted">A compressed timeline usually needs a larger dedicated team.</p>
              <div className="choices">
                <button className={timeline === 'standard' ? 'selected' : ''} onClick={() => setTimeline('standard')}>
                  <span><b>Standard timeline</b><small>Quality-focused delivery in 6–10 weeks</small></span>
                  {timeline === 'standard' && <Check size={18} />}
                </button>
                <button className={timeline === 'rush' ? 'selected' : ''} onClick={() => setTimeline('rush')}>
                  <span><b>Priority delivery</b><small>Dedicated sprint team in 3–5 weeks</small></span>
                  {timeline === 'rush' && <Check size={18} />}
                </button>
              </div>
            </>
          )}
          {step === 4 && (
            <div className="result">
              <p className="overline accent">Your estimate</p>
              <p className="bigNumber">BDT {result.low.toLocaleString()} – {result.high.toLocaleString()}</p>
              <p className="muted">A strategic estimate based on your selected scope. Final pricing follows a focused discovery session.</p>
              <table className="yolo-table">
                <tbody>
                  <tr><td>Delivery</td><td className="num">{result.weeks} weeks</td></tr>
                  <tr><td>Recommended build</td><td className="num">{format === 'ecommerce' ? 'Shopify / Custom' : 'Modern custom build'}</td></tr>
                </tbody>
              </table>
              <p className="caption">Excludes VAT, domain, hosting and third-party tools.</p>
              {sent ? (
                <div className="notice success"><Check size={18} /><span><b>Request saved.</b> We'll send reports automatically once email delivery launches.</span></div>
              ) : (
                <form className="inline" onSubmit={(e) => { e.preventDefault(); setSent(true) }}>
                  <label className="field">
                    <Mail size={17} />
                    <input required type="email" placeholder="Email for the detailed report" value={email} onChange={(e) => setEmail(e.target.value)} />
                  </label>
                  <button className="yolo-btn">Send report <ArrowRight size={17} /></button>
                </form>
              )}
            </div>
          )}
        </div>
        <div className="dialogFoot">
          {step > 1 ? (
            <button className="yolo-btn yolo-btn--ghost" onClick={() => setStep(step - 1)}><ChevronLeft size={17} /> Back</button>
          ) : <span />}
          {step < 4 && <button className="yolo-btn" onClick={() => setStep(step + 1)}>Continue <ArrowRight size={17} /></button>}
        </div>
      </div>
    </div>
  )
}

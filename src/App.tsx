import { Suspense, useCallback, useEffect, useState } from 'react'
import { ArrowRight, Check, Code2, Link2, Loader2, Moon, Sun } from 'lucide-react'
import { TOOLS, findLegacy, findTool, type Tool } from './tools/registry'

const REPO = 'https://github.com/000alimran/yolo-tools-platform'
const LOGO = 'https://theyolostudio.com/brand/yolo-studio-logo.webp'
const SITE_TITLE = 'YOLO Tools — Free tools by The YOLO Studio'

type Theme = 'light' | 'dark'
function useTheme(): [Theme, () => void] {
  const [theme, setTheme] = useState<Theme>(() => {
    try {
      return localStorage.getItem('yolo-theme') === 'light' ? 'light' : 'dark'
    } catch {
      return 'dark'
    }
  })
  useEffect(() => {
    document.documentElement.dataset.theme = theme
    try {
      localStorage.setItem('yolo-theme', theme)
    } catch {}
  }, [theme])
  return [theme, () => setTheme((t) => (t === 'dark' ? 'light' : 'dark'))]
}

/** The tool for the current URL: /website-grader, or an old #facebook-downloader style link. */
function toolFromLocation(): Tool | null {
  const slug = window.location.pathname.replace(/^\/+|\/+$/g, '')
  if (slug) return findTool(slug) ?? null
  const legacy = findLegacy(window.location.hash.slice(1))
  if (legacy) window.history.replaceState(null, '', `/${legacy.slug}`)
  return legacy ?? null
}

function Mark() {
  const [broken, setBroken] = useState(false)
  return (
    <a className="mark" href="/" aria-label="YOLO Tools home">
      {broken ? <span className="badge" aria-hidden="true">Y</span> : <img className="logo" src={LOGO} alt="" width={28} height={28} onError={() => setBroken(true)} />}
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

function ToolCard({ tool, open }: { tool: Tool; open: (t: Tool) => void }) {
  const Icon = tool.icon
  return (
    <article className={`card tool ${tool.status}`}>
      <div className="toolTop">
        <span className="toolIcon"><Icon size={20} /></span>
        {tool.status === 'live' ? (
          <span className="chip live"><i /> Live</span>
        ) : tool.status === 'team' ? (
          <span className="chip team"><i /> Team only</span>
        ) : (
          <span className="chip">Coming soon</span>
        )}
      </div>
      <p className="kicker">{tool.category}</p>
      <h3>{tool.title}</h3>
      <p className="muted">{tool.description}</p>
      {tool.component && (
        <a
          className="yolo-btn yolo-btn--ghost toolCta"
          href={`/${tool.slug}`}
          onClick={(e) => {
            if (e.metaKey || e.ctrlKey || e.shiftKey) return
            e.preventDefault()
            open(tool)
          }}
        >
          {tool.cta} <ArrowRight size={17} />
        </a>
      )}
    </article>
  )
}

export function App() {
  const [theme, toggleTheme] = useTheme()
  const [active, setActive] = useState<Tool | null>(toolFromLocation)
  const [quickLink, setQuickLink] = useState('')
  const [handoff, setHandoff] = useState('')

  useEffect(() => {
    const onPop = () => setActive(toolFromLocation())
    window.addEventListener('popstate', onPop)
    return () => window.removeEventListener('popstate', onPop)
  }, [])

  useEffect(() => {
    document.title = active ? `${active.seoTitle} · YOLO Tools` : SITE_TITLE
    document.querySelector('meta[name="description"]')?.setAttribute('content', active ? active.description : 'Free, open-source business and media tools by The YOLO Studio.')
  }, [active])

  const open = useCallback((t: Tool) => {
    window.history.pushState(null, '', `/${t.slug}`)
    setActive(t)
  }, [])
  const close = useCallback(() => {
    window.history.pushState(null, '', '/')
    setActive(null)
    setHandoff('')
  }, [])

  const publicTools = TOOLS.filter((t) => t.status === 'live')
  const teamTools = TOOLS.filter((t) => t.status === 'team')
  const soon = TOOLS.filter((t) => t.status === 'soon')
  const fb = findTool('facebook-video-downloader')!
  const ActiveTool = active?.component

  return (
    <>
      <div className="backdrop" aria-hidden="true" />
      <header className="siteHeader">
        <div className="headerInner">
          <Mark />
          <nav>
            <a href="/#tools">Free tools</a>
            <a href="/#team">For the team</a>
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
          <span className="pill"><i /> {publicTools.length} free tools by The YOLO Studio</span>
          <h1>
            Small tools for <em>faster</em> content and <em>clearer</em> decisions.
          </h1>
          <p className="lead">Built for our own team first, and free for anyone who needs them. No sign-up, open source.</p>
          <div className="heroActions">
            <a className="yolo-btn" href="/#tools">See all tools</a>
            <a
              className="yolo-btn yolo-btn--ghost"
              href="/website-grader"
              onClick={(e) => {
                e.preventDefault()
                open(findTool('website-grader')!)
              }}
            >
              Grade your website
            </a>
          </div>

          <form
            className="quick"
            onSubmit={(e) => {
              e.preventDefault()
              if (!quickLink.trim()) return
              setHandoff(quickLink.trim())
              open(fb)
            }}
          >
            <label className="field">
              <Link2 size={17} />
              <input type="url" inputMode="url" placeholder="Paste a Facebook video or reel link…" value={quickLink} onChange={(e) => setQuickLink(e.target.value)} aria-label="Facebook video link" />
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
            <p className="overline">Free tools</p>
            <h2>One question, <em>one tool.</em></h2>
            <p>Each tool answers a single job well and gets out of the way.</p>
          </div>
          <div className="toolGrid">
            {publicTools.map((t) => <ToolCard key={t.slug} tool={t} open={open} />)}
          </div>
        </section>

        <section className="section wrap" id="team">
          <div className="sectionHead">
            <p className="overline">For the YOLO team</p>
            <h2>Our own <em>workbench.</em></h2>
            <p>Unlocked with the team key — the tools we use every day for client work.</p>
          </div>
          <div className="toolGrid">
            {teamTools.map((t) => <ToolCard key={t.slug} tool={t} open={open} />)}
            {soon.map((t) => <ToolCard key={t.slug} tool={t} open={open} />)}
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
              ['Add your input', 'A link, a file or a few numbers — no account, no jargon.'],
              ['Take the result', 'Download the file, copy the result, or ask YOLO to fix it for you.'],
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

      {ActiveTool && (
        <Suspense
          fallback={
            <div className="modal">
              <Loader2 className="spin" size={28} />
            </div>
          }
        >
          <ActiveTool close={close} initialLink={active?.slug === 'facebook-video-downloader' ? handoff : undefined} />
        </Suspense>
      )}
    </>
  )
}

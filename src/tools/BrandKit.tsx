import { useEffect, useState } from 'react'
import { ArrowRight, Download, ExternalLink, Globe, Loader2, Printer, RotateCcw } from 'lucide-react'
import { CopyButton, Dialog, LeadForm, downloadBlob, useCopy } from '../ui'

/** Brand Kit from URL — logo, colours, fonts and socials of any website, as a shareable brand sheet. Backed by /api/brandkit. */

type Kit = {
  url: string
  host: string
  name: string
  description: string
  logos: { url: string; kind: string }[]
  colors: { brand: string[]; neutral: string[]; theme: string | null }
  fonts: { family: string; google: boolean }[]
  socials: { name: string; url: string }[]
}

const lum = (hex: string) => {
  const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4))
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]
}
const contrast = (a: string, b: string) => {
  const [x, y] = [lum(a), lum(b)].sort((m, n) => n - m)
  return (x + 0.05) / (y + 0.05)
}
const rgb = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)).join(', ')

export function BrandKit({ close }: { close: () => void }) {
  const [url, setUrl] = useState('')
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [kit, setKit] = useState<Kit | null>(null)
  const [copied, copy] = useCopy()

  useEffect(() => {
    if (!kit) return
    const google = kit.fonts.filter((f) => f.google)
    if (!google.length) return
    const link = document.createElement('link')
    link.rel = 'stylesheet'
    link.href = `https://fonts.googleapis.com/css2?${google.map((f) => `family=${encodeURIComponent(f.family).replace(/%20/g, '+')}:wght@400;700`).join('&')}&display=swap`
    document.head.appendChild(link)
    return () => link.remove()
  }, [kit])

  async function run(e?: React.FormEvent) {
    e?.preventDefault()
    if (!url.trim() || loading) return
    setLoading(true)
    setError('')
    setKit(null)
    try {
      const r = await fetch(`/api/brandkit?url=${encodeURIComponent(url.trim())}`)
      const d = await r.json().catch(() => ({ error: 'Unexpected response. Try again.' }))
      if (!r.ok) throw new Error(d.error || 'Could not read this website.')
      setKit(d)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not read this website.')
    } finally {
      setLoading(false)
    }
  }

  const css = kit
    ? `:root {\n${kit.colors.brand.map((c, i) => `  --brand-${i + 1}: ${c};`).join('\n')}\n${kit.colors.neutral.map((c, i) => `  --neutral-${i + 1}: ${c};`).join('\n')}\n${kit.fonts.map((f, i) => `  --font-${i === 0 ? 'body' : i === 1 ? 'heading' : i + 1}: '${f.family}', sans-serif;`).join('\n')}\n}`
    : ''

  const Swatch = ({ hex }: { hex: string }) => {
    const onWhite = contrast(hex, '#ffffff'), onBlack = contrast(hex, '#000000')
    const textOn = onWhite >= onBlack ? '#ffffff' : '#000000'
    return (
      <button className="swatchCard" onClick={() => copy(hex, hex)} title="Click to copy">
        <span className="chipColor" style={{ background: hex, color: textOn }}>{copied === hex ? 'Copied' : 'Aa'}</span>
        <b>{hex.toUpperCase()}</b>
        <small>RGB {rgb(hex)}</small>
        <small className={Math.max(onWhite, onBlack) >= 4.5 ? 'aa' : 'fail'}>
          Text {onWhite >= onBlack ? 'white' : 'black'} · {Math.max(onWhite, onBlack).toFixed(1)}:1 {Math.max(onWhite, onBlack) >= 4.5 ? 'AA' : ''}
        </small>
      </button>
    )
  }

  return (
    <Dialog overline="Free tool · Designers · Agencies · Founders" title="Brand Kit from URL" onClose={close} wide progress={kit ? 1 : loading ? 0.6 : 0.2}>
      {!kit && (
        <>
          <p className="muted">Paste any website and get its logo, brand colours, fonts and social links on one sheet — handy for briefs, pitches and competitor research.</p>
          <form className="inline" onSubmit={run}>
            <label className="field">
              <Globe size={17} />
              <input type="text" inputMode="url" placeholder="brandwebsite.com" value={url} onChange={(e) => setUrl(e.target.value)} aria-label="Website address" autoFocus />
            </label>
            <button className="yolo-btn" disabled={loading}>
              {loading ? <Loader2 className="spin" size={17} /> : <ArrowRight size={17} />} {loading ? 'Reading' : 'Get brand kit'}
            </button>
          </form>
          {error && <div className="notice danger" role="alert">{error}</div>}
        </>
      )}

      {kit && (
        <div className="brandSheet">
          <div className="bsHead">
            <div>
              <p className="overline">{kit.host}</p>
              <h3>{kit.name}</h3>
              {kit.description && <p className="muted">{kit.description}</p>}
            </div>
            <div className="tActions noprint">
              <CopyButton text={css} label="Copy CSS" id="css" copied={copied} copy={copy} />
              <button className="yolo-btn yolo-btn--ghost" onClick={() => downloadBlob(new Blob([JSON.stringify(kit, null, 2)], { type: 'application/json' }), `${kit.host}-brand-kit.json`)}>
                <Download size={16} /> JSON
              </button>
              <button className="yolo-btn" onClick={() => window.print()}>
                <Printer size={16} /> Save PDF
              </button>
            </div>
          </div>

          {kit.logos.length > 0 && (
            <section>
              <p className="overline">Logos & icons</p>
              <div className="logoGrid">
                {kit.logos.map((l) => (
                  <a key={l.url} className="logoTile" href={l.url.startsWith('data:') ? undefined : l.url} target="_blank" rel="noreferrer" download>
                    <span><img src={l.url} alt={l.kind} referrerPolicy="no-referrer" loading="lazy" onError={(e) => ((e.target as HTMLImageElement).closest('a')!.style.display = 'none')} /></span>
                    <small>{l.kind}</small>
                  </a>
                ))}
              </div>
            </section>
          )}

          <section>
            <p className="overline">Brand colours</p>
            {kit.colors.brand.length ? (
              <div className="swatches">{kit.colors.brand.map((c) => <Swatch key={c} hex={c} />)}</div>
            ) : (
              <p className="muted">No clear brand colours found — the site may use images or scripts for its styling.</p>
            )}
            {kit.colors.neutral.length > 0 && (
              <>
                <p className="overline sub">Neutrals</p>
                <div className="swatches small">{kit.colors.neutral.map((c) => <Swatch key={c} hex={c} />)}</div>
              </>
            )}
          </section>

          <section>
            <p className="overline">Typography</p>
            {kit.fonts.length ? (
              <div className="fontList">
                {kit.fonts.map((f, i) => (
                  <div key={f.family} className="fontRow">
                    <span style={{ fontFamily: `'${f.family}', sans-serif` }} className="sample">Aa — {kit.name}</span>
                    <span>
                      <b>{f.family}</b>
                      <small>{i === 0 ? 'Most used' : 'Also used'} · {f.google ? 'Google Font (free)' : 'Custom or licensed font'}</small>
                    </span>
                    {f.google && (
                      <a className="iconBtn noprint" href={`https://fonts.google.com/specimen/${f.family.replace(/ /g, '+')}`} target="_blank" rel="noreferrer" aria-label={`${f.family} on Google Fonts`}>
                        <ExternalLink size={15} />
                      </a>
                    )}
                  </div>
                ))}
              </div>
            ) : (
              <p className="muted">No custom fonts found — the site likely uses system fonts.</p>
            )}
          </section>

          {kit.socials.length > 0 && (
            <section>
              <p className="overline">Social profiles</p>
              <div className="presets">
                {kit.socials.map((s) => (
                  <a key={s.name} className="chipBtn" href={s.url} target="_blank" rel="noreferrer">{s.name} <ExternalLink size={12} /></a>
                ))}
              </div>
            </section>
          )}

          <button className="textBtn noprint" onClick={() => setKit(null)}><RotateCcw size={13} /> Try another website</button>
          <p className="caption printOnly">Brand kit generated with YOLO Tools — tools.theyolostudio.com</p>

          <div className="noprint">
            <LeadForm
              tool="brand-kit"
              title="Need a real brand system, not just a colour list?"
              text="The YOLO Studio builds brand identities and design systems — logo, colours, type, templates — that make a business easier to choose."
              button="Talk to YOLO"
              summary={`Brand kit checked for ${kit.host}`}
              data={{ host: kit.host }}
            />
          </div>
        </div>
      )}
    </Dialog>
  )
}

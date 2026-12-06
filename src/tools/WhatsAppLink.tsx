import { useEffect, useMemo, useRef, useState } from 'react'
import { Download, ExternalLink, ImagePlus, X } from 'lucide-react'
import QRCode from 'qrcode'
import { CopyButton, Dialog, downloadBlob, useCopy } from '../ui'

/** WhatsApp Link + QR — click-to-chat link with a pre-filled message, a printable QR, and a website button snippet. */

const COUNTRIES = [
  { code: '880', label: '🇧🇩 +880' }, { code: '91', label: '🇮🇳 +91' }, { code: '971', label: '🇦🇪 +971' }, { code: '966', label: '🇸🇦 +966' },
  { code: '60', label: '🇲🇾 +60' }, { code: '65', label: '🇸🇬 +65' }, { code: '44', label: '🇬🇧 +44' }, { code: '1', label: '🇺🇸 +1' },
  { code: '61', label: '🇦🇺 +61' }, { code: '974', label: '🇶🇦 +974' }, { code: '965', label: '🇰🇼 +965' }, { code: '968', label: '🇴🇲 +968' },
]
const PRESETS = [
  'আসসালামু আলাইকুম, আমি আপনাদের পেজ থেকে এসেছি। প্রোডাক্টটির দাম ও ডেলিভারি সম্পর্কে জানতে চাই।',
  'Hi! I saw your ad and would like to know more.',
  'Hello, I would like to book an appointment.',
]

function normalise(country: string, raw: string) {
  let d = raw.replace(/\D/g, '')
  if (d.startsWith('00')) d = d.slice(2)
  if (d.startsWith(country)) return d
  if (d.startsWith('0')) d = d.slice(1)
  return country + d
}

export function WhatsAppLink({ close }: { close: () => void }) {
  const [country, setCountry] = useState('880')
  const [phone, setPhone] = useState('')
  const [message, setMessage] = useState('')
  const [dark, setDark] = useState('#111111')
  const [logo, setLogo] = useState<HTMLImageElement | null>(null)
  const [svg, setSvg] = useState('')
  const canvas = useRef<HTMLCanvasElement>(null)
  const logoInput = useRef<HTMLInputElement>(null)
  const [copied, copy] = useCopy()

  const number = useMemo(() => normalise(country, phone), [country, phone])
  const digits = phone.replace(/\D/g, '')
  const valid = digits.length >= 6 && number.length >= 9 && number.length <= 15
  const bdWarn = country === '880' && valid && !/^8801[3-9]\d{8}$/.test(number)
  const link = valid ? `https://wa.me/${number}${message.trim() ? `?text=${encodeURIComponent(message.trim())}` : ''}` : ''

  useEffect(() => {
    if (!canvas.current) return
    const text = link || 'https://wa.me/'
    const opts = { errorCorrectionLevel: (logo ? 'H' : 'M') as 'H' | 'M', margin: 2, width: 1024, color: { dark, light: '#ffffff' } }
    QRCode.toCanvas(canvas.current, text, opts).then(() => {
      if (!logo || !canvas.current) return
      const ctx = canvas.current.getContext('2d')!
      const size = canvas.current.width
      const box = size * 0.22, x = (size - box) / 2
      ctx.fillStyle = '#ffffff'
      ctx.beginPath()
      ctx.roundRect(x - box * 0.08, x - box * 0.08, box * 1.16, box * 1.16, box * 0.18)
      ctx.fill()
      const r = logo.naturalWidth / logo.naturalHeight || 1
      const lw = r >= 1 ? box : box * r, lh = r >= 1 ? box / r : box
      ctx.drawImage(logo, (size - lw) / 2, (size - lh) / 2, lw, lh)
    })
    QRCode.toString(text, { ...opts, type: 'svg' }).then(setSvg)
  }, [link, dark, logo])

  const snippet = link
    ? `<!-- WhatsApp chat button — tools.theyolostudio.com -->
<a href="${link}" target="_blank" rel="noopener" aria-label="Chat on WhatsApp"
   style="position:fixed;right:20px;bottom:20px;z-index:9999;display:flex;align-items:center;gap:8px;padding:12px 18px;border-radius:999px;background:#25D366;color:#fff;font:600 15px/1 system-ui,sans-serif;text-decoration:none;box-shadow:0 8px 24px rgba(0,0,0,.2)">
  <svg width="20" height="20" viewBox="0 0 24 24" fill="#fff" aria-hidden="true"><path d="M12 2a10 10 0 0 0-8.6 15.1L2 22l5-1.3A10 10 0 1 0 12 2Zm5.3 14.2c-.2.6-1.3 1.2-1.8 1.2-.5.1-1 .2-3.3-.7-2.8-1.1-4.6-4-4.7-4.2-.1-.2-1.1-1.5-1.1-2.8 0-1.4.7-2 1-2.3.2-.3.5-.3.7-.3h.5c.2 0 .4 0 .6.5l.8 2c.1.2.1.4 0 .5l-.4.6-.4.4c-.1.2-.3.3-.1.6.2.3.8 1.4 1.8 2.2 1.2 1.1 2.2 1.4 2.5 1.6.3.1.5.1.7-.1l.9-1.1c.2-.3.4-.2.7-.1l1.9.9c.3.1.5.2.5.3.1.2.1.7-.1 1.3Z"/></svg>
  Chat on WhatsApp
</a>`
    : ''

  return (
    <Dialog overline="Free tool · Click-to-chat · QR" title="WhatsApp Link & QR Generator" onClose={close} wide progress={valid ? 1 : 0.35}>
      <p className="muted">Make a link that opens WhatsApp with your number and a ready message — for Facebook ads, Instagram bio, posters, packaging and your website.</p>

      <div className="waGrid">
        <div className="waForm">
          <label className="ctl">
            <span className="overline">WhatsApp number</span>
            <span className="phoneRow">
              <select className="select" value={country} onChange={(e) => setCountry(e.target.value)} aria-label="Country code">
                {COUNTRIES.map((c) => <option key={c.code} value={c.code}>{c.label}</option>)}
              </select>
              <input className="input" type="tel" inputMode="tel" placeholder="01XXXXXXXXX" value={phone} onChange={(e) => setPhone(e.target.value)} aria-label="Phone number" />
            </span>
            {bdWarn && <small className="warnText">Bangladeshi mobile numbers look like 01XXXXXXXXX (11 digits) — double-check this one.</small>}
          </label>
          <label className="ctl">
            <span className="overline">Pre-filled message (optional)</span>
            <textarea className="input" rows={4} value={message} onChange={(e) => setMessage(e.target.value)} placeholder="What should the customer's first message say?" lang="bn" />
          </label>
          <div className="presets">
            {PRESETS.map((p) => (
              <button key={p} className="chipBtn" onClick={() => setMessage(p)}>{p.length > 38 ? p.slice(0, 38) + '…' : p}</button>
            ))}
          </div>

          <div className="linkOut">
            <code title={link}>{link ? `wa.me/${number}${message.trim() ? `?text=${message.trim()}` : ''}` : 'Your link appears here'}</code>
            <span className="rowActions">
              <CopyButton text={link} label="Copy link" id="link" copied={copied} copy={copy} ghost={false} />
              {link && (
                <a className="iconBtn" href={link} target="_blank" rel="noreferrer" aria-label="Test the link"><ExternalLink size={16} /></a>
              )}
            </span>
          </div>

          {snippet && (
            <details className="snippet">
              <summary>Website button code (paste before &lt;/body&gt;)</summary>
              <pre>{snippet}</pre>
              <CopyButton text={snippet} label="Copy code" id="snippet" copied={copied} copy={copy} />
            </details>
          )}
        </div>

        <div className="qrCard">
          <canvas ref={canvas} className={valid ? '' : 'dim'} aria-label="QR code" />
          <div className="qrOpts">
            <label className="swatch">
              <input type="color" value={dark} onChange={(e) => setDark(e.target.value)} aria-label="QR colour" />
              <span>Colour</span>
            </label>
            {logo ? (
              <button className="chipBtn" onClick={() => setLogo(null)}><X size={13} /> Remove logo</button>
            ) : (
              <button className="chipBtn" onClick={() => logoInput.current?.click()}><ImagePlus size={13} /> Add logo</button>
            )}
          </div>
          <div className="rowActions">
            <button className="yolo-btn" disabled={!valid} onClick={() => canvas.current?.toBlob((b) => b && downloadBlob(b, `whatsapp-qr-${number}.png`), 'image/png')}>
              <Download size={16} /> PNG
            </button>
            <button className="yolo-btn yolo-btn--ghost" disabled={!valid || !!logo} title={logo ? 'SVG is available without a logo' : ''} onClick={() => downloadBlob(new Blob([svg], { type: 'image/svg+xml' }), `whatsapp-qr-${number}.svg`)}>
              <Download size={16} /> SVG
            </button>
          </div>
          <small className="muted">Test the QR with your phone camera before printing.</small>
        </div>
      </div>
      <input
        ref={logoInput}
        type="file"
        accept="image/*"
        hidden
        onChange={(e) => {
          const f = e.target.files?.[0]
          if (!f) return
          const img = new Image()
          img.onload = () => setLogo(img)
          img.src = URL.createObjectURL(f)
          e.target.value = ''
        }}
      />
    </Dialog>
  )
}

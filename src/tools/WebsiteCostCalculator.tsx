import { useEffect, useMemo, useState } from 'react'
import { ArrowRight, Check, ChevronLeft, X } from 'lucide-react'
import { LeadForm, bdt } from '../ui'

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


export function WebsiteCostCalculator({ close }: { close: () => void }) {
  const [step, setStep] = useState(1)
  const [format, setFormat] = useState('business')
  const [pages, setPages] = useState(6)
  const [features, setFeatures] = useState<string[]>([])
  const [timeline, setTimeline] = useState('standard')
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
              <LeadForm
                tool="website-cost-calculator"
                title="Get a detailed quote for this website"
                text="We'll send a scoped proposal with timeline and payment milestones based on your answers — free, no obligation."
                button="Send my quote"
                summary={`${formats.find((x) => x.id === format)!.label}, ${pages} pages, features: ${features.join(', ') || 'none'}, ${timeline}; estimate ${bdt(result.low)}–${bdt(result.high)}`}
                data={{ format, pages, features, timeline, low: result.low, high: result.high }}
              />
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

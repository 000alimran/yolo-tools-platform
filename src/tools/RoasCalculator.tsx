import { useMemo, useState } from 'react'
import { RotateCcw } from 'lucide-react'
import { Dialog, LeadForm, NumField, bdt } from '../ui'

/**
 * ROAS & Break-even Calculator — is an ad campaign really making money once product cost,
 * delivery and COD returns are counted? Campaign-level companion to the Profit Calculator.
 */

type Inputs = {
  spend: number
  orders: number
  aov: number
  cost: number
  delivery: number
  returnPct: number
  returnLoss: number
  targetMargin: number
}
const DEFAULTS: Inputs = { spend: 180000, orders: 600, aov: 1200, cost: 510, delivery: 12, returnPct: 20, returnLoss: 180, targetMargin: 15 }

const FIELDS: { key: keyof Inputs; label: string; hint: string; unit: '৳' | '%' | '#' }[] = [
  { key: 'spend', label: 'Ad spend', hint: 'Total Meta/Google/TikTok spend for the period', unit: '৳' },
  { key: 'orders', label: 'Orders from ads', hint: 'Orders placed in the same period (before returns)', unit: '#' },
  { key: 'aov', label: 'Average order value', hint: 'Product value per order, without delivery charge', unit: '৳' },
  { key: 'cost', label: 'Product + packaging cost', hint: 'What one order costs you to buy/make and pack', unit: '৳' },
  { key: 'delivery', label: 'Delivery cost you absorb', hint: 'Courier + COD fee minus what the customer pays for delivery', unit: '৳' },
  { key: 'returnPct', label: 'Return / cancel rate', hint: 'Share of shipped orders that come back', unit: '%' },
  { key: 'returnLoss', label: 'Loss per returned order', hint: 'Courier + return charge + packaging you lose', unit: '৳' },
  { key: 'targetMargin', label: 'Target net margin', hint: 'Profit you want to keep from delivered revenue', unit: '%' },
]

export function calcRoas(i: Inputs) {
  const r = Math.min(Math.max(i.returnPct, 0), 95) / 100
  const d = 1 - r
  // What one placed order contributes before ads
  const contribution = d * (i.aov - i.cost - i.delivery) - r * i.returnLoss
  const cpa = i.orders > 0 ? i.spend / i.orders : 0
  const roas = i.spend > 0 ? (i.orders * i.aov) / i.spend : 0
  const realRoas = roas * d
  const breakEvenRoas = contribution > 0 ? i.aov / contribution : Infinity
  const t = Math.min(Math.max(i.targetMargin, 0), 90) / 100
  const targetCpa = contribution - t * d * i.aov
  const targetRoas = targetCpa > 0 ? i.aov / targetCpa : Infinity
  const profit = i.orders * contribution - i.spend
  const deliveredRevenue = i.orders * d * i.aov
  const margin = deliveredRevenue > 0 ? profit / deliveredRevenue : 0
  const profitAt = (x: number) => (x > 0 ? (i.spend / i.aov) * x * contribution - i.spend : -i.spend)
  return { d, contribution, cpa, roas, realRoas, breakEvenRoas, targetCpa, targetRoas, profit, margin, profitAt }
}

const x = (n: number) => (isFinite(n) ? `${n.toFixed(2)}×` : 'Not possible')

export function RoasCalculator({ close }: { close: () => void }) {
  const [inp, setInp] = useState<Inputs>(DEFAULTS)
  const res = useMemo(() => calcRoas(inp), [inp])
  const tone = res.profit < 0 ? 'bad' : res.roas >= res.targetRoas ? 'good' : 'ok'
  const ladder = [1.5, 2, 3, 4, 5, 6]

  return (
    <Dialog overline="Free tool · Bangladesh e-commerce · Ads" title="ROAS & Break-even Calculator" onClose={close} wide progress={1}>
      <p className="muted">Ads Manager shows ROAS on orders placed — not on what was delivered and paid for. See the ROAS you actually need to make money.</p>

      <div className="calcGrid">
        <div className="inputs">
          {FIELDS.map((f) => (
            <NumField key={f.key} label={f.label} hint={f.hint} unit={f.unit} value={inp[f.key]} onChange={(v) => setInp((s) => ({ ...s, [f.key]: v }))} />
          ))}
          <button className="textBtn" onClick={() => setInp(DEFAULTS)}>
            <RotateCcw size={13} /> Reset example numbers
          </button>
        </div>

        <div className="results">
          <div className={`hero-number ${tone}`}>
            <p className="overline">Your ROAS vs break-even</p>
            <p className="big">
              {inp.spend > 0 ? x(res.roas) : '—'} <small className="vs">/ {x(res.breakEvenRoas)}</small>
            </p>
            <p className="muted">
              {!isFinite(res.breakEvenRoas)
                ? 'An order loses money even before ads — fix price, cost or returns first.'
                : res.profit < 0
                  ? `Below break-even: these ads lost ${bdt(-res.profit)}.`
                  : `Above break-even: these ads made ${bdt(res.profit)} (${(res.margin * 100).toFixed(1)}% net margin).`}
            </p>
          </div>

          <div className="kpis">
            <div><small>Cost per order (CPA)</small><b>{bdt(res.cpa)}</b></div>
            <div><small>Max CPA to break even</small><b>{bdt(Math.max(0, res.contribution))}</b></div>
            <div><small>ROAS after returns</small><b>{inp.spend > 0 ? x(res.realRoas) : '—'}</b></div>
            <div><small>ROAS for {inp.targetMargin}% margin</small><b>{x(res.targetRoas)}</b></div>
          </div>

          <table className="yolo-table">
            <tbody>
              <tr><td className="th">If Ads Manager ROAS is…</td><td className="num th">Profit on this spend</td></tr>
              {ladder.map((l) => {
                const p = res.profitAt(l)
                return (
                  <tr key={l}>
                    <td>{l.toFixed(1)}×</td>
                    <td className={`num${p < 0 ? ' neg' : ''}`}>{p < 0 ? `−${bdt(-p)}` : bdt(p)}</td>
                  </tr>
                )
              })}
            </tbody>
          </table>

          <div className="insights">
            <p>
              🎯 Set your Meta cost cap around <b>{bdt(Math.max(0, res.targetCpa))}</b> per purchase to keep a {inp.targetMargin}% margin; never above <b>{bdt(Math.max(0, res.contribution))}</b>.
            </p>
            <p>
              📦 With {inp.returnPct}% returns, a reported {x(res.roas)} is really <b>{x(res.realRoas)}</b> on delivered sales.
            </p>
          </div>
        </div>
      </div>

      <LeadForm
        tool="roas-calculator"
        title="Want ads that clear break-even?"
        text="The YOLO Studio manages Meta ads for Bangladeshi online brands. Share your numbers and we'll send 3 concrete fixes for your account — free."
        button="Get my 3 fixes"
        summary={`ROAS ${x(res.roas)} vs break-even ${x(res.breakEvenRoas)}, CPA ${bdt(res.cpa)}, spend ${bdt(inp.spend)}, returns ${inp.returnPct}%`}
        data={{ inputs: inp, roas: +res.roas.toFixed(2), breakEvenRoas: isFinite(res.breakEvenRoas) ? +res.breakEvenRoas.toFixed(2) : null, profit: Math.round(res.profit) }}
      />
    </Dialog>
  )
}

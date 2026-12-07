import { useMemo, useState } from 'react'
import { RotateCcw } from 'lucide-react'
import { Dialog, LeadForm, NumField, bdt } from '../ui'

/**
 * Product Pricing Calculator — the selling price that still leaves the margin you want
 * after courier, COD fee, returns, ads and a planned discount.
 */

type Inputs = {
  cost: number
  packaging: number
  delivery: number
  codPct: number
  returnPct: number
  returnLoss: number
  cpa: number
  margin: number
  discount: number
}
const DEFAULTS: Inputs = { cost: 480, packaging: 30, delivery: 0, codPct: 1, returnPct: 20, returnLoss: 180, cpa: 150, margin: 20, discount: 15 }

const FIELDS: { key: keyof Inputs; label: string; hint: string; unit: '৳' | '%'; step?: number }[] = [
  { key: 'cost', label: 'Product cost', hint: 'What one unit costs you to buy or make', unit: '৳' },
  { key: 'packaging', label: 'Packaging & handling', hint: 'Box, poly, sticker, labour — per order', unit: '৳' },
  { key: 'delivery', label: 'Delivery cost you absorb', hint: 'Courier charge minus what the customer pays (0 if they pay it all)', unit: '৳' },
  { key: 'codPct', label: 'COD fee', hint: 'Courier cash-collection fee', unit: '%', step: 0.1 },
  { key: 'returnPct', label: 'Return / cancel rate', hint: 'Share of shipped orders that come back', unit: '%' },
  { key: 'returnLoss', label: 'Loss per returned order', hint: 'Courier + return charge + packaging you lose', unit: '৳' },
  { key: 'cpa', label: 'Ad cost per order', hint: 'Ad spend ÷ orders placed', unit: '৳' },
  { key: 'margin', label: 'Target net margin', hint: 'Profit you want to keep from each sale', unit: '%' },
  { key: 'discount', label: 'Planned discount', hint: 'Biggest offer you will run (0 if none)', unit: '%' },
]

/** Smallest "shelf" price at or above n: ends in 50 or 90 (৳1,000+), or 9 below that. */
export function shelfPrice(n: number) {
  if (!isFinite(n) || n <= 0) return 0
  if (n < 200) return Math.ceil((n + 1) / 10) * 10 - 1
  const h = Math.floor(n / 100) * 100
  return [h + 50, h + 90, h + 150].find((c) => c >= n) as number
}

export function calcPricing(i: Inputs) {
  const r = Math.min(Math.max(i.returnPct, 0), 95) / 100
  const d = 1 - r
  const cod = Math.min(Math.max(i.codPct, 0), 50) / 100
  const fixed = d * (i.cost + i.packaging + i.delivery) + r * i.returnLoss + i.cpa
  const priceFor = (m: number) => {
    const keep = 1 - cod - m
    return keep > 0 ? fixed / (d * keep) : Infinity
  }
  // Profit per order placed at price p, and margin on delivered revenue
  const profitAt = (p: number) => d * (p - i.cost - i.packaging - i.delivery - cod * p) - r * i.returnLoss - i.cpa
  const marginAt = (p: number) => (p > 0 ? profitAt(p) / (d * p) : 0)
  const m = Math.min(Math.max(i.margin, 0), 90) / 100
  const disc = Math.min(Math.max(i.discount, 0), 90) / 100
  const exact = priceFor(m)
  const price = shelfPrice(exact)
  const list = disc > 0 ? shelfPrice(price / (1 - disc)) : price
  return { exact, price, list, breakEven: priceFor(0), profit: profitAt(price), realMargin: marginAt(price), markup: i.cost > 0 ? price / i.cost : 0, priceFor, profitAt }
}

export function PricingCalculator({ close }: { close: () => void }) {
  const [inp, setInp] = useState<Inputs>(DEFAULTS)
  const res = useMemo(() => calcPricing(inp), [inp])
  const ok = isFinite(res.exact)
  const ladder = [10, 15, 20, 30, 40].filter((m) => m !== inp.margin)

  return (
    <Dialog overline="Free tool · Bangladesh e-commerce · Pricing" title="Product Pricing Calculator" onClose={close} wide progress={1}>
      <p className="muted">Cost × 2 is not a pricing strategy. Find the price that still leaves your margin after courier, COD, returns, ads and discounts.</p>

      <div className="calcGrid">
        <div className="inputs">
          {FIELDS.map((f) => (
            <NumField key={f.key} label={f.label} hint={f.hint} unit={f.unit} step={f.step} value={inp[f.key]} onChange={(v) => setInp((s) => ({ ...s, [f.key]: v }))} />
          ))}
          <button className="textBtn" onClick={() => setInp(DEFAULTS)}>
            <RotateCcw size={13} /> Reset example numbers
          </button>
        </div>

        <div className="results">
          <div className={`hero-number ${ok ? 'good' : 'bad'}`}>
            <p className="overline">Sell it at</p>
            <p className="big">{ok ? bdt(res.price) : '—'}</p>
            <p className="muted">
              {ok
                ? `${bdt(res.profit)} profit per order placed · ${(res.realMargin * 100).toFixed(1)}% net margin · ${res.markup.toFixed(1)}× product cost`
                : 'That margin is not reachable — lower the target margin or COD fee.'}
            </p>
          </div>

          <div className="kpis">
            <div><small>Break-even price</small><b>{bdt(res.breakEven)}</b></div>
            <div><small>Exact price for {inp.margin}%</small><b>{ok ? bdt(res.exact) : '—'}</b></div>
            <div><small>{inp.discount > 0 ? `List price (before ${inp.discount}% off)` : 'List price'}</small><b>{ok ? bdt(res.list) : '—'}</b></div>
            <div><small>Markup on product cost</small><b>{ok && res.markup ? `${res.markup.toFixed(2)}×` : '—'}</b></div>
          </div>

          <table className="yolo-table">
            <tbody>
              <tr><td className="th">Other margin targets</td><td className="num th">Price · profit per order</td></tr>
              {ladder.map((m) => {
                const p = shelfPrice(res.priceFor(m / 100))
                return (
                  <tr key={m}>
                    <td>{m}% net margin</td>
                    <td className="num">{p ? `${bdt(p)} · ${bdt(res.profitAt(p))}` : 'Not possible'}</td>
                  </tr>
                )
              })}
            </tbody>
          </table>

          {ok && (
            <div className="insights">
              <p>
                🏷️ {inp.discount > 0 ? (
                  <>Show <b>{bdt(res.list)}</b> as the regular price — a {inp.discount}% offer then lands near <b>{bdt(res.price)}</b> and you still keep your margin.</>
                ) : (
                  <>Planning offers later? Add a discount % so the list price leaves room for it.</>
                )}
              </p>
              <p>
                ⚠️ Never sell below <b>{bdt(res.breakEven)}</b> — under that, every order loses money once returns and ads are counted.
              </p>
            </div>
          )}
        </div>
      </div>

      <LeadForm
        tool="product-pricing-calculator"
        title="Not sure your prices leave enough margin?"
        text="The YOLO Studio builds Shopify stores and runs Meta ads for Bangladeshi brands. Share your numbers and we'll send 3 concrete fixes — free."
        button="Get my 3 fixes"
        summary={`Price ${bdt(res.price)} for ${inp.margin}% margin, cost ${bdt(inp.cost)}, CPA ${bdt(inp.cpa)}, returns ${inp.returnPct}%`}
        data={{ inputs: inp, price: res.price, listPrice: res.list, breakEven: Math.round(res.breakEven) }}
      />
    </Dialog>
  )
}

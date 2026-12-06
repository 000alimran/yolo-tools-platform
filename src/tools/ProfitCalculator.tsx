import { useMemo, useState } from 'react'
import { RotateCcw } from 'lucide-react'
import { Dialog, LeadForm, bdt } from '../ui'

/**
 * E-commerce Profit Calculator (COD) — real profit per order for Bangladeshi online sellers,
 * counting courier charges, COD fee, returns and ad cost.
 */

type Inputs = {
  price: number
  cost: number
  packaging: number
  courier: number
  collected: number
  codPct: number
  returnPct: number
  returnFee: number
  cpa: number
  orders: number
}
const DEFAULTS: Inputs = { price: 1200, cost: 480, packaging: 30, courier: 100, collected: 100, codPct: 1, returnPct: 20, returnFee: 50, cpa: 150, orders: 600 }

const FIELDS: { key: keyof Inputs; label: string; hint: string; unit: '৳' | '%' | '#'; step?: number }[] = [
  { key: 'price', label: 'Selling price', hint: 'Product price the customer pays (without delivery)', unit: '৳' },
  { key: 'cost', label: 'Product cost', hint: 'What one unit costs you to buy or make', unit: '৳' },
  { key: 'packaging', label: 'Packaging & handling', hint: 'Box, poly, sticker, labour — per order', unit: '৳' },
  { key: 'courier', label: 'Courier charge you pay', hint: 'Average across inside/outside Dhaka', unit: '৳' },
  { key: 'collected', label: 'Delivery charge you collect', hint: 'What the customer pays for delivery (0 if free)', unit: '৳' },
  { key: 'codPct', label: 'COD fee', hint: 'Courier cash-collection fee on the amount collected', unit: '%', step: 0.1 },
  { key: 'returnPct', label: 'Return / cancel rate', hint: 'Share of shipped orders that come back undelivered', unit: '%' },
  { key: 'returnFee', label: 'Return charge per order', hint: 'Extra the courier charges to bring it back', unit: '৳' },
  { key: 'cpa', label: 'Ad cost per order', hint: 'Meta/Google spend ÷ orders placed (cost per purchase)', unit: '৳' },
  { key: 'orders', label: 'Orders per month', hint: 'Orders placed, before returns', unit: '#' },
]

function calc(i: Inputs) {
  const r = Math.min(Math.max(i.returnPct, 0), 95) / 100
  const d = 1 - r
  const deliveredRevenue = i.price + i.collected
  const deliveredCost = i.cost + i.packaging + i.courier + (deliveredRevenue * i.codPct) / 100
  const deliveredMargin = deliveredRevenue - deliveredCost
  const returnLoss = i.courier + i.returnFee + i.packaging
  const beforeAds = d * deliveredMargin - r * returnLoss
  const perPlaced = beforeAds - i.cpa
  const perDelivered = d > 0 ? perPlaced / d : 0
  const revenuePerPlaced = d * deliveredRevenue
  const margin = revenuePerPlaced > 0 ? perPlaced / revenuePerPlaced : 0
  const breakEvenCpa = beforeAds
  const roas = i.cpa > 0 ? (d * i.price) / i.cpa : 0
  const breakEvenRoas = breakEvenCpa > 0 ? (d * i.price) / breakEvenCpa : Infinity
  // What 5 points fewer returns would be worth
  const r2 = Math.max(0, r - 0.05)
  const perPlacedFewerReturns = (1 - r2) * deliveredMargin - r2 * returnLoss - i.cpa
  return {
    d, r, deliveredMargin, returnLoss, beforeAds, perPlaced, perDelivered, margin, breakEvenCpa, roas, breakEvenRoas,
    monthly: perPlaced * i.orders,
    returnCostMonthly: r * returnLoss * i.orders,
    adMonthly: i.cpa * i.orders,
    fewerReturnsGain: (perPlacedFewerReturns - perPlaced) * i.orders,
    delivered: Math.round(i.orders * d),
  }
}

export function ProfitCalculator({ close }: { close: () => void }) {
  const [inp, setInp] = useState<Inputs>(DEFAULTS)
  const res = useMemo(() => calc(inp), [inp])
  const set = (k: keyof Inputs, v: string) => setInp((s) => ({ ...s, [k]: Math.max(0, Number(v) || 0) }))
  const healthy = res.margin >= 0.15
  const tone = res.perPlaced < 0 ? 'bad' : healthy ? 'good' : 'ok'

  return (
    <Dialog overline="Free tool · Bangladesh e-commerce · COD" title="E-commerce Profit Calculator" onClose={close} wide progress={1}>
      <p className="muted">How much do you really make per order after courier, COD fee, returns and ads? Change any number — results update instantly.</p>

      <div className="calcGrid">
        <div className="inputs">
          {FIELDS.map((f) => (
            <label key={f.key} className="numField">
              <span>
                <b>{f.label}</b>
                <small>{f.hint}</small>
              </span>
              <span className="numBox">
                {f.unit === '৳' && <i>৳</i>}
                <input type="number" inputMode="decimal" min={0} step={f.step ?? 1} value={inp[f.key]} onChange={(e) => set(f.key, e.target.value)} aria-label={f.label} />
                {f.unit === '%' && <i>%</i>}
              </span>
            </label>
          ))}
          <button className="textBtn" onClick={() => setInp(DEFAULTS)}>
            <RotateCcw size={13} /> Reset example numbers
          </button>
        </div>

        <div className="results">
          <div className={`hero-number ${tone}`}>
            <p className="overline">Profit per order placed</p>
            <p className="big">{bdt(res.perPlaced)}</p>
            <p className="muted">
              {res.perPlaced < 0
                ? 'You lose money on every order. Returns and ad cost are eating the margin.'
                : `${(res.margin * 100).toFixed(1)}% net margin · ${bdt(res.perDelivered)} per delivered order`}
            </p>
          </div>

          <div className="kpis">
            <div><small>Monthly profit</small><b className={res.monthly < 0 ? 'neg' : ''}>{bdt(res.monthly)}</b></div>
            <div><small>Max ad cost per order</small><b>{bdt(Math.max(0, res.breakEvenCpa))}</b></div>
            <div><small>Your ROAS</small><b>{res.roas ? `${res.roas.toFixed(2)}×` : '—'}</b></div>
            <div><small>Break-even ROAS</small><b>{isFinite(res.breakEvenRoas) ? `${res.breakEvenRoas.toFixed(2)}×` : 'Not possible'}</b></div>
          </div>

          <table className="yolo-table">
            <tbody>
              <tr><td>Margin on a delivered order (before ads)</td><td className="num">{bdt(res.deliveredMargin)}</td></tr>
              <tr><td>Loss on each returned order</td><td className="num neg">−{bdt(res.returnLoss)}</td></tr>
              <tr><td>Delivered orders per month</td><td className="num">{res.delivered.toLocaleString('en-IN')}</td></tr>
              <tr><td>Monthly cost of returns</td><td className="num neg">−{bdt(res.returnCostMonthly)}</td></tr>
              <tr><td>Monthly ad spend</td><td className="num">{bdt(res.adMonthly)}</td></tr>
            </tbody>
          </table>

          <div className="insights">
            <p>
              💡 Cutting returns by 5 points (to {Math.max(0, inp.returnPct - 5)}%) adds <b>{bdt(res.fewerReturnsGain)}</b> a month — usually by confirming orders on the phone before shipping.
            </p>
            <p>
              📣 You can pay up to <b>{bdt(Math.max(0, res.breakEvenCpa))}</b> in ads per order and still break even.{' '}
              {inp.cpa > res.breakEvenCpa ? 'Your current ad cost is above that line.' : `You have ${bdt(res.breakEvenCpa - inp.cpa)} of headroom.`}
            </p>
          </div>
        </div>
      </div>

      <LeadForm
        tool="ecommerce-profit-calculator"
        title="Want a lower return rate and cheaper orders?"
        text="The YOLO Studio runs Meta ads and Shopify stores for Bangladeshi brands. Share your numbers and we'll send 3 concrete fixes for your store — free."
        button="Get my 3 fixes"
        summary={`Profit/order ${bdt(res.perPlaced)}, margin ${(res.margin * 100).toFixed(1)}%, returns ${inp.returnPct}%, CPA ${bdt(inp.cpa)}, ${inp.orders} orders/mo`}
        data={{ inputs: inp, profitPerOrder: Math.round(res.perPlaced), monthly: Math.round(res.monthly), breakEvenCpa: Math.round(res.breakEvenCpa) }}
      />
    </Dialog>
  )
}

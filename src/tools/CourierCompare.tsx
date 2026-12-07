import { useEffect, useMemo, useState } from 'react'
import { ChevronDown, RotateCcw } from 'lucide-react'
import { Dialog, LeadForm, NumField, bdt } from '../ui'

/**
 * Courier Charge Compare — delivery + COD + return cost of the same parcel across
 * Bangladeshi couriers, blended over the seller's own zone mix. Runs in the browser;
 * edited rates are kept on this device only.
 */

type Zone = 'inside' | 'sub' | 'outside'
const ZONES: { key: Zone; label: string }[] = [
  { key: 'inside', label: 'Inside Dhaka' },
  { key: 'sub', label: 'Dhaka suburbs' },
  { key: 'outside', label: 'Outside Dhaka' },
]

/** Charge up to 0.5 kg, up to 1 kg, up to 2 kg, then per extra kg; COD % of amount collected. */
type ZoneRate = { half: number; one: number; two: number; extra: number; cod: number }
type Courier = { id: string; name: string; returnPct: number; zones: Record<Zone, ZoneRate> }

/**
 * Starting rates only. Couriers give every merchant their own rate card, so these are meant
 * to be edited. Pathao, Paperfly and eCourier follow their published pages; Steadfast and RedX
 * use the rates YOLO sees in practice (৳60 inside Dhaka, ৳150 outside). Reviewed December 2026.
 */
export const RATES_REVIEWED = 'December 2026'
export const DEFAULT_COURIERS: Courier[] = [
  { id: 'pathao', name: 'Pathao', returnPct: 0, zones: { inside: { half: 60, one: 70, two: 90, extra: 15, cod: 1 }, sub: { half: 80, one: 100, two: 130, extra: 25, cod: 1 }, outside: { half: 110, one: 130, two: 170, extra: 25, cod: 1 } } },
  { id: 'steadfast', name: 'Steadfast', returnPct: 0, zones: { inside: { half: 60, one: 70, two: 90, extra: 15, cod: 1 }, sub: { half: 100, one: 100, two: 120, extra: 20, cod: 1 }, outside: { half: 150, one: 150, two: 170, extra: 20, cod: 1 } } },
  { id: 'redx', name: 'RedX', returnPct: 0, zones: { inside: { half: 60, one: 70, two: 90, extra: 15, cod: 1 }, sub: { half: 100, one: 100, two: 120, extra: 20, cod: 1 }, outside: { half: 150, one: 150, two: 170, extra: 20, cod: 1 } } },
  { id: 'paperfly', name: 'Paperfly', returnPct: 0, zones: { inside: { half: 70, one: 70, two: 90, extra: 20, cod: 0 }, sub: { half: 110, one: 110, two: 130, extra: 20, cod: 1 }, outside: { half: 130, one: 130, two: 150, extra: 20, cod: 1 } } },
  { id: 'ecourier', name: 'eCourier', returnPct: 0, zones: { inside: { half: 80, one: 80, two: 110, extra: 30, cod: 1 }, sub: { half: 130, one: 130, two: 160, extra: 30, cod: 2 }, outside: { half: 160, one: 160, two: 190, extra: 30, cod: 2 } } },
]

type Inputs = { weight: number; cod: number; inside: number; sub: number; outside: number; returnPct: number; orders: number }
const DEFAULTS: Inputs = { weight: 0.5, cod: 1300, inside: 40, sub: 10, outside: 50, returnPct: 20, orders: 600 }

export function deliveryCharge(z: ZoneRate, kg: number) {
  if (kg <= 0.5) return z.half
  if (kg <= 1) return z.one
  if (kg <= 2) return z.two
  return z.two + Math.ceil(kg - 2) * z.extra
}

export function compare(couriers: Courier[], i: Inputs) {
  const total = i.inside + i.sub + i.outside
  const share: Record<Zone, number> = total > 0 ? { inside: i.inside / total, sub: i.sub / total, outside: i.outside / total } : { inside: 1, sub: 0, outside: 0 }
  const r = Math.min(Math.max(i.returnPct, 0), 95) / 100
  const rows = couriers.map((c) => {
    const perZone = {} as Record<Zone, number>
    let blended = 0
    for (const { key } of ZONES) {
      const z = c.zones[key]
      const delivery = deliveryCharge(z, i.weight)
      // Delivered: delivery + COD fee. Returned: delivery + return charge, no COD collected.
      const cost = (1 - r) * (delivery + (i.cod * z.cod) / 100) + r * delivery * (1 + c.returnPct / 100)
      perZone[key] = cost
      blended += share[key] * cost
    }
    return { id: c.id, name: c.name, perZone, blended, monthly: blended * i.orders }
  })
  return { rows: [...rows].sort((a, b) => a.blended - b.blended), mixOk: total > 0 }
}

const STORE = 'yolo-courier-rates'
function loadRates(): Courier[] {
  try {
    const saved = JSON.parse(localStorage.getItem(STORE) || 'null')
    if (Array.isArray(saved) && saved.length === DEFAULT_COURIERS.length && saved.every((c, n) => c?.id === DEFAULT_COURIERS[n].id && c.zones?.outside)) return saved
  } catch {}
  return DEFAULT_COURIERS
}

const RATE_COLS: { key: keyof ZoneRate; label: string }[] = [
  { key: 'half', label: '≤0.5 kg' },
  { key: 'one', label: '≤1 kg' },
  { key: 'two', label: '≤2 kg' },
  { key: 'extra', label: '+ per kg' },
  { key: 'cod', label: 'COD %' },
]

export function CourierCompare({ close }: { close: () => void }) {
  const [inp, setInp] = useState<Inputs>(DEFAULTS)
  const [couriers, setCouriers] = useState<Courier[]>(loadRates)
  const [editing, setEditing] = useState(false)
  const edited = couriers !== DEFAULT_COURIERS
  useEffect(() => {
    try {
      if (edited) localStorage.setItem(STORE, JSON.stringify(couriers))
      else localStorage.removeItem(STORE)
    } catch {}
  }, [couriers, edited])

  const res = useMemo(() => compare(couriers, inp), [couriers, inp])
  const best = res.rows[0]
  const worst = res.rows[res.rows.length - 1]
  const set = (k: keyof Inputs) => (v: number) => setInp((s) => ({ ...s, [k]: v }))
  const num = (v: string) => Math.max(0, Number(v) || 0)
  const setRate = (id: string, zone: Zone, key: keyof ZoneRate, v: string) =>
    setCouriers((cs) => cs.map((c) => (c.id === id ? { ...c, zones: { ...c.zones, [zone]: { ...c.zones[zone], [key]: num(v) } } } : c)))
  const setReturn = (id: string, v: string) => setCouriers((cs) => cs.map((c) => (c.id === id ? { ...c, returnPct: num(v) } : c)))

  return (
    <Dialog overline="Free tool · Bangladesh e-commerce · Delivery" title="Courier Charge Compare" onClose={close} wide progress={1}>
      <p className="muted">The cheapest courier inside Dhaka is rarely the cheapest for your whole order mix. Compare delivery, COD fee and return cost for the same parcel.</p>

      <div className="calcGrid">
        <div className="inputs">
          <NumField label="Parcel weight" hint="Packed weight of a typical order" unit="kg" step={0.1} value={inp.weight} onChange={set('weight')} />
          <NumField label="Amount collected (COD)" hint="Product price + delivery charge the rider collects" unit="৳" value={inp.cod} onChange={set('cod')} />
          <NumField label="Orders inside Dhaka" hint="Share of your orders — the three need not add to 100" unit="%" value={inp.inside} onChange={set('inside')} />
          <NumField label="Orders to Dhaka suburbs" hint="Savar, Gazipur, Narayanganj, Keraniganj…" unit="%" value={inp.sub} onChange={set('sub')} />
          <NumField label="Orders outside Dhaka" hint="Every other district" unit="%" value={inp.outside} onChange={set('outside')} />
          <NumField label="Return / cancel rate" hint="Share of shipped orders that come back" unit="%" value={inp.returnPct} onChange={set('returnPct')} />
          <NumField label="Orders per month" hint="Parcels handed to the courier" unit="#" value={inp.orders} onChange={set('orders')} />
          <button className="textBtn" onClick={() => setInp(DEFAULTS)}>
            <RotateCcw size={13} /> Reset example numbers
          </button>
        </div>

        <div className="results">
          <div className="hero-number good">
            <p className="overline">Cheapest for your mix</p>
            <p className="big">{best.name}</p>
            <p className="muted">
              {bdt(best.blended)} per parcel · {bdt(best.monthly)} a month
              {worst.monthly - best.monthly >= 1 ? ` · ${bdt(worst.monthly - best.monthly)} less than ${worst.name}` : ''}
            </p>
          </div>

          <div className="tableWrap">
            <table className="yolo-table rateTable">
              <thead>
                <tr>
                  <th>Courier</th>
                  {ZONES.map((z) => <th key={z.key} className="num">{z.label}</th>)}
                  <th className="num">Your mix</th>
                  <th className="num">Per month</th>
                </tr>
              </thead>
              <tbody>
                {res.rows.map((row, n) => (
                  <tr key={row.id} className={n === 0 ? 'best' : ''}>
                    <td>{row.name}</td>
                    {ZONES.map((z) => <td key={z.key} className="num">{bdt(row.perZone[z.key])}</td>)}
                    <td className="num">{bdt(row.blended)}</td>
                    <td className="num">{bdt(row.monthly)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="muted small">
            Cost per parcel sent = delivery charge + COD fee on delivered orders + return charge on returned ones.
            {edited ? ' Using your saved rates.' : ` Starting rates, reviewed ${RATES_REVIEWED} — every merchant gets their own rate card, so put yours in below.`}
          </p>
        </div>
      </div>

      <div className="rateEditor">
        <button className="textBtn" onClick={() => setEditing((e) => !e)} aria-expanded={editing}>
          <ChevronDown size={14} style={{ transform: editing ? 'rotate(180deg)' : undefined }} /> {editing ? 'Hide rate cards' : 'Edit rate cards to match your merchant panel'}
        </button>
        {editing && (
          <>
            <div className="rateCards">
              {couriers.map((c) => (
                <div className="rateCard" key={c.id}>
                  <h4>{c.name}</h4>
                  <table>
                    <thead>
                      <tr>
                        <th />
                        {RATE_COLS.map((col) => <th key={col.key}>{col.label}</th>)}
                      </tr>
                    </thead>
                    <tbody>
                      {ZONES.map((z) => (
                        <tr key={z.key}>
                          <td>{z.label}</td>
                          {RATE_COLS.map((col) => (
                            <td key={col.key}>
                              <input type="number" inputMode="decimal" min={0} step={col.key === 'cod' ? 0.1 : 1} value={c.zones[z.key][col.key]} onChange={(e) => setRate(c.id, z.key, col.key, e.target.value)} aria-label={`${c.name} ${z.label} ${col.label}`} />
                            </td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  <label>
                    Return charge, % of delivery charge
                    <input type="number" inputMode="decimal" min={0} value={c.returnPct} onChange={(e) => setReturn(c.id, e.target.value)} aria-label={`${c.name} return charge percent`} />
                  </label>
                </div>
              ))}
            </div>
            <p className="muted small">Your rates are saved on this device only.</p>
            {edited && (
              <button className="textBtn" onClick={() => setCouriers(DEFAULT_COURIERS)}>
                <RotateCcw size={13} /> Reset to starting rates
              </button>
            )}
          </>
        )}
      </div>

      <LeadForm
        tool="courier-charge-compare"
        title="Delivery eating your margin?"
        text="The YOLO Studio runs Shopify stores and Meta ads for Bangladeshi brands. Share your numbers and we'll send 3 concrete ways to cut delivery and return cost — free."
        button="Get my 3 fixes"
        summary={`Cheapest ${best.name} at ${bdt(best.blended)}/parcel, ${inp.weight} kg, COD ${bdt(inp.cod)}, returns ${inp.returnPct}%, ${inp.orders} orders/mo`}
        data={{ inputs: inp, ranking: res.rows.map((r) => ({ courier: r.name, perParcel: Math.round(r.blended) })), customRates: edited }}
      />
    </Dialog>
  )
}

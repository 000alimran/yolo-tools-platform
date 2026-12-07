import { useEffect, useMemo, useRef, useState } from 'react'
import { ImagePlus, Plus, Printer, RotateCcw, Trash2, X } from 'lucide-react'
import { CopyButton, Dialog, useCopy } from '../ui'
import { amountInBangla, amountInEnglish, groupIndian, toBanglaDigits } from '../lib/amountWords'

/**
 * টাকা কথায় + Invoice / Quotation maker — amount in words (Bangla & English, lakh/crore) and a printable A4
 * invoice, quotation or money receipt in BDT. Everything stays in the browser; business details are remembered locally.
 */

type Item = { id: number; desc: string; qty: number; rate: number }
type Doc = {
  kind: 'Invoice' | 'Quotation' | 'Money Receipt'
  number: string
  date: string
  due: string
  fromName: string
  fromDetails: string
  toName: string
  toDetails: string
  items: Item[]
  discount: number
  discountType: 'amount' | 'percent'
  vat: number
  paid: number
  payment: string
  notes: string
  words: 'en' | 'bn' | 'both'
  credit: boolean
}

const today = () => new Date().toISOString().slice(0, 10)
const plus = (d: string, days: number) => {
  const t = new Date(d)
  t.setDate(t.getDate() + days)
  return t.toISOString().slice(0, 10)
}
const STORE = 'yolo-invoice-business'
const blank = (): Doc => ({
  kind: 'Invoice',
  number: `INV-${new Date().getFullYear()}-001`,
  date: today(),
  due: plus(today(), 7),
  fromName: '',
  fromDetails: '',
  toName: '',
  toDetails: '',
  items: [{ id: 1, desc: '', qty: 1, rate: 0 }],
  discount: 0,
  discountType: 'amount',
  vat: 0,
  paid: 0,
  payment: 'bKash (Merchant): 01XXXXXXXXX\nBank: Account name, A/C no., Bank, Branch, Routing no.',
  notes: 'Thank you for your business.',
  words: 'both',
  credit: true,
})
const fmtDate = (d: string) => (d ? new Date(d).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }) : '')
const tk = (n: number) => `৳ ${groupIndian(Math.round(n * 100) / 100)}`

export function InvoiceMaker({ close }: { close: () => void }) {
  const [quick, setQuick] = useState('125000')
  const [doc, setDoc] = useState<Doc>(() => {
    const d = blank()
    try {
      const saved = JSON.parse(localStorage.getItem(STORE) || '{}')
      return { ...d, ...saved }
    } catch {
      return d
    }
  })
  const [logo, setLogo] = useState<string>(() => {
    try {
      return localStorage.getItem(`${STORE}-logo`) || ''
    } catch {
      return ''
    }
  })
  const logoInput = useRef<HTMLInputElement>(null)
  const [copied, copy] = useCopy()
  const set = <K extends keyof Doc>(k: K, v: Doc[K]) => setDoc((d) => ({ ...d, [k]: v }))

  useEffect(() => {
    try {
      localStorage.setItem(STORE, JSON.stringify({ fromName: doc.fromName, fromDetails: doc.fromDetails, payment: doc.payment, notes: doc.notes, vat: doc.vat, words: doc.words, credit: doc.credit }))
    } catch {}
  }, [doc.fromName, doc.fromDetails, doc.payment, doc.notes, doc.vat, doc.words, doc.credit])

  const totals = useMemo(() => {
    const sub = doc.items.reduce((a, i) => a + (i.qty || 0) * (i.rate || 0), 0)
    const disc = doc.discountType === 'percent' ? (sub * doc.discount) / 100 : doc.discount
    const afterDisc = Math.max(0, sub - disc)
    const vat = (afterDisc * doc.vat) / 100
    const total = afterDisc + vat
    return { sub, disc, vat, total, due: Math.max(0, total - doc.paid) }
  }, [doc])

  const q = Number(quick.replace(/[^\d.]/g, '')) || 0
  const payable = doc.kind === 'Money Receipt' ? doc.paid || totals.total : totals.due > 0 && doc.paid ? totals.due : totals.total
  const updateItem = (id: number, patch: Partial<Item>) => set('items', doc.items.map((i) => (i.id === id ? { ...i, ...patch } : i)))

  return (
    <Dialog overline="Free tool · Invoices · Cheques · Bangladesh" title="টাকা কথায় + Invoice Maker" onClose={close} wide progress={1}>
      {/* Quick converter */}
      <div className="wordsQuick">
        <label className="field">
          <span className="takaSign">৳</span>
          <input inputMode="decimal" value={quick} onChange={(e) => setQuick(e.target.value)} aria-label="Amount" placeholder="Type an amount, e.g. 125000" />
        </label>
        <div className="wordsOut">
          <div>
            <small className="overline" lang="bn">বাংলায়</small>
            <p lang="bn">{q ? amountInBangla(q) : '—'}</p>
            <small className="muted">{q ? `${toBanglaDigits(groupIndian(q))} টাকা` : ''}</small>
          </div>
          <CopyButton text={q ? amountInBangla(q) : ''} label="Copy" id="bn" copied={copied} copy={copy} />
          <div>
            <small className="overline">In English</small>
            <p>{q ? amountInEnglish(q) : '—'}</p>
            <small className="muted">{q ? `Tk ${groupIndian(q)}${q >= 1e6 ? ` · ${+(q / 1e6).toFixed(2)} million` : ''}` : ''}</small>
          </div>
          <CopyButton text={q ? amountInEnglish(q) : ''} label="Copy" id="en" copied={copied} copy={copy} />
        </div>
      </div>

      {/* Invoice builder */}
      <div className="invGrid">
        <div className="invForm">
          <div className="seg">
            {(['Invoice', 'Quotation', 'Money Receipt'] as const).map((k) => (
              <button key={k} className={doc.kind === k ? 'on' : ''} onClick={() => setDoc((d) => ({ ...d, kind: k, number: d.number.replace(/^(INV|QT|MR)/, k === 'Invoice' ? 'INV' : k === 'Quotation' ? 'QT' : 'MR') }))}>{k}</button>
            ))}
          </div>
          <div className="row3">
            <label><span className="overline">Number</span><input className="input" value={doc.number} onChange={(e) => set('number', e.target.value)} /></label>
            <label><span className="overline">Date</span><input className="input" type="date" value={doc.date} onChange={(e) => set('date', e.target.value)} /></label>
            <label><span className="overline">{doc.kind === 'Quotation' ? 'Valid until' : 'Due'}</span><input className="input" type="date" value={doc.due} onChange={(e) => set('due', e.target.value)} /></label>
          </div>

          <fieldset>
            <legend className="overline">From (saved on this device)</legend>
            <div className="fromRow">
              <button className="logoPick" onClick={() => logoInput.current?.click()} aria-label="Upload logo">
                {logo ? <img src={logo} alt="" /> : <ImagePlus size={18} />}
              </button>
              {logo && <button className="textBtn" onClick={() => { setLogo(''); try { localStorage.removeItem(`${STORE}-logo`) } catch {} }}><X size={12} /> logo</button>}
              <input className="input" placeholder="Business name" value={doc.fromName} onChange={(e) => set('fromName', e.target.value)} />
            </div>
            <textarea className="input" rows={3} placeholder="Address, phone, email, BIN/TIN" value={doc.fromDetails} onChange={(e) => set('fromDetails', e.target.value)} />
          </fieldset>
          <fieldset>
            <legend className="overline">Bill to</legend>
            <input className="input" placeholder="Client / company name" value={doc.toName} onChange={(e) => set('toName', e.target.value)} />
            <textarea className="input" rows={2} placeholder="Address, phone, email" value={doc.toDetails} onChange={(e) => set('toDetails', e.target.value)} />
          </fieldset>

          <fieldset>
            <legend className="overline">Items</legend>
            {doc.items.map((it) => (
              <div className="itemRow" key={it.id}>
                <input className="input" placeholder="Description" value={it.desc} onChange={(e) => updateItem(it.id, { desc: e.target.value })} />
                <input className="input num" type="number" min={0} value={it.qty} onChange={(e) => updateItem(it.id, { qty: +e.target.value })} aria-label="Quantity" />
                <input className="input num" type="number" min={0} value={it.rate} onChange={(e) => updateItem(it.id, { rate: +e.target.value })} aria-label="Rate" />
                <button className="iconBtn" onClick={() => set('items', doc.items.length > 1 ? doc.items.filter((x) => x.id !== it.id) : doc.items)} aria-label="Remove item"><Trash2 size={15} /></button>
              </div>
            ))}
            <button className="chipBtn" onClick={() => set('items', [...doc.items, { id: Date.now(), desc: '', qty: 1, rate: 0 }])}><Plus size={13} /> Add item</button>
          </fieldset>

          <div className="row3">
            <label>
              <span className="overline">Discount</span>
              <span className="phoneRow">
                <input className="input" type="number" min={0} value={doc.discount} onChange={(e) => set('discount', +e.target.value)} />
                <select className="select" value={doc.discountType} onChange={(e) => set('discountType', e.target.value as Doc['discountType'])}><option value="amount">৳</option><option value="percent">%</option></select>
              </span>
            </label>
            <label><span className="overline">VAT %</span><input className="input" type="number" min={0} value={doc.vat} onChange={(e) => set('vat', +e.target.value)} /></label>
            <label><span className="overline">{doc.kind === 'Money Receipt' ? 'Amount received' : 'Advance paid'}</span><input className="input" type="number" min={0} value={doc.paid} onChange={(e) => set('paid', +e.target.value)} /></label>
          </div>
          <label className="ctl"><span className="overline">Payment details</span><textarea className="input" rows={3} value={doc.payment} onChange={(e) => set('payment', e.target.value)} /></label>
          <label className="ctl"><span className="overline">Notes / terms</span><textarea className="input" rows={2} value={doc.notes} onChange={(e) => set('notes', e.target.value)} /></label>
          <div className="ctl two">
            <label>
              <span className="overline">Amount in words</span>
              <select className="select" value={doc.words} onChange={(e) => set('words', e.target.value as Doc['words'])}>
                <option value="both">English + বাংলা</option><option value="en">English</option><option value="bn">বাংলা</option>
              </select>
            </label>
            <label className="check">
              <input type="checkbox" checked={doc.credit} onChange={(e) => set('credit', e.target.checked)} />
              <span><b>Footer credit</b><small>"Made with YOLO Tools"</small></span>
            </label>
          </div>
          <div className="tActions">
            <button className="yolo-btn" onClick={() => window.print()}><Printer size={16} /> Download PDF / Print</button>
            <button className="yolo-btn yolo-btn--ghost" onClick={() => setDoc((d) => ({ ...blank(), fromName: d.fromName, fromDetails: d.fromDetails, payment: d.payment, notes: d.notes, vat: d.vat, words: d.words, credit: d.credit }))}><RotateCcw size={16} /> New</button>
          </div>
        </div>

        {/* A4 preview — the only thing that prints */}
        <div className="paperWrap">
          <article className="paper" id="invoice-paper">
            <header>
              <div>
                {logo && <img src={logo} alt="" className="pLogo" />}
                <h4>{doc.fromName || 'Your Business Name'}</h4>
                <p className="pre">{doc.fromDetails || 'Address · Phone · Email'}</p>
              </div>
              <div className="pMeta">
                <h3>{doc.kind.toUpperCase()}</h3>
                <p><span>No.</span> {doc.number}</p>
                <p><span>Date</span> {fmtDate(doc.date)}</p>
                {doc.kind !== 'Money Receipt' && doc.due && <p><span>{doc.kind === 'Quotation' ? 'Valid until' : 'Due'}</span> {fmtDate(doc.due)}</p>}
              </div>
            </header>
            <section className="pTo">
              <small>{doc.kind === 'Money Receipt' ? 'Received from' : doc.kind === 'Quotation' ? 'Prepared for' : 'Bill to'}</small>
              <b>{doc.toName || 'Client name'}</b>
              {doc.toDetails && <p className="pre">{doc.toDetails}</p>}
            </section>
            <table>
              <thead><tr><th>#</th><th>Description</th><th>Qty</th><th>Rate</th><th>Amount</th></tr></thead>
              <tbody>
                {doc.items.map((it, i) => (
                  <tr key={it.id}><td>{i + 1}</td><td>{it.desc || '—'}</td><td>{it.qty}</td><td>{tk(it.rate)}</td><td>{tk(it.qty * it.rate)}</td></tr>
                ))}
              </tbody>
            </table>
            <div className="pTotals">
              <p><span>Subtotal</span><b>{tk(totals.sub)}</b></p>
              {totals.disc > 0 && <p><span>Discount{doc.discountType === 'percent' ? ` (${doc.discount}%)` : ''}</span><b>− {tk(totals.disc)}</b></p>}
              {doc.vat > 0 && <p><span>VAT ({doc.vat}%)</span><b>{tk(totals.vat)}</b></p>}
              <p className="grand"><span>Total</span><b>{tk(totals.total)}</b></p>
              {doc.paid > 0 && doc.kind !== 'Money Receipt' && <p><span>Advance paid</span><b>− {tk(doc.paid)}</b></p>}
              {doc.paid > 0 && doc.kind !== 'Money Receipt' && <p className="grand"><span>Balance due</span><b>{tk(totals.due)}</b></p>}
              {doc.kind === 'Money Receipt' && <p className="grand"><span>Received</span><b>{tk(doc.paid || totals.total)}</b></p>}
            </div>
            <section className="pWords">
              <small>{doc.kind === 'Money Receipt' ? 'Amount received in words' : 'Amount in words'}</small>
              {doc.words !== 'bn' && <p>{amountInEnglish(payable)}</p>}
              {doc.words !== 'en' && <p lang="bn">{amountInBangla(payable)}</p>}
            </section>
            {doc.payment && doc.kind !== 'Money Receipt' && <section><small>Payment details</small><p className="pre">{doc.payment}</p></section>}
            {doc.notes && <section><small>Notes</small><p className="pre">{doc.notes}</p></section>}
            <footer>
              <div className="sign"><i /> Authorised signature</div>
              {doc.credit && <small>Made with YOLO Tools · tools.theyolostudio.com</small>}
            </footer>
          </article>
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
          img.onload = () => {
            const c = document.createElement('canvas')
            const s = Math.min(1, 320 / Math.max(img.width, img.height))
            c.width = Math.round(img.width * s)
            c.height = Math.round(img.height * s)
            c.getContext('2d')!.drawImage(img, 0, 0, c.width, c.height)
            const url = c.toDataURL('image/png')
            setLogo(url)
            try {
              localStorage.setItem(`${STORE}-logo`, url)
            } catch {}
          }
          img.src = URL.createObjectURL(f)
          e.target.value = ''
        }}
      />
    </Dialog>
  )
}

/** Amount in words for Bangladeshi invoices and cheques — Bangla and English, lakh/crore (or million) system. */

const BN_0_99 = [
  'শূন্য', 'এক', 'দুই', 'তিন', 'চার', 'পাঁচ', 'ছয়', 'সাত', 'আট', 'নয়',
  'দশ', 'এগারো', 'বারো', 'তেরো', 'চৌদ্দ', 'পনেরো', 'ষোলো', 'সতেরো', 'আঠারো', 'উনিশ',
  'বিশ', 'একুশ', 'বাইশ', 'তেইশ', 'চব্বিশ', 'পঁচিশ', 'ছাব্বিশ', 'সাতাশ', 'আটাশ', 'ঊনত্রিশ',
  'ত্রিশ', 'একত্রিশ', 'বত্রিশ', 'তেত্রিশ', 'চৌত্রিশ', 'পঁয়ত্রিশ', 'ছত্রিশ', 'সাঁইত্রিশ', 'আটত্রিশ', 'ঊনচল্লিশ',
  'চল্লিশ', 'একচল্লিশ', 'বিয়াল্লিশ', 'তেতাল্লিশ', 'চুয়াল্লিশ', 'পঁয়তাল্লিশ', 'ছেচল্লিশ', 'সাতচল্লিশ', 'আটচল্লিশ', 'ঊনপঞ্চাশ',
  'পঞ্চাশ', 'একান্ন', 'বায়ান্ন', 'তিপ্পান্ন', 'চুয়ান্ন', 'পঞ্চান্ন', 'ছাপ্পান্ন', 'সাতান্ন', 'আটান্ন', 'ঊনষাট',
  'ষাট', 'একষট্টি', 'বাষট্টি', 'তেষট্টি', 'চৌষট্টি', 'পঁয়ষট্টি', 'ছেষট্টি', 'সাতষট্টি', 'আটষট্টি', 'ঊনসত্তর',
  'সত্তর', 'একাত্তর', 'বাহাত্তর', 'তিয়াত্তর', 'চুয়াত্তর', 'পঁচাত্তর', 'ছিয়াত্তর', 'সাতাত্তর', 'আটাত্তর', 'ঊনআশি',
  'আশি', 'একাশি', 'বিরাশি', 'তিরাশি', 'চুরাশি', 'পঁচাশি', 'ছিয়াশি', 'সাতাশি', 'অষ্টাশি', 'ঊননব্বই',
  'নব্বই', 'একানব্বই', 'বিরানব্বই', 'তিরানব্বই', 'চুরানব্বই', 'পঁচানব্বই', 'ছিয়ানব্বই', 'সাতানব্বই', 'আটানব্বই', 'নিরানব্বই',
]
const BN_DIGITS = '০১২৩৪৫৬৭৮৯'
const EN_ONES = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen']
const EN_TENS = ['', '', 'twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety']

export const toBanglaDigits = (s: string) => s.replace(/\d/g, (d) => BN_DIGITS[+d])

/** 1,25,00,000 style grouping (lakh/crore). */
export function groupIndian(n: number) {
  const [int, dec] = Math.abs(n).toFixed(2).split('.')
  const last3 = int.slice(-3)
  const rest = int.slice(0, -3).replace(/\B(?=(\d{2})+(?!\d))/g, ',')
  return `${n < 0 ? '-' : ''}${rest ? rest + ',' : ''}${last3}${dec !== '00' ? '.' + dec : ''}`
}

// ---------------- Bangla

function bnBelow100(n: number) {
  return BN_0_99[n]
}
function bnBelowCrore(n: number): string {
  const parts: string[] = []
  const lakh = Math.floor(n / 1e5), thousand = Math.floor((n % 1e5) / 1000), hundred = Math.floor((n % 1000) / 100), rest = n % 100
  if (lakh) parts.push(`${bnBelow100(lakh)} লক্ষ`)
  if (thousand) parts.push(`${bnBelow100(thousand)} হাজার`)
  if (hundred) parts.push(`${bnBelow100(hundred)} শত`)
  if (rest) parts.push(bnBelow100(rest))
  return parts.join(' ')
}
export function bnWords(n: number): string {
  n = Math.floor(Math.abs(n))
  if (n === 0) return BN_0_99[0]
  const crore = Math.floor(n / 1e7), below = n % 1e7
  const parts: string[] = []
  if (crore) parts.push(`${bnWords(crore)} কোটি`)
  if (below) parts.push(bnBelowCrore(below))
  return parts.join(' ')
}

// ---------------- English

function enBelow100(n: number) {
  return n < 20 ? EN_ONES[n] : EN_TENS[Math.floor(n / 10)] + (n % 10 ? '-' + EN_ONES[n % 10] : '')
}
function enBelow1000(n: number) {
  const h = Math.floor(n / 100), r = n % 100
  return [h ? `${EN_ONES[h]} hundred` : '', r ? enBelow100(r) : ''].filter(Boolean).join(' ')
}
function enIndian(n: number): string {
  if (n === 0) return 'zero'
  const crore = Math.floor(n / 1e7), lakh = Math.floor((n % 1e7) / 1e5), thousand = Math.floor((n % 1e5) / 1000), rest = n % 1000
  return [crore ? `${enIndian(crore)} crore` : '', lakh ? `${enBelow100(lakh)} lakh` : '', thousand ? `${enBelow100(thousand)} thousand` : '', rest ? enBelow1000(rest) : ''].filter(Boolean).join(' ')
}
function enInternational(n: number): string {
  if (n === 0) return 'zero'
  const scales = ['', 'thousand', 'million', 'billion', 'trillion']
  const out: string[] = []
  for (let i = 0; n > 0 && i < scales.length; i++, n = Math.floor(n / 1000)) {
    const chunk = n % 1000
    if (chunk) out.unshift(`${enBelow1000(chunk)}${scales[i] ? ' ' + scales[i] : ''}`)
  }
  return out.join(' ')
}
const title = (s: string) => s.replace(/(^|[\s-])([a-z])/g, (_, a, b) => a + b.toUpperCase())

// ---------------- Money

export type WordsOptions = { currency?: 'BDT' | 'USD'; system?: 'indian' | 'international' }

export function amountInBangla(amount: number) {
  if (!isFinite(amount)) return ''
  const taka = Math.floor(Math.abs(amount)), paisa = Math.round((Math.abs(amount) - taka) * 100)
  const neg = amount < 0 ? 'ঋণাত্মক ' : ''
  return `${neg}${bnWords(taka)} টাকা${paisa ? ` ${bnWords(paisa)} পয়সা` : ''} মাত্র`
}

export function amountInEnglish(amount: number, { currency = 'BDT', system = 'indian' }: WordsOptions = {}) {
  if (!isFinite(amount)) return ''
  const whole = Math.floor(Math.abs(amount)), cents = Math.round((Math.abs(amount) - whole) * 100)
  const words = (system === 'indian' ? enIndian : enInternational)(whole)
  const [major, minor] = currency === 'USD' ? ['Dollars', 'Cents'] : ['Taka', 'Paisa']
  return title(`${amount < 0 ? 'minus ' : ''}${words}`) + ` ${major}${cents ? ` and ${title(enBelow100(cents))} ${minor}` : ''} Only`
}

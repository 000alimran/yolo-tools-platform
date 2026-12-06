/**
 * POST /api/lead  { name?, email, phone?, tool, summary?, data? }
 *
 * Lead capture for every public tool. Forwards to a GoHighLevel inbound webhook
 * (env GHL_WEBHOOK_URL) so the lead lands in the YOLO pipeline, tagged with the tool it came from.
 */
import { json } from './_lib/net.js'

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/
const clip = (v: unknown, n = 300) => (typeof v === 'string' ? v.trim().slice(0, n) : undefined)

export async function POST(request: Request) {
  let body: Record<string, unknown>
  try {
    body = await request.json()
  } catch {
    return json(400, { error: 'Bad request.' })
  }
  if (body.website) return json(200, { ok: true }) // honeypot field: bots fill it, people never see it

  const email = clip(body.email, 200)
  const phone = clip(body.phone, 40)
  if (!email || !EMAIL.test(email)) return json(400, { error: 'Enter a valid email address.' })

  const lead = {
    name: clip(body.name, 120) || '',
    email,
    phone: phone || '',
    source: 'YOLO Tools',
    tool: clip(body.tool, 80) || 'unknown',
    summary: clip(body.summary, 1500) || '',
    data: typeof body.data === 'object' && body.data ? JSON.stringify(body.data).slice(0, 8000) : '',
    page: request.headers.get('referer') || '',
    tags: ['yolo-tools', `tool:${clip(body.tool, 80) || 'unknown'}`],
    created_at: new Date().toISOString(),
  }

  const hook = process.env.GHL_WEBHOOK_URL
  if (hook) {
    try {
      const r = await fetch(hook, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(lead), signal: AbortSignal.timeout(10000) })
      if (!r.ok) console.error('[lead] GHL webhook returned', r.status)
    } catch (err) {
      console.error('[lead] GHL webhook failed', err)
    }
  } else {
    console.log('[lead] (no GHL_WEBHOOK_URL set)', JSON.stringify({ tool: lead.tool, email: lead.email }))
  }
  return json(200, { ok: true })
}

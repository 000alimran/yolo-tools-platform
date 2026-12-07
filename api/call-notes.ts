/**
 * POST /api/call-notes   header X-Team-Key   { mode: 'single' | 'part' | 'combine', text, part?, parts? }
 *
 * AI Call Notes for the Call Transcript tool, on Groq's free tier (env GROQ_API_KEY, optional GROQ_NOTES_MODEL).
 * The free tier allows ~8K tokens a minute, so the browser sends long transcripts in parts ('part'),
 * then asks for one merged set of notes ('combine'). Short calls go in one request ('single').
 */
import { json } from './_lib/net.js'
import { teamKeysConfigured, validTeamKey } from './_lib/team.js'

const MODEL = process.env.GROQ_NOTES_MODEL || 'openai/gpt-oss-120b'

const SCHEMA = `Return ONLY a JSON object with exactly these keys:
{
  "summary": "5-line summary in Bengali",
  "client_needs": ["what the client wants — requirements, goals"],
  "budget_timeline": ["every budget figure, price, deadline or date mentioned, with context"],
  "decisions": ["what was agreed"],
  "open_questions": ["unresolved points, risks, things to confirm"],
  "action_items": [{ "task": "...", "owner": "who should do it (YOLO / client / a name)", "due": "date or timing if mentioned, else empty" }],
  "follow_up_message": "a short, warm WhatsApp follow-up to the client in Bengali, from The YOLO Studio, confirming next steps"
}
Rules: write in Bengali, but keep brand names, product names, numbers, money amounts and technical terms in English as spoken.
Never invent facts, amounts or dates — use only what is in the transcript. Use [] for empty lists.`

const SYSTEM = `You are the account manager's assistant at The YOLO Studio, a creative and digital marketing agency in Dhaka (branding, social media, websites, Shopify, Meta ads). You turn client call transcripts into clear, accurate call notes.`

function prompt(mode: string, text: string, part?: number, parts?: number) {
  if (mode === 'part')
    return `This is part ${part} of ${parts} of a long client call transcript. Extract notes for THIS part only (the summary can be 2–3 lines; the follow-up message can be empty).\n\n${SCHEMA}\n\nTranscript part:\n${text}`
  if (mode === 'combine')
    return `Below are JSON notes made from consecutive parts of one client call. Merge them into one final set of notes for the whole call: deduplicate, keep every concrete number and date, keep action items specific, and write one follow-up message for the whole call.\n\n${SCHEMA}\n\nNotes per part:\n${text}`
  return `${SCHEMA}\n\nTranscript:\n${text}`
}

export async function POST(request: Request) {
  if (!teamKeysConfigured()) return json(503, { error: 'Team keys are not set up on the server yet.' })
  if (!validTeamKey(request.headers.get('x-team-key'))) return json(401, { error: 'Team key is missing or wrong.' })
  const apiKey = process.env.GROQ_API_KEY
  if (!apiKey) return json(503, { error: 'AI notes are not connected yet (GROQ_API_KEY missing).' })

  let body: { mode?: string; text?: string; part?: number; parts?: number }
  try {
    body = await request.json()
  } catch {
    return json(400, { error: 'Bad request.' })
  }
  const mode = ['single', 'part', 'combine'].includes(body.mode || '') ? body.mode! : 'single'
  const text = String(body.text || '').slice(0, 16000)
  if (text.trim().length < 40) return json(400, { error: 'The transcript is too short for notes.' })

  try {
    const r = await fetch('https://api.groq.com/openai/v1/chat/completions', {
      method: 'POST',
      headers: { authorization: `Bearer ${apiKey}`, 'content-type': 'application/json' },
      body: JSON.stringify({
        model: MODEL,
        temperature: 0.2,
        max_completion_tokens: 1800,
        response_format: { type: 'json_object' },
        ...(MODEL.startsWith('openai/gpt-oss') ? { reasoning_effort: 'low' } : {}),
        messages: [
          { role: 'system', content: SYSTEM },
          { role: 'user', content: prompt(mode, text, body.part, body.parts) },
        ],
      }),
      signal: AbortSignal.timeout(55000),
    })
    const d = await r.json().catch(() => ({}))
    if (r.status === 429) {
      const wait = Number(r.headers.get('retry-after')) || 60
      return json(429, { error: 'Free AI limit reached for now.', retry_after: wait })
    }
    if (!r.ok) {
      console.error('[call-notes] Groq', r.status, JSON.stringify(d).slice(0, 300))
      return json(502, { error: r.status === 413 ? 'This part is too long for the free AI. Try again.' : 'AI notes failed. Try again.' })
    }
    const content = d.choices?.[0]?.message?.content || ''
    let notes
    try {
      notes = JSON.parse(content.slice(content.indexOf('{'), content.lastIndexOf('}') + 1))
    } catch {
      return json(502, { error: 'The AI answer was not readable. Try again.' })
    }
    return json(200, { notes, usage: d.usage?.total_tokens })
  } catch (err) {
    console.error('[call-notes]', err)
    return json(504, { error: 'The AI took too long. Try again.' })
  }
}

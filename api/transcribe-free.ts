/**
 * POST /api/transcribe-free   header X-Team-Key, multipart: file (≤ 4 MB MP3 chunk), language?, prompt?, words? ('1' adds word timings)
 *
 * Free transcription engine for the Call Transcript tool: Whisper large-v3 on Groq's free tier
 * (no card, no training on our data). The browser shrinks the recording to 16 kHz mono MP3 and sends
 * it in ~10-minute chunks so each request stays under Vercel's 4.5 MB body limit and Groq's 25 MB free limit.
 * Env: GROQ_API_KEY, TEAM_KEYS.
 */
import { json } from './_lib/net.js'
import { teamKeysConfigured, validTeamKey } from './_lib/team.js'

const LANG_CODES: Record<string, string> = { bengali: 'bn', english: 'en', hindi: 'hi', urdu: 'ur', arabic: 'ar', malay: 'ms', chinese: 'zh' }

export async function POST(request: Request) {
  if (!teamKeysConfigured()) return json(503, { error: 'Team keys are not set up on the server yet.' })
  if (!validTeamKey(request.headers.get('x-team-key'))) return json(401, { error: 'Team key is missing or wrong.' })
  const apiKey = process.env.GROQ_API_KEY
  if (!apiKey) return json(503, { error: 'The free transcription engine is not connected yet (GROQ_API_KEY missing).' })

  let form: FormData
  try {
    form = await request.formData()
  } catch {
    return json(400, { error: 'Bad upload.' })
  }
  const file = form.get('file')
  if (!(file instanceof Blob) || file.size < 1000) return json(400, { error: 'No audio received.' })

  const out = new FormData()
  out.append('file', file, 'chunk.mp3')
  out.append('model', 'whisper-large-v3')
  out.append('response_format', 'verbose_json')
  out.append('timestamp_granularities[]', 'segment')
  const wantWords = form.get('words') === '1'
  if (wantWords) out.append('timestamp_granularities[]', 'word')
  out.append('temperature', '0')
  const language = String(form.get('language') || '')
  if (/^(bn|en|hi|ur)$/.test(language)) out.append('language', language)
  const prompt = String(form.get('prompt') || '').slice(0, 800)
  if (prompt) out.append('prompt', prompt)

  try {
    const r = await fetch('https://api.groq.com/openai/v1/audio/transcriptions', {
      method: 'POST',
      headers: { authorization: `Bearer ${apiKey}` },
      body: out,
      signal: AbortSignal.timeout(55000),
    })
    const d = await r.json().catch(() => ({}))
    if (r.status === 429) {
      const wait = Number(r.headers.get('retry-after')) || 60
      return json(429, { error: `Free hourly limit reached. Try again in about ${Math.ceil(wait / 60)} minute(s).`, retry_after: wait })
    }
    if (!r.ok) {
      console.error('[transcribe-free] Groq', r.status, JSON.stringify(d).slice(0, 300))
      return json(502, { error: r.status === 401 ? 'The Groq API key was rejected.' : 'Transcription failed for part of the file. Try again.' })
    }
    return json(200, {
      language: LANG_CODES[String(d.language || '').toLowerCase()] || d.language || '',
      duration: d.duration,
      segments: (d.segments || []).map((s: { start: number; end: number; text: string }) => ({ start: s.start, end: s.end, text: String(s.text || '').trim() })),
      ...(wantWords ? { words: (d.words || []).map((w: { word: string; start: number; end: number }) => ({ text: String(w.word || '').trim(), start: w.start, end: w.end })) } : {}),
    })
  } catch (err) {
    console.error('[transcribe-free]', err)
    return json(504, { error: 'The transcription engine took too long. Try again.' })
  }
}

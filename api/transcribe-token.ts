/**
 * POST /api/transcribe-token   header X-Team-Key
 *
 * Gives the Call Transcript tool a single-use ElevenLabs token (valid 15 min, one request),
 * so the browser uploads the audio straight to ElevenLabs Scribe and our API key never leaves the server.
 * Env: ELEVENLABS_API_KEY, TEAM_KEYS (comma-separated, same keys as the media server).
 */
import { timingSafeEqual } from 'node:crypto'
import { json } from './_lib/net.js'

function validKey(given: string | null) {
  const keys = (process.env.TEAM_KEYS || '').split(',').map((k) => k.trim()).filter(Boolean)
  if (!given || !keys.length) return false
  const g = Buffer.from(given)
  return keys.some((k) => {
    const b = Buffer.from(k)
    return b.length === g.length && timingSafeEqual(b, g)
  })
}

export async function POST(request: Request) {
  if (!process.env.TEAM_KEYS) return json(503, { error: 'Team keys are not set up on the server yet.' })
  if (!validKey(request.headers.get('x-team-key'))) return json(401, { error: 'Team key is missing or wrong.' })
  const apiKey = process.env.ELEVENLABS_API_KEY
  if (!apiKey) return json(503, { error: 'The transcription service is not connected yet (ELEVENLABS_API_KEY missing).' })

  try {
    const r = await fetch('https://api.elevenlabs.io/v1/single-use-token/batch_scribe', {
      method: 'POST',
      headers: { 'xi-api-key': apiKey },
      signal: AbortSignal.timeout(15000),
    })
    const data = await r.json().catch(() => ({}))
    if (!r.ok || !data.token) {
      console.error('[transcribe-token] ElevenLabs', r.status, JSON.stringify(data).slice(0, 300))
      return json(502, { error: r.status === 401 ? 'The ElevenLabs API key was rejected.' : 'Could not start a transcription session. Try again.' })
    }
    return json(200, { token: data.token, expires_in: 900 })
  } catch (err) {
    console.error('[transcribe-token]', err)
    return json(502, { error: 'Could not reach ElevenLabs. Try again.' })
  }
}

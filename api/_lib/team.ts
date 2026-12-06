/** Team-key check shared by the team-only API routes. Keys live in env TEAM_KEYS (comma-separated). */
import { timingSafeEqual } from 'node:crypto'

export function teamKeysConfigured() {
  return (process.env.TEAM_KEYS || '').split(',').some((k) => k.trim())
}

export function validTeamKey(given: string | null) {
  const keys = (process.env.TEAM_KEYS || '').split(',').map((k) => k.trim()).filter(Boolean)
  if (!given || !keys.length) return false
  const g = Buffer.from(given)
  return keys.some((k) => {
    const b = Buffer.from(k)
    return b.length === g.length && timingSafeEqual(b, g)
  })
}

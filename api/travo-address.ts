// NEW FILE — api/travo-address.ts
//
// Address suggestions for the checkout address field. The browser calls this
// as the customer types; this function calls Travo with the secret key.
//
// Browser -> GET /api/travo-address?query=12 Allen Ave&state=Lagos&session_token=abc12345
//         <- { results: [{ place_id, description, main_text, secondary_text }] }
//
// A suggestion failing is never fatal: the checkout simply shows no dropdown and
// the customer can still type a full address and get a quote from the text.

import type { VercelRequest, VercelResponse } from '@vercel/node'
import { searchAddresses, QuoteError, SESSION_TOKEN_RE } from './_lib/travo.js'

// Best-effort throttle so this public endpoint can't be used to burn Travo
// requests. In-memory, so it is per server instance — fine as a speed bump.
const hits = new Map<string, { n: number; start: number }>()
const WINDOW_MS = 60_000
const MAX_PER_WINDOW = 60

const tooMany = (ip: string): boolean => {
  const now = Date.now()
  const h = hits.get(ip)
  if (!h || now - h.start > WINDOW_MS) {
    hits.set(ip, { n: 1, start: now })
    if (hits.size > 5000) hits.clear()
    return false
  }
  h.n += 1
  return h.n > MAX_PER_WINDOW
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (req.method !== 'GET') return res.status(405).json({ error: 'Use GET' })
  res.setHeader('Cache-Control', 'no-store')

  const forwardedFor = String(
    req.headers['x-forwarded-for'] ?? req.socket?.remoteAddress ?? 'unknown',
  )
  const ip = forwardedFor.split(',')[0]?.trim() || 'unknown'
  if (tooMany(ip)) return res.status(429).json({ error: 'Too many requests', results: [] })

  const one = (v: unknown) => (Array.isArray(v) ? v[0] : v)
  const query = typeof one(req.query.query) === 'string' ? String(one(req.query.query)).trim() : ''
  const state = typeof one(req.query.state) === 'string' ? String(one(req.query.state)).trim() : ''
  const token = String(one(req.query.session_token) ?? '')

  if (query.length < 3 || query.length > 120) return res.status(200).json({ results: [] })

  // Nudge results toward the chosen state without making it part of what the
  // customer sees in the box.
  const biased =
    /^[A-Za-z ]{2,30}$/.test(state) && !query.toLowerCase().includes(state.toLowerCase())
      ? `${query}, ${state}`
      : query

  try {
    const results = await searchAddresses({
      query: biased,
      sessionToken: SESSION_TOKEN_RE.test(token) ? token : undefined,
    })
    return res.status(200).json({ results })
  } catch (e) {
    if (!(e instanceof QuoteError)) console.error('travo-address error', e)
    return res.status(502).json({ error: 'Address suggestions are unavailable.', results: [] })
  }
}

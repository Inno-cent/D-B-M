// api/travo-quote.ts  (REPLACES the previous version)
//
// Server-side proxy to Travo's quote API, used by the checkout page to SHOW the
// customer a delivery fee. The Travo secret key lives only on the server.
// The fee that is actually charged is recomputed in api/create-order.ts.
//
// Browser -> POST /api/travo-quote
//              { address, state, weight_kg }                  (typed address), or
//              { place_id, weight_kg, [address, state] }      (picked suggestion)
//              + optional session_token (same one used for address search)
//         <- { quote_id, request_id, amount_kobo, fee_ngn, matched_address,
//              precision, approximate_location, ... }
//
// Env vars: TRAVO_API_KEY, TRAVO_PICKUP_STREET, optional TRAVO_PICKUP_LAT / _LNG.

import type { VercelRequest, VercelResponse } from '@vercel/node'
import { getParcelQuote, QuoteError, PLACE_ID_RE, SESSION_TOKEN_RE } from './_lib/travo.js'

export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Use POST' })

  // Vercel's body parser throws on malformed JSON when req.body is read.
  let body: { address?: string; state?: string; weight_kg?: number; place_id?: string; session_token?: string }
  try {
    body = (req.body ?? {}) as typeof body
  } catch {
    return res.status(400).json({ error: 'Request body must be valid JSON.' })
  }

  const address = typeof body.address === 'string' ? body.address.trim() : ''
  const state = typeof body.state === 'string' ? body.state.trim() : ''
  const placeId = typeof body.place_id === 'string' ? body.place_id : undefined
  const sessionToken =
    typeof body.session_token === 'string' && SESSION_TOKEN_RE.test(body.session_token)
      ? body.session_token
      : undefined

  if (placeId !== undefined && !PLACE_ID_RE.test(placeId)) {
    return res.status(422).json({ error: 'Invalid address selection. Please pick the address again.' })
  }
  // A picked suggestion stands on its own; typed text needs address + state.
  if (!placeId && (!address || address.length > 300 || !state || state.length > 60)) {
    return res.status(422).json({ error: 'Address and state are required.' })
  }
  const kg = Number(body.weight_kg)
  if (!Number.isFinite(kg) || kg <= 0) {
    return res.status(422).json({ error: 'Invalid parcel weight.' })
  }

  try {
    return res
      .status(200)
      .json(await getParcelQuote({ address, state, weightKg: kg, placeId, sessionToken }))
  } catch (e) {
    if (e instanceof QuoteError) {
      return res.status(e.status).json({ error: e.message, ...(e.code ? { code: e.code } : {}) })
    }
    console.error('travo-quote error', e)
    return res.status(502).json({ error: 'Could not get a delivery quote right now.' })
  }
}

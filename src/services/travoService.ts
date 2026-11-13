// src/services/travoService.ts  (REPLACES the previous version)
// Browser-side wrappers for /api/travo-quote and /api/travo-address
// (the Travo secret key lives only on the server).

export interface TravoQuote {
  quote_id: string
  request_id: string | null
  amount_kobo: number
  fee_ngn: number
  weight_kg: number
  /** True when only the town/city was matched, so the price may change. */
  approximate_location: boolean
  precision?: string | null
  /** The address Travo matched — shown to the customer to confirm. */
  matched_address?: string | null
  /** State of the matched address, when Travo returns one. */
  state?: string | null
  expires_at?: string | null
}

export interface AddressSuggestion {
  place_id: string
  description: string
  main_text: string
  secondary_text: string
}

export class TravoQuoteError extends Error {
  code?: string
  constructor(message: string, code?: string) {
    super(message)
    this.code = code
  }
}

export const getTravoQuote = async (params: {
  address: string
  state: string
  weightKg: number
  placeId?: string | null
  sessionToken?: string
}): Promise<TravoQuote> => {
  const res = await fetch('/api/travo-quote', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      address: params.address,
      state: params.state,
      weight_kg: params.weightKg,
      ...(params.placeId ? { place_id: params.placeId } : {}),
      ...(params.sessionToken ? { session_token: params.sessionToken } : {}),
    }),
  })

  const data = await res.json().catch(() => ({}))
  if (!res.ok) {
    throw new TravoQuoteError(data.error || 'Failed to get delivery quote', data.code)
  }
  return data as TravoQuote
}

/**
 * Address suggestions as the customer types. Never throws.
 * Returns [] when there is simply no match, and null when suggestions are unavailable.
 */
export const searchAddresses = async (
  query: string,
  opts: { state?: string; sessionToken?: string; signal?: AbortSignal } = {},
): Promise<AddressSuggestion[] | null> => {
  try {
    const qs = new URLSearchParams({ query })
    if (opts.state) qs.set('state', opts.state)
    if (opts.sessionToken) qs.set('session_token', opts.sessionToken)
    const res = await fetch(`/api/travo-address?${qs}`, { signal: opts.signal })
    if (!res.ok) return null
    const data = await res.json().catch(() => ({}))
    return Array.isArray(data.results) ? data.results : []
  } catch (e) {
    // A request we cancelled ourselves (customer kept typing) is not an outage.
    return e instanceof DOMException && e.name === 'AbortError' ? [] : null
  }
}

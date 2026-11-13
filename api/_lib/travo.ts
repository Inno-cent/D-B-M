// api/_lib/travo.ts  (REPLACES the previous version)
//
// Delivery quotes from Travo's current API:
//   POST /v1/quotes                  — pickup + dropoff as plain text (or a place_id)
//                                      + weight_kg; Travo picks the parcel size
//   GET  /v1/addresses/search        — address suggestions for the checkout field
//
// What this removes vs the old version: our own geocoding (Google / OpenStreetMap),
// the weight-band service-ID table, and the https.request workaround for
// "GET with a body". The old code is kept, commented out, at the bottom of this
// file in case you need to roll back.
//
// Shared by api/travo-quote.ts (price shown at checkout), api/travo-address.ts
// (suggestions) and api/create-order.ts (the price that is actually charged).
//
// Env: TRAVO_API_KEY, TRAVO_PICKUP_STREET  (required)
//      TRAVO_PICKUP_LAT, TRAVO_PICKUP_LNG   (optional — pins the pickup exactly)

import { loadLocalEnv } from './env.js'

const TRAVO_BASE = 'https://app.travo.ng'
const PARCEL_SERVICE_TYPE = 'ship-a-parcel-or-package-send-parcel'

export const MAX_PARCEL_KG = 50

/** Shapes we accept from the browser, so nothing odd is forwarded to Travo. */
export const PLACE_ID_RE = /^[A-Za-z0-9_-]{10,300}$/
export const SESSION_TOKEN_RE = /^[A-Za-z0-9_-]{8,100}$/

/** An error that is safe to show to the customer, with the HTTP status to send. */
export class QuoteError extends Error {
  status: number
  code?: string
  constructor(message: string, status = 502, code?: string) {
    super(message)
    this.status = status
    this.code = code
  }
}

// ── Low-level call ─────────────────────────────────────────────
const travoFetch = async (
  path: string,
  init: { method: 'GET' | 'POST'; body?: unknown },
  apiKey: string,
): Promise<{ status: number; json: any }> => {
  const ctrl = new AbortController()
  const timer = setTimeout(() => ctrl.abort(), 15000)
  try {
    const r = await fetch(TRAVO_BASE + path, {
      method: init.method,
      signal: ctrl.signal,
      headers: {
        Authorization: `Bearer ${apiKey}`,
        Accept: 'application/json',
        ...(init.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      },
      body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
    })
    const raw = await r.text()
    let json: any = {}
    try {
      json = raw ? JSON.parse(raw) : {}
    } catch {
      json = { error: raw.slice(0, 200) }
    }
    return { status: r.status, json }
  } finally {
    clearTimeout(timer)
  }
}

const readConfig = () => {
  loadLocalEnv()
  const apiKey = process.env.TRAVO_API_KEY
  const pickupStreet = process.env.TRAVO_PICKUP_STREET
  const missing = [!apiKey && 'TRAVO_API_KEY', !pickupStreet && 'TRAVO_PICKUP_STREET'].filter(Boolean)
  if (missing.length) {
    // Names only, never values. Shown in the server terminal for debugging.
    console.error('travo: env problem ->', missing.join(', '))
    throw new QuoteError('Delivery quotes are not configured.', 500)
  }
  // Coordinates for the pickup are optional now; if both are set we use them.
  const lat = parseFloat(process.env.TRAVO_PICKUP_LAT ?? '')
  const lng = parseFloat(process.env.TRAVO_PICKUP_LNG ?? '')
  const pickup =
    Number.isFinite(lat) && Number.isFinite(lng)
      ? { latitude: lat, longitude: lng, street1: pickupStreet }
      : pickupStreet
  return { apiKey: apiKey as string, pickup }
}

// ── Address suggestions ────────────────────────────────────────
export interface AddressSuggestion {
  place_id: string
  description: string
  main_text: string
  secondary_text: string
}

export const searchAddresses = async (p: {
  query: string
  sessionToken?: string
}): Promise<AddressSuggestion[]> => {
  const { apiKey } = readConfig()
  const qs =
    `query=${encodeURIComponent(p.query)}&country=ng` +
    (p.sessionToken ? `&session_token=${encodeURIComponent(p.sessionToken)}` : '')
  let r
  try {
    r = await travoFetch(`/v1/addresses/search?${qs}`, { method: 'GET' }, apiKey)
  } catch (e) {
    console.error('travo address search error', e)
    throw new QuoteError('Address suggestions are unavailable right now.', 502)
  }
  if (r.status >= 400 || !Array.isArray(r.json.results)) {
    console.error('Travo address search failed', r.status, JSON.stringify(r.json).slice(0, 300))
    throw new QuoteError('Address suggestions are unavailable right now.', 502)
  }
  return r.json.results
    .filter((x: any) => x && typeof x.place_id === 'string' && typeof x.description === 'string')
    .slice(0, 8)
    .map((x: any) => ({
      place_id: x.place_id,
      description: x.description,
      main_text: typeof x.main_text === 'string' ? x.main_text : x.description,
      secondary_text: typeof x.secondary_text === 'string' ? x.secondary_text : '',
    }))
}

// ── Quote ──────────────────────────────────────────────────────
export interface ParcelQuote {
  quote_id: string
  request_id: string | null
  amount_kobo: number
  fee_ngn: number // whole naira, rounded up
  items: unknown[]
  weight_kg: number
  /** True when Travo could only match the town/city, so the price may change. */
  approximate_location: boolean
  /** exact | street | area | city — how well Travo matched the dropoff. */
  precision: string | null
  /** The address Travo matched — show it to the customer to confirm. */
  matched_address: string | null
  /** The state of the matched address, when Travo gives one (used to pre-fill checkout). */
  state: string | null
  expires_at: string | null
}

/** Get a delivery quote for one parcel. Throws QuoteError (safe to show to the customer). */
export const getParcelQuote = async (p: {
  address: string
  state: string
  weightKg: number
  /** An address-search result; when present it is used instead of the typed text. */
  placeId?: string
  sessionToken?: string
}): Promise<ParcelQuote> => {
  const { apiKey, pickup } = readConfig()

  if (p.weightKg > MAX_PARCEL_KG) {
    throw new QuoteError(
      'This order is over 50 kg and needs a custom delivery quote. Please contact us to place it.',
      422,
      'TOO_HEAVY',
    )
  }
  // Travo wants a number; never send less than 0.1 kg, round up to 0.1.
  const weightKg = Math.max(0.1, Math.ceil(p.weightKg * 10) / 10)

  const dropoff = p.placeId ? { place_id: p.placeId } : `${p.address}, ${p.state}, Nigeria`

  let r
  try {
    r = await travoFetch(
      '/v1/quotes',
      {
        method: 'POST',
        body: {
          pickup,
          dropoff,
          weight_kg: weightKg,
          ...(p.sessionToken ? { session_token: p.sessionToken } : {}),
        },
      },
      apiKey,
    )
  } catch (e) {
    console.error('travo quote error', e)
    throw new QuoteError('Could not get a delivery quote right now.', 502)
  }

  if (r.status === 422) {
    console.error('Travo quote 422', JSON.stringify(r.json).slice(0, 400))
    const field = typeof r.json.field === 'string' ? r.json.field : ''
    const text = Array.isArray(r.json.errors)
      ? r.json.errors.join(' ')
      : String(r.json.message ?? r.json.error ?? '')
    // Travo's own address lookup being down is not the customer's fault.
    if (/right now|try again/i.test(text)) {
      throw new QuoteError(
        'Our delivery partner could not look up addresses just now. Please try again in a minute.',
        503,
        'LOOKUP_UNAVAILABLE',
      )
    }
    // Our own pickup address was rejected — a setup problem, never shown as "your address".
    if (field === 'pickup') {
      throw new QuoteError('Delivery quotes are not configured correctly.', 500)
    }
    // Otherwise Travo could not find the customer's address (or only got a state).
    throw new QuoteError(
      "We couldn't find that delivery address. Please add the street and area, or pick one of the suggestions.",
      422,
      'ADDRESS_NOT_FOUND',
    )
  }
  if (r.status >= 400) {
    console.error('Travo quote failed', r.status, JSON.stringify(r.json).slice(0, 400))
    throw new QuoteError('Could not get a delivery quote right now.', 502)
  }

  const quotes: any[] = Array.isArray(r.json.quotes) ? r.json.quotes : []
  // Parcel quotes only, cheapest first (Travo already sorts, but don't rely on it).
  const parcel = quotes
    .filter((q) => q?.service?.type === PARCEL_SERVICE_TYPE && Number.isInteger(q.amount) && q.amount > 0)
    .sort((a, b) => a.amount - b.amount)[0]
  if (!parcel) {
    console.error('Travo returned no usable parcel quote', JSON.stringify(r.json).slice(0, 400))
    throw new QuoteError(
      typeof r.json.message === 'string' && r.json.message.length < 200
        ? r.json.message
        : 'Delivery is not available to that address right now.',
      422,
      'NO_SERVICE',
    )
  }

  const dest = r.json.addresses?.dropoff
  const precision = typeof dest?.precision === 'string' ? dest.precision : null
  return {
    quote_id: parcel.id,
    request_id: r.json.request_id ?? null,
    amount_kobo: parcel.amount,
    fee_ngn: Math.ceil(parcel.amount / 100),
    items: parcel.items ?? [],
    weight_kg: weightKg,
    approximate_location: precision === 'city',
    precision,
    matched_address: typeof dest?.address === 'string' ? dest.address : null,
    state: typeof dest?.state === 'string' && dest.state.trim() ? dest.state.trim() : null,
    expires_at: parcel.expires_at ?? null,
  }
}

// ═══════════════════════════════════════════════════════════════
// LEGACY (commented out) — the previous implementation: our own geocoding,
// the weight-band service-ID table and GET-with-a-body via https.request.
// Kept for rollback only. To use it again, uncomment this block, delete the
// new code above, and restore api/travo-quote.ts / api/create-order.ts from
// the previous zip.
// ═══════════════════════════════════════════════════════════════
//
// const TRAVO_HOST = 'app.travo.ng'
// const TRAVO_PATH = '/v1/service-quotes'
// const SERVICE_TYPE = 'ship-a-parcel-or-package-send-parcel'
//
// export const MAX_PARCEL_KG = 50
//
// // [max weight in kg, Travo service id] — Send Parcel bands.
// // NOTE: the developer page lists no band between "Up to 1 kg" and
// // "2.01 to 2.5 kg". If Travo has a "1.01 to 2 kg" ID, add it here as
// // [2, '<id>']; until then 1–2 kg parcels use the 2.5 kg band.
// const PARCEL_BANDS: Array<[number, string]> = [
//   [1, '32b07dd9-33ba-43d7-b27f-59b76bbc409c'],
//   [2.5, 'a82479f9-8d14-4dcb-b5c1-71c9e456d570'],
//   [3, '59400ffd-11d2-4768-a9ae-a3d86c9d00ac'],
//   [3.5, 'be985ea0-ce91-476e-b6dc-b6c698103131'],
//   [4, '34be13dd-2ea2-4246-9bd2-66c98ac33ef7'],
//   [4.5, '3c7858ee-f2d7-48c1-95fc-40f3bd382d2c'],
//   [5, 'fe4fb778-5eca-40bd-a997-7d4b762e99d2'],
//   [5.5, 'f5cd8a17-6723-445f-b77d-db5f3713957d'],
//   [6, 'dd0cd7c2-4bb4-4628-9468-bdffb1f8177b'],
//   [7, '25d8118e-ebff-4742-8da7-8f9f7abcb142'],
//   [8, '45659774-7a31-4994-8ad3-31d8fb2bf8b5'],
//   [9, '1860243e-1bdc-4a8f-a50c-84317b4b42e8'],
//   [10, 'b61fbb31-2361-4dc3-9b16-cc6735a78cc1'],
//   [11, '13e28f94-bf3a-4a14-ab8c-c713d2efed0e'],
//   [12, 'ec09a906-f224-4552-9fc7-c00abf2b5a9e'],
//   [13, '17269244-6d9c-428d-93b0-1484d1ab33a5'],
//   [14, '4414b293-de9b-4911-8e9d-70b674bf270d'],
//   [15, '55bbb20d-d50b-44ea-8d45-ff60e33c2cc4'],
//   [16, '3d09d256-7520-4cd4-84d5-58007794538b'],
//   [17, '4849084b-84ac-491b-84bd-0cba6515dbe3'],
//   [18, 'c65b2f67-4987-49e5-9afe-5b65a139a3d8'],
//   [19, '3aacbb5b-5be1-4c71-88eb-aae58d21a902'],
//   [20, '753f0e94-7c25-4358-bb05-91c598495632'],
//   [30, 'df243b05-708c-4088-88c3-af26f39e7c00'],
//   [40, 'd89ad206-a7f6-4f34-891d-c88c027ec6bd'],
//   [50, '9a3f5e8b-91e4-4b04-ab9a-e35b2f977020'],
// ]
//
// const serviceForWeight = (kg: number): string | null =>
//   PARCEL_BANDS.find(([max]) => kg <= max)?.[1] ?? null
//
// /** An error that is safe to show to the customer, with the HTTP status to send. */
// export class QuoteError extends Error {
//   status: number
//   code?: string
//   constructor(message: string, status = 502, code?: string) {
//     super(message)
//     this.status = status
//     this.code = code
//   }
// }
//
// type Coords = [number, number] // [lng, lat] — Travo wants longitude first
//
// // ── Geocoding ──────────────────────────────────────────────────
// const geocodeGoogle = async (q: string, key: string): Promise<Coords | null> => {
//   const url =
//     'https://maps.googleapis.com/maps/api/geocode/json?components=country:NG' +
//     `&address=${encodeURIComponent(q)}&key=${key}`
//   const r = await fetch(url)
//   const j = (await r.json()) as {
//     results?: Array<{ geometry: { location: { lat: number; lng: number } } }>
//   }
//   const loc = j.results?.[0]?.geometry.location
//   return loc ? [loc.lng, loc.lat] : null
// }
//
// const geocodeNominatim = async (q: string): Promise<Coords | null> => {
//   const url =
//     'https://nominatim.openstreetmap.org/search?format=json&limit=1&countrycodes=ng' +
//     `&q=${encodeURIComponent(q)}`
//   const r = await fetch(url, { headers: { 'User-Agent': 'orenag-checkout/1.0' } })
//   const j = (await r.json()) as Array<{ lat: string; lon: string }>
//   return j[0] ? [parseFloat(j[0].lon), parseFloat(j[0].lat)] : null
// }
//
// const geocode = async (
//   address: string,
//   state: string,
// ): Promise<{ coords: Coords; approximate: boolean } | null> => {
//   const key = process.env.GOOGLE_MAPS_API_KEY
//   const run = (q: string) => (key ? geocodeGoogle(q, key) : geocodeNominatim(q))
//
//   const exact = await run(`${address}, ${state}, Nigeria`)
//   if (exact) return { coords: exact, approximate: false }
//   // Couldn't find the street — fall back to the state so checkout still works.
//   const rough = await run(`${state}, Nigeria`)
//   return rough ? { coords: rough, approximate: true } : null
// }
//
// // ── Travo call ─────────────────────────────────────────────────
// // Travo's quote endpoint is a GET *with a JSON body*. Node's built-in
// // fetch() refuses bodies on GET, so we use https.request directly.
// const travoGet = (body: unknown, apiKey: string) =>
//   new Promise<{ status: number; json: any }>((resolve, reject) => {
//     const payload = JSON.stringify(body)
//     const req = https.request(
//       {
//         host: TRAVO_HOST,
//         path: TRAVO_PATH,
//         method: 'GET',
//         headers: {
//           Authorization: `Bearer ${apiKey}`,
//           'Content-Type': 'application/json',
//           Accept: 'application/json',
//           'Content-Length': Buffer.byteLength(payload),
//         },
//         timeout: 15000,
//       },
//       (res) => {
//         let raw = ''
//         res.on('data', (c) => (raw += c))
//         res.on('end', () => {
//           try {
//             resolve({ status: res.statusCode ?? 500, json: raw ? JSON.parse(raw) : {} })
//           } catch {
//             resolve({ status: res.statusCode ?? 500, json: { error: raw.slice(0, 200) } })
//           }
//         })
//       },
//     )
//     req.on('timeout', () => req.destroy(new Error('Travo request timed out')))
//     req.on('error', reject)
//     req.write(payload)
//     req.end()
//   })
//
// export interface ParcelQuote {
//   quote_id: string
//   request_id: string | null
//   amount_kobo: number
//   fee_ngn: number // whole naira, rounded up
//   items: unknown[]
//   weight_kg: number
//   approximate_location: boolean
// }
//
// /** Get a delivery quote for one parcel. Throws QuoteError (safe to show to the customer). */
// export const getParcelQuote = async (p: {
//   address: string
//   state: string
//   weightKg: number
// }): Promise<ParcelQuote> => {
//   loadLocalEnv()
//   const apiKey = process.env.TRAVO_API_KEY
//   const pickupStreet = process.env.TRAVO_PICKUP_STREET
//   const pickupLat = parseFloat(process.env.TRAVO_PICKUP_LAT ?? '')
//   const pickupLng = parseFloat(process.env.TRAVO_PICKUP_LNG ?? '')
//
//   const missing = [
//     !apiKey && 'TRAVO_API_KEY',
//     !pickupStreet && 'TRAVO_PICKUP_STREET',
//     Number.isNaN(pickupLat) && 'TRAVO_PICKUP_LAT (missing or not a number)',
//     Number.isNaN(pickupLng) && 'TRAVO_PICKUP_LNG (missing or not a number)',
//   ].filter(Boolean)
//   if (missing.length) {
//     // Names only, never values. Shown in the server terminal for debugging.
//     console.error('travo: env problem ->', missing.join(', '))
//     throw new QuoteError('Delivery quotes are not configured.', 500)
//   }
//
//   const service = serviceForWeight(p.weightKg)
//   if (!service) {
//     throw new QuoteError(
//       'This order is over 50 kg and needs a custom delivery quote. Please contact us to place it.',
//       422,
//       'TOO_HEAVY',
//     )
//   }
//
//   try {
//     const dest = await geocode(p.address, p.state)
//     if (!dest) throw new QuoteError('We could not locate that address. Please check it.', 422)
//
//     const travo = await travoGet(
//       {
//         pickup: {
//           street1: pickupStreet,
//           location: { type: 'Point', coordinates: [pickupLng, pickupLat] },
//         },
//         dropoff: {
//           street1: p.address,
//           location: { type: 'Point', coordinates: dest.coords },
//         },
//         entities: [{ type: 'parcel' }],
//         service,
//         service_type: SERVICE_TYPE,
//         single: true,
//       },
//       apiKey!,
//     )
//
//     if (travo.status >= 400 || typeof travo.json.amount !== 'number') {
//       console.error('Travo quote failed', travo.status, JSON.stringify(travo.json))
//       throw new QuoteError('Could not get a delivery quote right now.', 502)
//     }
//
//     const q = travo.json
//     return {
//       quote_id: q.id,
//       request_id: q.request_id ?? null,
//       amount_kobo: q.amount,
//       fee_ngn: Math.ceil(q.amount / 100),
//       items: q.items ?? [],
//       weight_kg: p.weightKg,
//       approximate_location: dest.approximate,
//     }
//   } catch (e) {
//     if (e instanceof QuoteError) throw e
//     console.error('travo quote error', e)
//     throw new QuoteError('Could not get a delivery quote right now.', 502)
//   }
// }
//

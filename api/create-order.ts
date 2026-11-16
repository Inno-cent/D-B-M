// NEW FILE — api/create-order.ts
//
// The ONLY way an order gets created. The browser says WHAT the customer wants
// (product slugs + quantities + address). Everything involving money is worked
// out here on the server and never taken from the browser:
//
//   • item prices      -> read from product_prices (meal kits: api/_lib/mealKits.ts)
//   • delivery fee     -> a fresh Travo quote, requested by this function
//   • total            -> computed here, in whole kobo
//
// The browser also sends the total it is showing the customer
// (`expected_total_ngn`). If it differs from the real total (a price changed,
// or Travo's fee moved), nothing is created and we answer 409 with the new
// numbers so the customer can review and confirm. That protects the customer
// from surprise charges, and means a tampered number can never become an order.
//
// Browser -> POST /api/create-order  (Authorization: Bearer <supabase access token>)
// Env: SUPABASE_URL, SUPABASE_SERVICE_KEY (same as the Paystack webhook) + the Travo vars.

import type { VercelRequest, VercelResponse } from '@vercel/node'
import { getAdminClient } from './_lib/env.js'
import { getParcelQuote, QuoteError, PLACE_ID_RE } from './_lib/travo.js'
import { estimateWeightKg } from './_lib/weight.js'
import { priceMealKitSlug } from './_lib/mealKits.js'

const MAX_LINES = 40
const MAX_QTY = 10000

class OrderError extends Error {
  status: number
  constructor(message: string, status = 422) {
    super(message)
    this.status = status
  }
}

interface PricedLine {
  slug: string
  name: string
  unit: string
  quantity: number
  unitPriceKobo: number
}

const kobo = (n: unknown) => Math.round(Number(n) * 100)

export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Use POST' })

  try {
    const admin = getAdminClient()

    // ── 1. Who is ordering? ─────────────────────────────────────
    const token = (req.headers.authorization ?? '').replace(/^Bearer\s+/i, '')
    if (!token) return res.status(401).json({ error: 'Please sign in to place an order.' })
    const { data: auth, error: authErr } = await admin.auth.getUser(token)
    if (authErr || !auth.user) return res.status(401).json({ error: 'Please sign in to place an order.' })
    const userId = auth.user.id

    // ── 2. Validate what the browser sent ───────────────────────
    let body: any
    try {
      body = req.body ?? {}
    } catch {
      throw new OrderError('Request body must be valid JSON.', 400)
    }

    const str = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '')
    const fullName = str(body.fullName, 120)
    const phone = str(body.phone, 30)
    const address = str(body.deliveryAddress, 300)
    const state = str(body.state, 60)
    // Optional: the address suggestion the customer picked at checkout. Using it
    // here keeps the charged quote identical to the one they were shown.
    const placeId = body.placeId === undefined || body.placeId === null ? undefined : String(body.placeId)
    if (placeId !== undefined && !PLACE_ID_RE.test(placeId)) {
      throw new OrderError('Invalid address selection. Please pick your address again.')
    }
    if (!fullName) throw new OrderError('Full name is required.')
    if (phone.replace(/\D/g, '').length < 7) throw new OrderError('A valid phone number is required.')
    if (address.length < (placeId ? 3 : 8)) throw new OrderError('Delivery address is required.')
    if (!state) throw new OrderError('Please select a delivery state.')

    const expectedTotal = Number(body.expected_total_ngn)
    if (!Number.isFinite(expectedTotal) || expectedTotal <= 0) {
      throw new OrderError('Missing order total. Refresh the page and try again.')
    }

    if (!Array.isArray(body.items) || body.items.length === 0 || body.items.length > MAX_LINES) {
      throw new OrderError('Your cart is empty or too large.')
    }
    // Merge duplicate slugs; only slug + quantity are read — any price the
    // browser sends along is ignored on purpose.
    const wanted = new Map<string, number>()
    for (const it of body.items) {
      const slug = typeof it?.slug === 'string' ? it.slug.trim() : ''
      const qty = Number(it?.quantity)
      if (!slug || slug.length > 200) throw new OrderError('Invalid item in your cart.')
      if (!Number.isInteger(qty) || qty < 1 || qty > MAX_QTY) {
        throw new OrderError('Invalid quantity in your cart.')
      }
      wanted.set(slug, (wanted.get(slug) ?? 0) + qty)
    }
    const slugs = [...wanted.keys()]

    // ── 3. Price every line from trusted data ───────────────────
    const nonKit = slugs.filter((s) => {
      try {
        return priceMealKitSlug(s) === null
      } catch {
        return false // malformed kit slug — handled below
      }
    })

    const [prices, prods, vars] = await Promise.all([
      admin
        .from('product_prices')
        .select('product_slug,product_name,price_ngn,unit,min_qty,is_available')
        .in('product_slug', nonKit),
      admin.from('products').select('slug,is_published').in('slug', nonKit),
      admin.from('product_variants').select('slug,product_slug,is_active').in('slug', nonKit),
    ])
    for (const r of [prices, prods, vars]) if (r.error) throw r.error

    const parentSlugs = [...new Set((vars.data ?? []).map((v) => v.product_slug))]
    const parents = parentSlugs.length
      ? await admin.from('products').select('slug,is_published').in('slug', parentSlugs)
      : { data: [] as { slug: string; is_published: boolean }[], error: null }
    if (parents.error) throw parents.error

    const priceBySlug = new Map((prices.data ?? []).map((p) => [p.product_slug, p]))
    const productBySlug = new Map((prods.data ?? []).map((p) => [p.slug, p]))
    const variantBySlug = new Map((vars.data ?? []).map((v) => [v.slug, v]))
    const parentBySlug = new Map((parents.data ?? []).map((p) => [p.slug, p]))

    const lines: PricedLine[] = []
    for (const [slug, quantity] of wanted) {
      let kit: ReturnType<typeof priceMealKitSlug>
      try {
        kit = priceMealKitSlug(slug)
      } catch {
        throw new OrderError('An item in your cart is no longer available. Please remove it and try again.')
      }
      if (kit) {
        lines.push({ slug, name: kit.name, unit: 'kit', quantity, unitPriceKobo: kobo(kit.unitPriceNgn) })
        continue
      }

      const price = priceBySlug.get(slug)
      if (!price) {
        throw new OrderError('An item in your cart is no longer available. Please remove it and try again.')
      }
      // Hidden products / retired variants can't be bought even if a price row still exists.
      const product = productBySlug.get(slug)
      const variant = variantBySlug.get(slug)
      const parent = variant ? parentBySlug.get(variant.product_slug) : undefined
      if ((product && !product.is_published) || (variant && (!variant.is_active || !parent?.is_published))) {
        throw new OrderError(`${price.product_name} is no longer available. Please remove it from your cart.`)
      }
      if (!price.is_available) {
        throw new OrderError(`${price.product_name} is currently unavailable. Please remove it from your cart.`)
      }
      if (quantity < price.min_qty) {
        throw new OrderError(`${price.product_name} has a minimum order of ${price.min_qty} ${price.unit}.`)
      }
      lines.push({
        slug,
        name: price.product_name,
        unit: price.unit,
        quantity,
        unitPriceKobo: kobo(price.price_ngn),
      })
    }

    const subtotalKobo = lines.reduce((s, l) => s + l.unitPriceKobo * l.quantity, 0)

    // ── 4. Delivery fee: ask Travo ourselves ────────────────────
    let quote
    try {
      quote = await getParcelQuote({
        address,
        state,
        weightKg: estimateWeightKg(lines),
        placeId,
      })
    } catch (e) {
      if (e instanceof QuoteError) throw new OrderError(e.message, e.status)
      throw e
    }
    const feeKobo = kobo(quote.fee_ngn)
    const totalKobo = subtotalKobo + feeKobo

    // ── 5. Does it match what the customer was shown? ───────────
    if (kobo(expectedTotal) !== totalKobo) {
      return res.status(409).json({
        code: 'TOTAL_CHANGED',
        error: 'Prices or delivery changed. Please review your order.',
        items: lines.map((l) => ({ slug: l.slug, price_ngn: l.unitPriceKobo / 100 })),
        quote: {
          quote_id: quote.quote_id,
          request_id: quote.request_id,
          amount_kobo: quote.amount_kobo,
          fee_ngn: quote.fee_ngn,
        },
        subtotal_ngn: subtotalKobo / 100,
        delivery_fee_ngn: feeKobo / 100,
        total_ngn: totalKobo / 100,
      })
    }

    // ── 6. Save the order (service role bypasses row-level security) ──
    const orderRow = {
      user_id: userId,
      full_name: fullName,
      phone,
      delivery_address: address,
      state,
      delivery_fee_ngn: feeKobo / 100,
      travo_quote_id: quote.quote_id,
      travo_request_id: quote.request_id,
      subtotal_ngn: subtotalKobo / 100,
      total_ngn: totalKobo / 100,
      // Not chosen here: Paystack lets the customer pick the channel in its popup.
      // The webhook records the channel they actually used.
      payment_method: null,
      payment_status: 'pending',
      order_status: 'pending',
    }

    // The order reference is generated by a database trigger from a running
    // count, so two simultaneous orders can collide; retry on that.
    let order: any = null
    for (let attempt = 0; attempt < 3 && !order; attempt++) {
      const { data, error } = await admin.from('orders').insert(orderRow).select().single()
      if (!error) order = data
      else if (error.code !== '23505' || attempt === 2) throw error
    }

    const { error: itemsErr } = await admin.from('order_items').insert(
      lines.map((l) => ({
        order_id: order.id,
        product_slug: l.slug,
        product_name: l.name,
        quantity: l.quantity,
        unit: l.unit,
        price_ngn: l.unitPriceKobo / 100,
        subtotal_ngn: (l.unitPriceKobo * l.quantity) / 100,
      })),
    )
    if (itemsErr) {
      // Don't leave a half-built order behind.
      await admin.from('orders').delete().eq('id', order.id)
      throw itemsErr
    }

    return res.status(200).json({
      order: {
        id: order.id,
        ref: order.ref,
        subtotal_ngn: order.subtotal_ngn,
        delivery_fee_ngn: order.delivery_fee_ngn,
        total_ngn: order.total_ngn,
        travo_quote_id: order.travo_quote_id,
        travo_request_id: order.travo_request_id,
      },
    })
  } catch (e) {
    if (e instanceof OrderError) return res.status(e.status).json({ error: e.message })
    console.error('create-order error', e)
    return res.status(500).json({ error: 'Could not place your order. Please try again.' })
  }
}

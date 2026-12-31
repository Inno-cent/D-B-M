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
import { PLACE_ID_RE } from './_lib/travo.js'
import { OrderError, kobo, priceOrder } from './_lib/checkoutPricing.js'
import { createHash } from 'node:crypto'

const MAX_LINES = 40
const MAX_QTY = 10000

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

const publicOrder = (order: any) => ({
  id: order.id,
  ref: order.ref,
  subtotal_ngn: order.subtotal_ngn,
  delivery_fee_ngn: order.delivery_fee_ngn,
  total_ngn: order.total_ngn,
  travo_quote_id: order.travo_quote_id,
  travo_request_id: order.travo_request_id,
  payment_status: order.payment_status,
})

export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Use POST' })

  try {
    const admin = getAdminClient()

    // ── 1. Who is ordering? ─────────────────────────────────────
    const token = (req.headers.authorization ?? '').replace(/^Bearer\s+/i, '')
    if (!token) return res.status(401).json({ error: 'Please sign in to place an order.' })
    const { data: auth, error: authErr } = await admin.auth.getUser(token)
    if (authErr || !auth.user)
      return res.status(401).json({ error: 'Please sign in to place an order.' })
    const userId = auth.user.id
    if (!process.env.PAYSTACK_SECRET_KEY) throw new OrderError('Payment is not configured.', 503)

    // ── 2. Validate what the browser sent ───────────────────────
    let body: any
    try {
      body = req.body ?? {}
    } catch {
      throw new OrderError('Request body must be valid JSON.', 400)
    }

    const checkoutKey = typeof body?.checkout_key === 'string' ? body.checkout_key : ''
    if (!UUID.test(checkoutKey)) throw new OrderError('Invalid checkout session. Refresh checkout.')
    const acknowledgedOrderId = body.acknowledged_order_id ?? null
    if (acknowledgedOrderId !== null &&
        (typeof acknowledgedOrderId !== 'string' || !UUID.test(acknowledgedOrderId))) {
      throw new OrderError('Invalid checkout recovery selection. Refresh checkout.', 400)
    }
    const str = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '')
    const fullName = str(body.fullName, 120)
    const phone = str(body.phone, 30)
    const address = str(body.deliveryAddress, 300)
    const state = str(body.state, 60)
    // Optional: the address suggestion the customer picked at checkout. Using it
    // here keeps the charged quote identical to the one they were shown.
    const placeId =
      body.placeId === undefined || body.placeId === null ? undefined : String(body.placeId)
    if (placeId !== undefined && !PLACE_ID_RE.test(placeId)) {
      throw new OrderError('Invalid address selection. Please pick your address again.')
    }
    if (!fullName) throw new OrderError('Full name is required.')
    if (phone.replace(/\D/g, '').length < 7)
      throw new OrderError('A valid phone number is required.')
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
      const count = (wanted.get(slug) ?? 0) + qty
      if (count > MAX_QTY) throw new OrderError('Invalid quantity in your cart.')
      wanted.set(slug, count)
    }
    const fingerprint = createHash('sha256')
      .update(
        JSON.stringify([
          [...wanted.entries()].sort(([a], [b]) => a.localeCompare(b)),
          fullName,
          phone,
          address,
          state,
          placeId ?? '',
        ]),
      )
      .digest('hex')
    const { data: existing, error: existingErr } = await admin
      .from('orders')
      .select('*')
      .eq('user_id', userId)
      .eq('checkout_key', checkoutKey)
      .maybeSingle()
    if (existingErr) throw existingErr
    if (existing) {
      if (existing.checkout_fingerprint !== fingerprint)
        throw new OrderError('Checkout details changed. Review your saved order.', 409)
      return res.status(200).json({ order: publicOrder(existing) })
    }
    const priced = await priceOrder(admin, wanted, address, state, placeId)
    if (kobo(expectedTotal) !== kobo(priced.amounts.total_ngn)) {
      return res.status(409).json({
        code: 'TOTAL_CHANGED',
        error: 'Prices or delivery changed. Please review your order.',
        items: priced.lines.map((l) => ({ slug: l.slug, price_ngn: l.unitPriceKobo / 100 })),
        quote: priced.quote,
        ...priced.amounts,
      })
    }
    const { data: order, error: saveErr } = await admin
      .rpc('orena_save_checkout_guarded', {
        p_user_id: userId,
        p_checkout_key: checkoutKey,
        p_fingerprint: fingerprint,
        p_order: {
          full_name: fullName,
          phone,
          delivery_address: address,
          state,
          travo_place_id: placeId ?? null,
          ...priced.amounts,
        },
        p_items: priced.items,
        p_acknowledged_order_id: acknowledgedOrderId,
      })
      .single()
    if (saveErr) {
      if (saveErr.message.includes('CHECKOUT_KEY_CONFLICT'))
        throw new OrderError('Checkout details changed. Review your saved order.', 409)
      throw saveErr
    }
    // The RPC is not represented in the generated Supabase types yet.
    // Narrow its runtime result before reading either returned column.
    if (
      !order ||
      typeof order !== 'object' ||
      !('order_data' in order) ||
      !order.order_data ||
      typeof order.order_data !== 'object' ||
      Array.isArray(order.order_data) ||
      !('requires_confirmation' in order) ||
      typeof order.requires_confirmation !== 'boolean'
    ) {
      throw new OrderError('Could not confirm your saved checkout. Please try again.', 503)
    }
    if (order.requires_confirmation) {
      return res.status(409).json({
        code: 'PENDING_CHECKOUT_EXISTS',
        error: 'An unpaid order already contains the same cart.',
        order: publicOrder(order.order_data),
      })
    }
    return res.status(200).json({ order: publicOrder(order.order_data) })
  } catch (e) {
    if (e instanceof OrderError)
      return res.status(e.status).json({ error: e.message, code: e.code })
    console.error('create-order error', e)
    return res.status(500).json({ error: 'Could not place your order. Please try again.' })
  }
}


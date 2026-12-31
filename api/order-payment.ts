// Authenticated payment initialization/resume/verification for an existing order.
// No customer-supplied amount, email or reference is ever sent to Paystack.
import type { VercelRequest, VercelResponse } from '@vercel/node'
import { randomUUID, createHash } from 'node:crypto'
import { getAdminClient } from './_lib/env.js'
import { OrderError, kobo, priceOrder } from './_lib/checkoutPricing.js'
import {
  paystackSecret,
  initializePayment,
  verifyPayment,
  settleSuccess,
  markFailed,
  type PaymentAttempt,
} from './_lib/paystack.js'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const reviewHash = (
  items: { product_slug: string; quantity: number; price_ngn: number }[],
  fee: number,
) =>
  createHash('sha256')
    .update(
      JSON.stringify([
        items
          .map((x) => [x.product_slug, x.quantity, kobo(x.price_ngn)])
          .sort((a, b) => String(a[0]).localeCompare(String(b[0]))),
        kobo(fee),
      ]),
    )
    .digest('hex')

export default async function handler(req: VercelRequest, res: VercelResponse) {
  res.setHeader('Cache-Control', 'no-store')
  if (req.method !== 'POST') return res.status(405).json({ error: 'Use POST' })
  try {
    const admin = getAdminClient()
    paystackSecret()
    const token = (req.headers.authorization ?? '').replace(/^Bearer\s+/i, '')
    if (!token) return res.status(401).json({ error: 'Please sign in.' })
    const { data: auth, error: authError } = await admin.auth.getUser(token)
    if (authError || !auth.user) return res.status(401).json({ error: 'Please sign in.' })
    const body = req.body ?? {}
    const orderId = typeof body.order_id === 'string' ? body.order_id : ''
    const action = body.action
    if (!UUID.test(orderId) || (action !== 'start' && action !== 'verify'))
      throw new OrderError('Invalid payment request.', 400)
    const { data: order, error: orderError } = await admin
      .from('orders')
      .select('*')
      .eq('id', orderId)
      .eq('user_id', auth.user.id)
      .maybeSingle()
    if (orderError) throw orderError
    if (!order) throw new OrderError('Order not found.', 404)
    if (order.payment_status === 'paid') return res.status(200).json({ status: 'paid' })
    if (!order.checkout_key)
      throw new OrderError(
        'This order was created under the older payment flow. Contact support to reconcile it.',
        409,
        'LEGACY_ORDER',
      )
    if (order.order_status !== 'pending')
      throw new OrderError('This order cannot be paid online.', 409)
    const { data: attempts, error: attemptError } = await admin
      .from('order_payment_attempts')
      .select('reference,order_id,amount_kobo,state,access_code')
      .eq('order_id', order.id)
      .order('created_at', { ascending: false })
    if (attemptError) throw attemptError
    const history = (attempts ?? []) as PaymentAttempt[]
    if (history.some((a) => a.state === 'review'))
      throw new OrderError(
        'A payment on this order needs manual review. Please contact support.',
        409,
      )
    let active = history.find((a) => a.state === 'ready' || a.state === 'initializing')
    if (active) {
      const verified = await verifyPayment(active.reference)
      console.log('[Payment verification]', {
        reference: active.reference,
        provider_status: verified?.status ?? 'not_found',
        attempt_status: active.state,
        test_mode: process.env.PAYSTACK_SECRET_KEY?.startsWith('sk_test_'),
      })
      if (verified?.status === 'success') {
        const result = await settleSuccess(admin, verified)
        if (result === 'paid' || result === 'already')
          return res.status(200).json({ status: 'paid' })
        throw new OrderError('Payment needs manual review. Do not pay again.', 409)
      }
      if (verified?.status === 'failed') {
        await markFailed(admin, active)
        active = undefined
      } else if (action === 'verify') {
        return res.status(200).json({ status: 'pending' })
      } else if (verified?.status && verified.status !== 'abandoned') {
        return res.status(200).json({
          status: 'pending',
          message: 'A payment is still being processed. Do not pay again; check status shortly.',
        })
      } else {
        // Reopen the SAME access code only. A closed popup is not a failed charge.
        // Missing access code means initialization was interrupted; never guess a new reference.
        if (!active.access_code)
          return res.status(200).json({
            status: 'pending',
            message:
              'Payment initialization is not yet confirmed. Check again shortly or contact support.',
          })
        if (kobo(body.expected_total_ngn) !== Number(active.amount_kobo)) {
          throw new OrderError(
            'The saved order amount differs. Open the order details before paying.',
            409,
          )
        }
        return res
          .status(200)
          .json({ status: 'ready', access_code: active.access_code, reference: active.reference })
      }
    }
    if (action === 'verify')
      return res.status(200).json({ status: history.length ? 'failed' : 'pending' })
    if (!auth.user.email) throw new OrderError('An email address is required to pay.', 422)
    const expected = Number(body.expected_total_ngn)
    if (!Number.isSafeInteger(kobo(expected)) || expected <= 0)
      throw new OrderError('Review the order total before paying.')
    // Reuse the server quote from the immediately preceding checkout for the first attempt.
    // Otherwise revalidate the saved cart, availability, unit prices and delivery fee.
    let priced: Awaited<ReturnType<typeof priceOrder>> | null = null
    const fresh =
      history.length === 0 &&
      Number.isFinite(Date.parse(order.created_at)) &&
      Date.now() - Date.parse(order.created_at) < 60000 &&
      kobo(expected) === kobo(order.total_ngn)
    if (!fresh) {
      const { data: items, error: itemsError } = await admin
        .from('order_items')
        .select('product_slug,quantity,price_ngn')
        .eq('order_id', order.id)
      if (itemsError) throw itemsError
      const stored = items ?? []
      const wanted = new Map<string, number>()
      for (const item of stored)
        wanted.set(item.product_slug, (wanted.get(item.product_slug) ?? 0) + Number(item.quantity))
      priced = await priceOrder(
        admin,
        wanted,
        order.delivery_address,
        order.state,
        order.travo_place_id ?? undefined,
      )
      const key = reviewHash(priced.items, priced.amounts.delivery_fee_ngn)
      const changed = key !== reviewHash(stored, order.delivery_fee_ngn)
      if (
        kobo(expected) !== kobo(priced.amounts.total_ngn) ||
        (changed && body.review_key !== key)
      ) {
        return res.status(409).json({
          code: 'PAYMENT_PRICE_CHANGED',
          error: 'Review the updated prices and delivery fee before paying.',
          review_key: key,
          items: priced.items,
          ...priced.amounts,
        })
      }
    }
    const reference = 'ORP-' + randomUUID()
    const { data: claimed, error: claimError } = await admin
      .rpc('orena_claim_payment', {
        p_order_id: order.id,
        p_user_id: auth.user.id,
        p_reference: reference,
        p_expected_total: expected,
        p_priced: priced?.amounts ?? null,
        p_items: priced?.items ?? null,
      })
      .single()
    if (claimError) {
      if (
        /ORDER_NOT_PAYABLE|PAYMENT_REVIEW_REQUIRED|PRICE_REVIEW_REQUIRED/.test(claimError.message)
      )
        throw new OrderError('The order changed. Reload its details before paying.', 409)
      throw claimError
    }
    if (!claimed) throw new OrderError('Payment reservation could not be confirmed.', 503)
    const attempt = claimed as PaymentAttempt
    if (Number(attempt.amount_kobo) !== kobo(expected))
      throw new OrderError('The order total changed. Reload before paying.', 409)
    if (attempt.reference !== reference) {
      return res.status(200).json({
        status: 'pending',
        message: 'A payment session already exists. Check this order again shortly.',
      })
    }
    const accessCode = await initializePayment(auth.user.email, attempt)
    const { data: updated, error: updateError } = await admin
      .from('order_payment_attempts')
      .update({ access_code: accessCode, state: 'ready', updated_at: new Date().toISOString() })
      .eq('reference', reference)
      .eq('state', 'initializing')
      .select('reference')
      .maybeSingle()
    if (updateError) throw updateError
    if (!updated)
      return res.status(200).json({
        status: 'pending',
        message: 'Payment status changed. Check the order before paying.',
      })
    const { data: latest, error: latestError } = await admin
      .from('orders')
      .select('payment_status,order_status,paystack_ref')
      .eq('id', order.id)
      .single()
    if (latestError) throw latestError
    if (latest.payment_status === 'paid') return res.status(200).json({ status: 'paid' })
    if (latest.order_status !== 'pending' || latest.paystack_ref !== reference)
      throw new OrderError('Order status changed. Check your order.', 409)
    return res.status(200).json({ status: 'ready', access_code: accessCode, reference })
  } catch (e) {
    if (e instanceof OrderError)
      return res.status(e.status).json({ error: e.message, code: e.code })
    console.error(
      'order-payment error',
      e instanceof Error ? e.message : 'database or provider error',
    )
    return res
      .status(503)
      .json({ error: 'Could not prepare or verify payment. Check this order before trying again.' })
  }
}

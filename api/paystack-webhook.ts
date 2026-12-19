// api/paystack-webhook.ts  (REPLACES the previous version)
//
// CHANGED vs the old version:
//   1. Looks up the order FIRST and checks that the amount Paystack says was
//      paid is at least the order total (and in NGN). Before, any successful
//      Paystack charge marked the order paid, whatever the amount.
//   2. Underpayments are NOT marked paid — the order stays pending, the
//      Paystack details are saved on it, and you get a WhatsApp alert.
//   3. Idempotent: Paystack re-sends events, so an order that is already paid
//      is acknowledged without being re-processed (no duplicate WhatsApp).
//   4. Removed the DEBUG console.log lines.

import type { VercelRequest, VercelResponse } from '@vercel/node'
import { createClient } from '@supabase/supabase-js'
import crypto from 'crypto'

// Vercel parses JSON bodies by default, but signature verification needs
// the exact raw bytes Paystack signed — parsing first would change
// whitespace/key order and break the HMAC comparison. So we disable the
// built-in parser and read the raw body ourselves.
import dotenv from 'dotenv'
import path from 'path'

dotenv.config({ path: path.resolve(process.cwd(), '.env.webhook.local') })
export const config = {
  api: {
    bodyParser: false,
  },
}

const readRawBody = (req: VercelRequest): Promise<string> => {
  return new Promise((resolve, reject) => {
    let data = ''
    req.on('data', (chunk) => {
      data += chunk
    })
    req.on('end', () => resolve(data))
    req.on('error', reject)
  })
}

// Service-role client — bypasses RLS. This must NEVER be used in
// frontend code; it only exists here because this file runs
// server-side on Vercel, never in the browser.
const supabaseAdmin = createClient(
  process.env.SUPABASE_URL as string,
  (process.env.SUPABASE_SERVICE_KEY ?? process.env.LOCAL_SUPABASE_SERVICE_KEY) as string,
)

interface PaystackChargeSuccessData {
  reference: string
  amount: number // kobo
  currency?: string
  channel?: string // how they actually paid: card, bank, bank_transfer, ussd, qr, ...
  status: string
  metadata?: {
    order_id?: string
    order_ref?: string
  }
}

interface PaystackWebhookPayload {
  event: string
  data: PaystackChargeSuccessData
}

const notifyAdminWhatsApp = async (message: string) => {
  const apiKey = process.env.WASENDER_API_KEY
  const adminNumber = process.env.ADMIN_PHONE
  if (!apiKey || !adminNumber) return // optional — skip silently if not configured

  try {
    await fetch('https://wasenderapi.com/api/send-message', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        to: adminNumber,
        text: message,
      }),
    })
  } catch (err) {
    console.error('Wasender notification failed:', err)
  }
}

// orders.payment_method only allows card / bank_transfer / ussd. Other channels
// (qr, mobile_money, apple_pay, ...) are left unset here; the exact channel is
// still kept in orders.paystack_data.
const methodFromChannel = (channel?: string): 'card' | 'bank_transfer' | 'ussd' | null => {
  switch ((channel ?? '').toLowerCase()) {
    case 'card':
      return 'card'
    case 'bank_transfer':
    case 'bank':
    case 'eft':
      return 'bank_transfer'
    case 'ussd':
      return 'ussd'
    default:
      return null
  }
}

const naira = (kobo: number) => `₦${(kobo / 100).toLocaleString('en-NG')}`

export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' })
  }

  const secret = process.env.PAYSTACK_SECRET_KEY
  if (!secret) {
    console.error('PAYSTACK_SECRET_KEY is not set')
    return res.status(500).json({ error: 'Server misconfigured' })
  }

  const rawBody = await readRawBody(req)

  // Verify this request genuinely came from Paystack. Paystack signs the
  // raw request body with your secret key using HMAC-SHA512 and sends the
  // result in the x-paystack-signature header. If it doesn't match, this
  // is not a real Paystack request — reject it.
  const expectedSignature = crypto.createHmac('sha512', secret).update(rawBody).digest('hex')

  const receivedSignature = req.headers['x-paystack-signature']

  if (receivedSignature !== expectedSignature) {
    console.error('Paystack webhook signature mismatch — request rejected')
    return res.status(401).json({ error: 'Invalid signature' })
  }

  let payload: PaystackWebhookPayload
  try {
    payload = JSON.parse(rawBody)
  } catch {
    return res.status(400).json({ error: 'Invalid JSON' })
  }

  // Only act on successful charges — ignore all other event types
  // (Paystack sends many: transfer events, subscription events, etc.)
  if (payload.event !== 'charge.success') {
    return res.status(200).json({ received: true, ignored: payload.event })
  }

  const { data } = payload
  const orderId = data.metadata?.order_id
  const orderRef = data.metadata?.order_ref ?? data.reference

  if (!orderId && !orderRef) {
    console.error('Webhook payload missing both order_id and order_ref/reference')
    return res.status(400).json({ error: 'Missing order identifier' })
  }

  // ── 1. Find the order ──────────────────────────────────────────
  // Prefer matching by order_id (direct primary key, unambiguous).
  // Fall back to ref if metadata was somehow missing it.
  const find = supabaseAdmin.from('orders').select('id, ref, total_ngn, payment_status')
  const { data: order, error: findErr } = orderId
    ? await find.eq('id', orderId).maybeSingle()
    : await find.eq('ref', orderRef).maybeSingle()

  if (findErr) {
    console.error('Failed to look up order from webhook:', findErr)
    return res.status(500).json({ error: 'Failed to look up order' })
  }

  if (!order) {
    // 200 so Paystack stops retrying; a human needs to look at this one.
    console.error('Webhook for unknown order', { orderId, orderRef, reference: data.reference })
    await notifyAdminWhatsApp(
      `⚠️ Paystack payment ${data.reference} (${naira(data.amount)}) matches NO order. Check Paystack.`,
    )
    return res.status(200).json({ received: true, ignored: 'unknown order' })
  }

  // ── 2. Already processed? (Paystack retries events) ────────────
  if (order.payment_status === 'paid') {
    return res.status(200).json({ received: true, order: order.ref, already: true })
  }

  // ── 3. Did they pay what the order costs? ──────────────────────
  const expectedKobo = Math.round(Number(order.total_ngn) * 100)
  const paidEnough = data.amount >= expectedKobo
  const rightCurrency = !data.currency || data.currency === 'NGN'

  if (!paidEnough || !rightCurrency || data.status !== 'success') {
    console.error('Paystack amount/currency mismatch', {
      order: order.ref,
      expectedKobo,
      paidKobo: data.amount,
      currency: data.currency,
      status: data.status,
    })
    // Keep the evidence on the order but do NOT mark it paid or confirmed.
    await supabaseAdmin
      .from('orders')
      .update({ paystack_ref: data.reference, paystack_data: data })
      .eq('id', order.id)
    await notifyAdminWhatsApp(
      `⚠️ Payment problem on order ${order.ref}: paid ${naira(data.amount)} ` +
        `${data.currency ?? ''}, expected ${naira(expectedKobo)}. NOT confirmed — review in Paystack.`,
    )
    return res.status(200).json({ received: true, order: order.ref, flagged: true })
  }

  // ── 4. Mark it paid ────────────────────────────────────────────
  // `.neq('payment_status','paid')` makes this safe if two copies of the same
  // event arrive at once: only one of them updates a row.
  const { data: updated, error } = await supabaseAdmin
    .from('orders')
    .update({
      payment_status: 'paid',
      order_status: 'confirmed',
      paystack_ref: data.reference,
      paystack_data: data,
      ...(methodFromChannel(data.channel) ? { payment_method: methodFromChannel(data.channel) } : {}),
    })
    .eq('id', order.id)
    .neq('payment_status', 'paid')
    .select()
    .maybeSingle()

  if (error) {
    console.error('Failed to update order from webhook:', error)
    return res.status(500).json({ error: 'Failed to update order' })
  }
  if (!updated) {
    return res.status(200).json({ received: true, order: order.ref, already: true })
  }

  await notifyAdminWhatsApp(
    `✅ Payment received for order ${updated.ref} — ${naira(data.amount)}`,
  )

  return res.status(200).json({ received: true, order: updated.ref })
}

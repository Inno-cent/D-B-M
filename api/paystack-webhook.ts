// Only a signed Paystack event for a server-registered reference can settle an order.
import type { VercelRequest, VercelResponse } from '@vercel/node'
import { createHmac, timingSafeEqual } from 'node:crypto'
import { getAdminClient } from './_lib/env.js'
import { paystackSecret, settleSuccess } from './_lib/paystack.js'

export const config = { api: { bodyParser: false } }
const readRaw = async (req: VercelRequest): Promise<Buffer> => {
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of req) {
    const b = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
    size += b.length
    if (size > 1024 * 1024) throw new Error('Webhook body too large')
    chunks.push(b)
  }
  return Buffer.concat(chunks)
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' })
  try {
    const raw = await readRaw(req)
    const signature = req.headers['x-paystack-signature']
    const expected = createHmac('sha512', paystackSecret()).update(raw).digest()
    if (
      typeof signature !== 'string' ||
      !/^[0-9a-f]{128}$/i.test(signature) ||
      !timingSafeEqual(expected, Buffer.from(signature, 'hex'))
    ) {
      return res.status(401).json({ error: 'Invalid signature' })
    }
    let payload: any
    try {
      payload = JSON.parse(raw.toString('utf8'))
    } catch {
      return res.status(400).json({ error: 'Invalid JSON' })
    }
    if (payload?.event !== 'charge.success') return res.status(200).json({ received: true })
    if (!payload.data || payload.data.status !== 'success')
      return res.status(400).json({ error: 'Invalid payment event' })
    const result = await settleSuccess(getAdminClient(), payload.data)
    // Unknown legacy transactions are logged for manual reconciliation, never matched by metadata.
    return res.status(200).json({ received: true, result })
  } catch (e) {
    console.error(
      'Paystack webhook error',
      e instanceof Error ? e.message : 'database/payment error',
    )
    return res.status(500).json({ error: 'Could not process payment event' })
  }
}

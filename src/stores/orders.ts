import { defineStore } from 'pinia'
import { ref } from 'vue'
import { supabase } from '../lib/supabase'
import { useAuthStore } from './auth'
import { usePricesStore } from './prices'
import type { Order, OrderItem } from '../types/database'
import type { CartItem } from './cart'

export interface PriceMismatch {
  product_slug: string
  product_name: string
  cart_price: number
  live_price: number
}

// What /api/create-order returns for a new order.
export interface CreatedOrder {
  id: string
  ref: string
  subtotal_ngn: number
  delivery_fee_ngn: number
  total_ngn: number
  travo_quote_id: string | null
  travo_request_id: string | null
  payment_status: Order['payment_status']
}

export class PendingCheckoutError extends Error {
  order: CreatedOrder
  constructor(order: CreatedOrder) {
    super('An unpaid order already contains the same cart.')
    this.order = order
  }
}

export interface TotalChangedDetails {
  items: { slug: string; price_ngn: number }[]
  quote: { quote_id: string; request_id: string | null; amount_kobo: number; fee_ngn: number }
  subtotal_ngn: number
  delivery_fee_ngn: number
  total_ngn: number
}

/** Thrown when prices or the delivery fee changed since the customer last looked. */
export class TotalChangedError extends Error {
  details: TotalChangedDetails
  constructor(details: TotalChangedDetails) {
    super('Prices or delivery changed. Please review your order.')
    this.details = details
  }
}

export interface PaymentSession {
  status: 'ready' | 'pending' | 'paid' | 'failed'
  access_code?: string
  reference?: string
  message?: string
}
export interface PaymentReview {
  review_key: string
  items: {product_slug:string;product_name:string;quantity:number;unit:string;price_ngn:number;subtotal_ngn:number}[]
  subtotal_ngn:number
  delivery_fee_ngn:number
  total_ngn:number
}
export class PaymentPriceChangedError extends Error {
  details: PaymentReview
  constructor(details:PaymentReview) { super('Review the updated order total before paying.'); this.details=details }
}

// Prefer an already-synchronized, unexpired session for verification. If auth
// must refresh, bound that wait so the status button cannot spin forever.
async function paymentAccessToken(action: 'start' | 'verify'): Promise<string> {
  if (action === 'verify') {
    const auth = useAuthStore()
    const cached = auth.session
    if (cached?.access_token && cached.user.id === auth.user?.id &&
        typeof cached.expires_at === 'number' && cached.expires_at > Date.now() / 1000 + 30) {
      return cached.access_token
    }
  }
  let timeout: ReturnType<typeof setTimeout> | undefined
  try {
    const { data, error } = await Promise.race([
      supabase.auth.getSession(),
      new Promise<never>((_, reject) => {
        timeout = setTimeout(() => reject(new Error('Your sign-in session is not responding. Reload the page or sign in again.')), 12000)
      }),
    ])
    if (error) throw new Error('Could not check your sign-in session. Please sign in again.')
    const token = data.session?.access_token
    if (!token) throw new Error('Please sign in.')
    return token
  } finally {
    if (timeout !== undefined) clearTimeout(timeout)
  }
}

export const orderPayment = async (
  orderId:string, action:'start'|'verify', expectedTotalNgn?:number,reviewKey?:string
):Promise<PaymentSession>=>{
  const token = await paymentAccessToken(action)
  const controller = action === 'verify' ? new AbortController() : undefined
  const timeout = controller ? setTimeout(() => controller.abort(), 25000) : undefined
  try {
    const response = await fetch('/api/order-payment',{
      method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+token},
      body:JSON.stringify({order_id:orderId,action,expected_total_ngn:expectedTotalNgn,review_key:reviewKey}),
      ...(controller ? { signal: controller.signal } : {}),
    })
    const body = await response.json().catch(() => ({}))
    if(response.status===409&&body.code==='PAYMENT_PRICE_CHANGED') throw new PaymentPriceChangedError(body as PaymentReview)
    if(!response.ok) throw new Error(body.error||'Unable to check payment. Try again.')
    if (!['ready', 'pending', 'paid', 'failed'].includes(body.status)) {
      throw new Error('The payment service returned an unexpected response. Check the order before trying again.')
    }
    return body as PaymentSession
  } catch (error) {
    if (controller?.signal.aborted) {
      throw new Error('Payment verification timed out. Check payment status again before paying.')
    }
    throw error
  } finally {
    if (timeout !== undefined) clearTimeout(timeout)
  }
}

export const useOrdersStore = defineStore('orders', () => {
  const orders = ref<Order[]>([])
  const loading = ref(false)
  const error = ref<string | null>(null)

  // Admin-only: all orders across every customer, kept in a separate array
  // from `orders` (which is "my orders" for the logged-in customer) so the
  // two views can never clobber each other's state.
  const adminOrders = ref<Order[]>([])
  const adminLoading = ref(false)
  const adminError = ref<string | null>(null)

  const reconfirmPrices = async (items: CartItem[]): Promise<PriceMismatch[]> => {
    const prices = usePricesStore()
    const mismatches: PriceMismatch[] = []
    for (const item of items) {
      const live = await prices.fetchPriceBySlug(item.product_slug)
      if (!live) continue
      if (live.price_ngn !== item.price_ngn) {
        mismatches.push({
          product_slug: item.product_slug,
          product_name: item.product_name,
          cart_price: item.price_ngn,
          live_price: live.price_ngn,
        })
      }
    }
    return mismatches
  }

  // The browser no longer writes orders (or any prices) to the database.
  // It sends WHAT the customer wants; /api/create-order prices every line from
  // trusted data, requests the Travo delivery fee itself, and saves the order.
  // `expectedTotalNgn` is the total the customer is looking at — if the real
  // total differs, the server creates nothing and answers with the new numbers
  // (see TotalChangedError) so the customer can review and confirm.
  const createOrder = async (params: {
    items: CartItem[]
    fullName: string
    phone: string
    deliveryAddress: string
    state: string
    /** place_id of the address suggestion the customer picked, if any. */
    placeId?: string | null
    expectedTotalNgn: number
    checkoutKey: string
    acknowledgedOrderId?: string
  }): Promise<CreatedOrder> => {
    const { data: sessionData } = await supabase.auth.getSession()
    const token = sessionData.session?.access_token
    if (!token) throw new Error('You must be logged in to place an order')

    const res = await fetch('/api/create-order', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        items: params.items.map((i) => ({ slug: i.product_slug, quantity: i.quantity })),
        fullName: params.fullName,
        phone: params.phone,
        deliveryAddress: params.deliveryAddress,
        state: params.state,
        ...(params.placeId ? { placeId: params.placeId } : {}),
        expected_total_ngn: params.expectedTotalNgn,
        checkout_key: params.checkoutKey,
        ...(params.acknowledgedOrderId ? { acknowledged_order_id: params.acknowledgedOrderId } : {}),
      }),
    })
    const body = await res.json().catch(() => ({}))

    if (res.status === 409 && body.code === 'PENDING_CHECKOUT_EXISTS') {
      const candidate = body.order as CreatedOrder | undefined
      if (!candidate || typeof candidate.id !== 'string' || typeof candidate.ref !== 'string' ||
          typeof candidate.total_ngn !== 'number') {
        throw new Error('Could not read your saved order. Refresh checkout before trying again.')
      }
      throw new PendingCheckoutError(candidate)
    }
    if (res.status === 409 && body.code === 'TOTAL_CHANGED') {
      throw new TotalChangedError(body as TotalChangedDetails)
    }
    if (!res.ok) throw new Error(body.error || 'Could not place your order. Please try again.')

    const created = body.order as CreatedOrder
    return created
  }

  const fetchMyOrders = async (userId: string) => {
    loading.value = true
    error.value = null
    try {
      const { data, error: err } = await supabase
        .from('orders')
        .select('*')
        .eq('user_id', userId)
        .order('created_at', { ascending: false })
      if (err) throw err
      orders.value = (data ?? []) as Order[]
    } catch (e) {
      error.value = e instanceof Error ? e.message : 'Failed to load orders'
    } finally {
      loading.value = false
    }
  }

  // Admin-only — every order across every customer. Relies on an RLS
  // SELECT policy on `orders` that allows admins to read rows they don't
  // own; the existing policies described in the project doc only cover
  // UPDATE (admin-only) and each customer reading their own rows. If this
  // comes back empty despite orders existing, that policy is almost
  // certainly missing — see the migration note alongside AdminOrdersView.
  const fetchAllOrders = async () => {
    adminLoading.value = true
    adminError.value = null
    try {
      const { data, error: err } = await supabase
        .from('orders')
        .select('*')
        .order('created_at', { ascending: false })
      if (err) throw err
      adminOrders.value = (data ?? []) as Order[]
    } catch (e) {
      adminError.value = e instanceof Error ? e.message : 'Failed to load orders'
    } finally {
      adminLoading.value = false
    }
  }

  const fetchOrderItems = async (orderId: string): Promise<OrderItem[]> => {
    const { data, error: err } = await supabase
      .from('order_items')
      .select('*')
      .eq('order_id', orderId)
    if (err) {
      error.value = err.message
      return []
    }
    return (data ?? []) as OrderItem[]
  }

  const fetchOrderByRef = async (ref: string): Promise<Order | null> => {
    const { data, error: err } = await supabase.from('orders').select('*').eq('ref', ref).single()
    if (err) {
      error.value = err.message
      return null
    }
    return data as Order
  }

  return {
    orders,
    loading,
    error,
    adminOrders,
    adminLoading,
    adminError,
    reconfirmPrices,
    createOrder,
    fetchMyOrders,
    fetchAllOrders,
    fetchOrderItems,
    fetchOrderByRef,
  }
})

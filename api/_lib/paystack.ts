import type { SupabaseClient } from '@supabase/supabase-js'
import { loadLocalEnv } from './env.js'
import { OrderError } from './checkoutPricing.js'

export interface PaymentAttempt {
  reference: string
  order_id: string
  amount_kobo: number
  state: 'initializing'|'ready'|'failed'|'paid'|'review'
  access_code: string|null
}

export const paystackSecret = () => {
  loadLocalEnv()
  const secret = process.env.PAYSTACK_SECRET_KEY
  if (!secret) throw new OrderError('Payment is not configured.',503)
  return secret
}

const request = async(path: string, body?: Record<string,unknown>) => {
  const ctrl=new AbortController()
  const timer=setTimeout(()=>ctrl.abort(),15000)
  try {
    const response=await fetch('https://api.paystack.co'+path,{
      method:body?'POST':'GET',
      headers:{Authorization:'Bearer '+paystackSecret(), 'Content-Type':'application/json', Accept:'application/json'},
      ...(body?{body:JSON.stringify(body)}:{}),signal:ctrl.signal,
    })
    const json=await response.json().catch(()=>null)
    return {response,json}
  } finally { clearTimeout(timer) }
}

export const initializePayment = async (email:string, attempt: PaymentAttempt) => {
  const {response,json}=await request('/transaction/initialize',{
    email, amount:String(attempt.amount_kobo), reference:attempt.reference,
    currency:'NGN',channels:['card','bank_transfer','ussd'],
  })
  if(!response.ok || json?.status!==true || json?.data?.reference!==attempt.reference ||
      typeof json?.data?.access_code!=='string' || !json.data.access_code) {
    // Don't issue a second reference when the provider may have accepted the first.
    console.error('Paystack initialization could not be confirmed',response.status)
    throw new OrderError('Payment initialization could not be confirmed. Check this order again before paying.',503,'INITIALIZATION_UNCERTAIN')
  }
  return json.data.access_code as string
}

export const verifyPayment = async (reference:string) => {
  const {response,json}=await request('/transaction/verify/'+encodeURIComponent(reference))
  if((response.status===400 || response.status===404) &&
      /transaction reference not found|transaction not found/i.test(String(json?.message ?? ''))) {
    return null
  }
  if(!response.ok || json?.status!==true || json?.data?.reference!==reference ||
      typeof json?.data?.status!=='string') {
    throw new OrderError('We could not check your payment yet. Please try again shortly.',503)
  }
  return json.data as Record<string,unknown>
}

const channelMethod=(channel:unknown) => {
  if(channel==='card') return 'card'
  if(channel==='bank_transfer'||channel==='bank'||channel==='eft') return 'bank_transfer'
  if(channel==='ussd') return 'ussd'
  return null
}

// Only persist the fields needed for reconciliation; do not expose the raw
// Paystack authorization/card/customer metadata through customer order reads.
const summary=(data:Record<string,unknown>)=>({
  reference:data.reference, amount:data.amount, currency:data.currency,
  status:data.status, channel:data.channel, paid_at:data.paid_at, id:data.id, domain:data.domain
})

const notify = async(message:string) => {
  const key=process.env.WASENDER_API_KEY, to=process.env.ADMIN_PHONE
  if(!key||!to) return
  try {
    const r=await fetch('https://wasenderapi.com/api/send-message',{
      method:'POST',headers:{Authorization:'Bearer '+key,'Content-Type':'application/json'},
      body:JSON.stringify({to,text:message}),signal:AbortSignal.timeout(5000)
    })
    if(!r.ok) console.error('Wasender notification failed',r.status)
  } catch {console.error('Wasender notification failed')}
}

export const settleSuccess=async(admin:SupabaseClient,data:Record<string,unknown>)=>{
  if(data.status!=='success' || typeof data.reference!=='string' || !data.reference ||
     typeof data.amount!=='number' || !Number.isSafeInteger(data.amount) || data.amount<1 ||
     typeof data.currency!=='string') {
    throw new OrderError('Invalid payment confirmation.',422)
  }
  const {data:result,error}=await admin.rpc('orena_apply_payment_success',{
    p_reference:data.reference,p_amount_kobo:data.amount,p_currency:data.currency,
    p_method:channelMethod(data.channel),p_data:summary(data)
  })
  if(error) throw error
  if(result==='paid') {
    const {data:order}=await admin.from('orders').select('ref').eq('paystack_ref',data.reference).maybeSingle()
    await notify('✅ Payment received for order '+(order?.ref??data.reference)+' — ₦'+(data.amount/100).toLocaleString('en-NG'))
  }
  if(result==='review'||result==='unknown') {
    console.error('Payment requires review',data.reference,result)
    await notify('⚠️ Payment requires review: '+data.reference+' ('+result+'). Do not fulfill automatically.')
  }
  return result as string
}

export const markFailed=async(admin:SupabaseClient,attempt:PaymentAttempt)=>{
  const {error}=await admin.from('order_payment_attempts').update({state:'failed',updated_at:new Date().toISOString()})
    .eq('reference',attempt.reference).in('state',['initializing','ready'])
  if(error) throw error
  const {error:orderError}=await admin.from('orders').update({payment_status:'failed'})
    .eq('id',attempt.order_id).eq('paystack_ref',attempt.reference).eq('payment_status','pending').eq('order_status','pending')
  if(orderError) throw orderError
}

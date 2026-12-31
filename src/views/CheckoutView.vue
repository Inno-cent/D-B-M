<template>
  <div class="bg-cream text-earth-900 min-h-screen">
    <div class="page-hero">
      <div class="max-w-5xl mx-auto">
        <span class="section-label">Final Step</span>
        <h1 class="text-4xl md:text-5xl font-bold tracking-tight mb-3 text-earth-900">
          Checkout
        </h1>
        <p class="text-earth-600 text-lg">
          Confirm delivery details and complete payment.
        </p>
      </div>
    </div>

    <div class="max-w-5xl mx-auto px-6 md:px-10 py-12">
      <!-- Empty cart guard -->
      <div v-if="cart.isEmpty" class="text-center py-20">
        <p class="text-6xl mb-5">🛒</p>
        <h3 class="text-xl font-bold text-earth-900 mb-3">Your cart is empty</h3>
        <p class="text-earth-500 mb-8">Add something before checking out.</p>
        <RouterLink to="/products" class="btn-primary px-8 py-4"
          >Browse Products →</RouterLink
        >
      </div>

      <div v-else class="grid lg:grid-cols-3 gap-10">
        <!-- Form -->
        <div class="lg:col-span-2 space-y-6">
          <!-- Price mismatch banner — shown if reconfirmPrices found changes -->
          <div
            v-if="priceMismatches.length > 0"
            class="border-2 border-amber-300 bg-amber-50 rounded-2xl p-5"
          >
            <p class="font-bold text-amber-800 mb-2">⚠ Some prices have changed</p>
            <ul class="text-sm text-amber-700 space-y-1 mb-3">
              <li v-for="m in priceMismatches" :key="m.product_slug">
                {{ m.product_name }}: {{ cart.formatNgn(m.cart_price) }} →
                <strong>{{ cart.formatNgn(m.live_price) }}</strong>
              </li>
            </ul>
            <button
              @click="applyLivePrices"
              class="text-sm font-semibold text-amber-800 underline"
            >
              Update cart to current prices and continue
            </button>
          </div>

          <!-- Delivery details -->
          <div class="border-2 border-earth-200 rounded-2xl p-6 bg-white">
            <h3 class="font-bold text-earth-900 mb-5">Delivery Details</h3>
            <div class="grid sm:grid-cols-2 gap-4 mb-4">
              <div>
                <label
                  class="block text-xs font-semibold mb-1.5 text-earth-600 uppercase tracking-wider"
                  >Full Name</label
                >
                <input
                  v-model="form.fullName"
                  class="input-field"
                  placeholder="Your name"
                />
              </div>
              <div>
                <label
                  class="block text-xs font-semibold mb-1.5 text-earth-600 uppercase tracking-wider"
                  >Phone</label
                >
                <input v-model="form.phone" class="input-field" placeholder="+234..." />
              </div>
            </div>
            <div class="mb-4">
              <label
                class="block text-xs font-semibold mb-1.5 text-earth-600 uppercase tracking-wider"
                >Delivery Address</label
              >
              <div class="relative">
                <textarea
                  v-model="form.address"
                  rows="3"
                  class="input-field resize-none"
                  placeholder="Start typing your street, area or landmark"
                  autocomplete="off"
                  role="combobox"
                  aria-autocomplete="list"
                  aria-controls="address-suggestions"
                  :aria-expanded="showSuggestions && suggestions.length > 0"
                  @input="onAddressInput"
                  @keydown="onAddressKeydown"
                  @focus="showSuggestions = suggestions.length > 0 && !selectedPlace"
                  @blur="onAddressBlur"
                />
                <ul
                  v-if="showSuggestions && suggestions.length"
                  id="address-suggestions"
                  role="listbox"
                  class="absolute z-20 left-0 right-0 mt-1 bg-white border-2 border-earth-200 rounded-xl shadow-lg overflow-hidden max-h-64 overflow-y-auto"
                >
                  <li
                    v-for="(s, i) in suggestions"
                    :key="s.place_id"
                    role="option"
                    :aria-selected="i === activeIndex"
                    @mousedown.prevent="pickSuggestion(s)"
                    :class="[
                      'px-4 py-2.5 cursor-pointer text-sm hover:bg-forest-50',
                      i === activeIndex ? 'bg-forest-50' : '',
                    ]"
                  >
                    <span class="font-semibold text-earth-900">{{ s.main_text }}</span>
                    <span v-if="s.secondary_text" class="text-earth-500"
                      >, {{ s.secondary_text }}</span
                    >
                  </li>
                </ul>
              </div>
              <p v-if="selectedPlace" class="mt-1.5 text-xs text-forest-700">
                ✓ Address selected
              </p>
              <p v-else-if="suggestionsUnavailable" class="mt-1.5 text-xs text-earth-500">
                Address suggestions are unavailable right now. Type your full address with
                street, area and state, then get your quote.
              </p>
              <p v-else class="mt-1.5 text-xs text-earth-400">
                Pick a suggestion for the most accurate delivery price.
              </p>
            </div>
            <div class="grid sm:grid-cols-2 gap-4">
              <div>
                <label
                  class="block text-xs font-semibold mb-1.5 text-earth-600 uppercase tracking-wider"
                  >State</label
                >
                <select
                  v-model="form.state"
                  class="input-field"
                  @change="stateAutoFilled = false"
                >
                  <option value="" disabled>Select state...</option>
                  <option v-for="s in NIGERIAN_STATES" :key="s" :value="s">
                    {{ s }}
                  </option>
                </select>
                <p v-if="stateAutoFilled" class="mt-1 text-xs text-earth-400">
                  Filled in from your address
                </p>
              </div>
              <div>
                <label
                  class="block text-xs font-semibold mb-1.5 text-earth-600 uppercase tracking-wider"
                  >Delivery Fee</label
                >
                <div
                  class="input-field flex items-center"
                  :class="
                    deliveryFeeReady ? 'text-earth-900 font-semibold' : 'text-earth-400'
                  "
                >
                  <span v-if="quoteLoading">Getting quote…</span>
                  <span v-else-if="activeQuote">{{
                    cart.formatNgn(activeQuote.fee_ngn)
                  }}</span>
                  <span v-else>Calculated from your address</span>
                </div>
              </div>
            </div>

            <div class="mt-4 flex flex-wrap items-center gap-3">
              <!-- The quote is fetched automatically; the button is only for retry / refresh. -->
              <button
                v-if="quoteError && !quoteLoading"
                type="button"
                @click="fetchQuote"
                class="btn-primary px-5 py-2.5 text-sm"
              >
                Try again
              </button>
              <button
                v-else-if="activeQuote"
                type="button"
                @click="fetchQuote"
                :disabled="quoteLoading"
                class="text-xs font-semibold text-earth-500 underline disabled:opacity-50"
              >
                Refresh quote
              </button>
              <p v-if="quoteError" class="text-sm text-red-600 font-medium">
                {{ quoteError }}
              </p>
              <p v-else-if="quoteNotice" class="text-xs text-earth-500">
                {{ quoteNotice }}
              </p>
              <p v-else-if="!activeQuote && !quoteLoading" class="text-xs text-earth-500">
                Your delivery fee is worked out automatically once you enter your address
                and state.
              </p>
            </div>

            <!-- The address Travo matched — the customer confirms it before paying. -->
            <p v-if="activeQuote?.matched_address" class="mt-3 text-xs text-earth-600">
              Delivering to:
              <span class="font-semibold text-earth-900">{{
                activeQuote.matched_address
              }}</span>
            </p>

            <!-- Travo branding — required by Travo's developer terms whenever
                 a quote price is shown. -->
            <div
              v-if="activeQuote"
              class="mt-4 flex items-center gap-2 text-xs text-earth-500"
            >
              <span>Delivery quote by</span>
              <a href="https://travo.ng" target="_blank" rel="noopener">
                <img
                  src="https://services.travo.ng/wp-content/uploads/2025/04/blog-logo.png"
                  alt="Travo"
                  class="h-5 inline-block"
                />
              </a>
              <a href="https://travo.ng" target="_blank" rel="noopener" class="underline"
                >travo.ng</a
              >
              <span>·</span>
              <a
                href="https://services.travo.ng"
                target="_blank"
                rel="noopener"
                class="underline"
                >services.travo.ng</a
              >
            </div>
          </div>

          <!-- Payment -->
          <div class="border-2 border-earth-200 rounded-2xl p-6 bg-white">
            <h3 class="font-bold text-earth-900 mb-2">Payment</h3>
            <p class="text-sm text-earth-600">
              You'll pay securely with Paystack. You choose how to pay (for example card
              or bank transfer) in the next step.
            </p>
          </div>

          <!-- Validation message -->
          <p v-if="formError" class="text-sm text-red-600 font-medium">{{ formError }}</p>
          <RouterLink v-if="savedOrderRef" :to="`/orders/${savedOrderRef}`" class="text-sm font-semibold text-forest-700 underline">View saved order / resume payment</RouterLink>
        </div>

        <!-- Summary -->
        <div>
          <div class="border-2 border-earth-200 rounded-2xl p-6 bg-white sticky top-24">
            <h3 class="font-bold text-earth-900 mb-5">Order Summary</h3>
            <div class="space-y-3 text-sm mb-5 pb-5 border-b-2 border-earth-100">
              <div
                v-for="item in cart.items"
                :key="item.product_slug"
                class="flex justify-between text-earth-600"
              >
                <span
                  >{{ item.product_name }} × {{ item.quantity }} {{ item.unit
                  }}{{ item.quantity > 1 ? "s" : "" }}</span
                >
                <span class="font-semibold text-earth-900">{{
                  cart.formatNgn(item.price_ngn * item.quantity)
                }}</span>
              </div>
            </div>
            <div class="space-y-3 text-sm mb-5">
              <div class="flex justify-between text-earth-600">
                <span>Subtotal</span>
                <span class="font-semibold text-earth-900">{{
                  cart.formatNgn(cart.subtotalNgn)
                }}</span>
              </div>
              <div class="flex justify-between text-earth-600">
                <span>Delivery</span>
                <span class="font-semibold text-earth-900">
                  {{
                    deliveryFeeReady ? cart.formatNgn(deliveryFeeNgn) : "Enter address"
                  }}
                </span>
              </div>
            </div>
            <div class="border-t-2 border-earth-100 pt-4 mb-6">
              <div class="flex justify-between">
                <span class="font-bold text-earth-900">Total</span>
                <span class="font-bold text-earth-900 text-lg">{{
                  cart.formatNgn(totalNgn)
                }}</span>
              </div>
            </div>
            <!-- An unpaid order with the same cart exists under a different checkout key. -->
            <div v-if="pendingCheckout" class="border-2 border-amber-300 bg-amber-50 rounded-2xl p-5 space-y-3" role="status">
              <p class="font-bold text-amber-900">You already have an unpaid order</p>
              <p class="text-sm text-amber-800">
                {{ pendingCheckout.ref }} · {{ cart.formatNgn(pendingCheckout.total_ngn) }}.
                It contains the same products and quantities. Resume it to review its saved delivery details. If you already paid, check that order first. Only start a new order if you intend a separate purchase.
              </p>
              <div class="flex flex-col gap-3">
                <button type="button" @click="resumePendingCheckout" :disabled="submitting" class="btn-primary px-4 py-3">
                  Resume existing order
                </button>
                <button type="button" @click="handlePay(pendingCheckout.id)" :disabled="submitting" class="btn-secondary px-4 py-3">
                  Start a new order
                </button>
              </div>
            </div>
            <button
              v-else
              @click="handlePay()"
              :disabled="submitting"
              class="btn-primary w-full justify-center py-3.5 disabled:opacity-50 disabled:cursor-not-allowed"
            >
              {{ submitting ? "Processing…" : `Pay ${cart.formatNgn(totalNgn)} →` }}
            </button>
            <p class="text-xs text-earth-400 text-center mt-3">Secured by Paystack</p>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref, computed, watch, nextTick, onBeforeUnmount } from 'vue'
import { useRouter } from 'vue-router'
import { useCartStore } from '../stores/cart'
import { useOrdersStore, TotalChangedError, PaymentPriceChangedError, PendingCheckoutError, orderPayment, type PriceMismatch, type CreatedOrder } from '../stores/orders'
import { useAuthStore } from '../stores/auth'
import { usePaystack } from '../composables/usePaystack'
import { useSeo } from '../composables/useSeo'
import {
  getTravoQuote,
  searchAddresses,
  type TravoQuote,
  type AddressSuggestion,
} from '../services/travoService'
import { estimateCartWeightKg } from '../utils/cartWeight'
import { checkoutKeyFor, rememberCheckoutOrder, rememberResumedCheckout } from '../utils/checkoutSession'

const router = useRouter()
const cart     = useCartStore()
const ordersStore = useOrdersStore()
const auth     = useAuthStore()

useSeo({
  title: 'Checkout',
  path: '/checkout',
  noindex: true,
})
const { openPaystackPopup } = usePaystack()

const form = ref({
  fullName:      auth.profile?.full_name ?? '',
  phone:         auth.profile?.phone ?? '',
  address:       '',
  state:         '',
})

const NIGERIAN_STATES = [
  'Abia','Abuja','Adamawa','Akwa Ibom','Anambra','Bauchi','Bayelsa','Benue','Borno',
  'Cross River','Delta','Ebonyi','Edo','Ekiti','Enugu','Gombe','Imo','Jigawa','Kaduna',
  'Kano','Katsina','Kebbi','Kogi','Kwara','Lagos','Nasarawa','Niger','Ogun','Ondo','Osun',
  'Oyo','Plateau','Rivers','Sokoto','Taraba','Yobe','Zamfara',
]

// ── Travo delivery quote ─────────────────────────────────────────
// The quote (in naira) is added straight onto what the customer pays via
// Paystack. Travo itself is NOT paid from here — you settle each quote with
// Travo separately by bank transfer, using order.travo_quote_id as the
// payment reference.
const quote = ref<TravoQuote | null>(null)
const quoteLoading = ref(false)
const quoteNotice = ref('')
const quoteError = ref('')
const quotedFor = ref('')

// A picked suggestion identifies the address by itself; typed text needs the state too.
const quoteKey = () =>
  selectedPlace.value
    ? ['place', selectedPlace.value.place_id, estimateCartWeightKg(cart.items)].join('|')
    : [form.value.address.trim(), form.value.state, estimateCartWeightKg(cart.items)].join('|')

// ── Address suggestions (Travo address search) ───────────────────
// One token per checkout visit ties the typing-searches to the quote.
let _sessionToken = ''
const sessionToken = () => {
  if (!_sessionToken) {
    try {
      _sessionToken = crypto.randomUUID().replace(/-/g, '')
    } catch {
      _sessionToken = 'ck' + Math.random().toString(36).slice(2) + Date.now().toString(36)
    }
  }
  return _sessionToken
}

const suggestions = ref<AddressSuggestion[]>([])
const showSuggestions = ref(false)
const activeIndex = ref(-1)
const selectedPlace = ref<AddressSuggestion | null>(null)
let suggestTimer: ReturnType<typeof setTimeout> | undefined
let suggestAbort: AbortController | undefined
// If Travo's address search is down, stop asking for a while instead of failing on every keystroke.
const suggestionsUnavailable = ref(false)
let suggestDownUntil = 0

const onAddressBlur = () => {
  showSuggestions.value = false
  scheduleAutoQuote(400) // typed an address and moved on — price it
}

const onAddressInput = () => {
  // Typing again means the text no longer matches a picked suggestion.
  selectedPlace.value = null
  activeIndex.value = -1
  clearTimeout(suggestTimer)
  suggestAbort?.abort()
  const q = form.value.address.trim()
  if (q.length < 3 || Date.now() < suggestDownUntil) {
    suggestions.value = []
    showSuggestions.value = false
    return
  }
  suggestTimer = setTimeout(async () => {
    suggestAbort = new AbortController()
    const results = await searchAddresses(q, {
      state: form.value.state,
      sessionToken: sessionToken(),
      signal: suggestAbort.signal,
    })
    if (form.value.address.trim() !== q) return // customer kept typing; drop stale results
    if (results === null) {
      suggestionsUnavailable.value = true
      suggestDownUntil = Date.now() + 30_000
      suggestions.value = []
      showSuggestions.value = false
      return
    }
    suggestionsUnavailable.value = false
    suggestions.value = results
    showSuggestions.value = results.length > 0
  }, 300)
}

const pickSuggestion = (s: AddressSuggestion) => {
  clearTimeout(suggestTimer)
  suggestAbort?.abort()
  selectedPlace.value = s
  form.value.address = s.description
  suggestions.value = []
  showSuggestions.value = false
  activeIndex.value = -1
  fetchQuote() // price it straight away
}

const onAddressKeydown = (e: KeyboardEvent) => {
  const n = suggestions.value.length
  if (!showSuggestions.value || n === 0) return
  if (e.key === 'ArrowDown') {
    e.preventDefault()
    activeIndex.value = (activeIndex.value + 1) % n
  } else if (e.key === 'ArrowUp') {
    e.preventDefault()
    activeIndex.value = (activeIndex.value - 1 + n) % n
  } else if (e.key === 'Enter' && activeIndex.value >= 0) {
    e.preventDefault()
    const suggestion = suggestions.value[activeIndex.value]
    if (suggestion) pickSuggestion(suggestion)
  } else if (e.key === 'Escape') {
    showSuggestions.value = false
  }
}

// ── Automatic quote ──────────────────────────────────────────────
// Price the delivery as soon as the customer has given enough to go on, instead of
// making them press a button. A picked suggestion is quoted immediately (see
// pickSuggestion); typed text is quoted once they pause, and not while the
// suggestion list is open (they are probably about to pick one).
const stateAutoFilled = ref(false)
let autoQuoteTimer: ReturnType<typeof setTimeout> | undefined

const canQuote = computed(
  () => !!selectedPlace.value || (form.value.address.trim().length >= 8 && !!form.value.state),
)

const scheduleAutoQuote = (delay = 1000) => {
  clearTimeout(autoQuoteTimer)
  autoQuoteTimer = setTimeout(() => {
    if (!canQuote.value || quoteLoading.value || activeQuote.value || showSuggestions.value) return
    if (quoteError.value) return // don't hammer Travo after an error; "Try again" is shown
    fetchQuote()
  }, delay)
}

watch(
  () => [
    form.value.address,
    form.value.state,
    selectedPlace.value?.place_id,
    estimateCartWeightKg(cart.items),
  ],
  () => scheduleAutoQuote(1000),
)

// Travo's state names -> the names in our State dropdown.
const matchState = (raw: string): string | null => {
  const n = raw.toLowerCase().replace(/-/g, ' ').replace(/\bstate\b/g, '').replace(/[^a-z ]/g, '').replace(/\s+/g, ' ').trim()
  if (['fct', 'federal capital territory', 'abuja', 'fct abuja'].includes(n)) return 'Abuja'
  return NIGERIAN_STATES.find((st) => st.toLowerCase() === n) ?? null
}

onBeforeUnmount(() => {
  clearTimeout(autoQuoteTimer)
  clearTimeout(suggestTimer)
  suggestAbort?.abort()
})

// A quote is only valid for the exact address/state/weight it was fetched for.
const activeQuote = computed(() =>
  quote.value && quotedFor.value === quoteKey() ? quote.value : null,
)

// No quote = no checkout. There is no fallback fee.
const deliveryFeeNgn = computed(() => activeQuote.value?.fee_ngn ?? 0)
const deliveryFeeReady = computed(() => !!activeQuote.value)
const totalNgn = computed(() => cart.subtotalNgn + deliveryFeeNgn.value)

// Editing the address/state (or the cart) invalidates the old quote.
watch(
  () => [form.value.address, form.value.state, cart.items.length, cart.itemCount],
  () => {
    quoteError.value = ''
    quoteNotice.value = ''
  },
)

const fetchQuote = async () => {
  formError.value = ''
  if (!selectedPlace.value && (form.value.address.trim().length < 8 || !form.value.state)) {
    formError.value = 'Enter your full delivery address and state first.'
    return
  }
  quoteLoading.value = true
  quoteNotice.value = ''
  quoteError.value = ''
  try {
    const key = quoteKey()
    quote.value = await getTravoQuote({
      address: form.value.address.trim(),
      state: form.value.state,
      weightKg: estimateCartWeightKg(cart.items),
      placeId: selectedPlace.value?.place_id,
      sessionToken: sessionToken(),
    })
    quotedFor.value = key
    // A picked suggestion tells us the state, so the customer doesn't have to.
    if (selectedPlace.value && quote.value.state) {
      const st = matchState(quote.value.state)
      if (st) {
        form.value.state = st
        stateAutoFilled.value = true
      }
    }
    await nextTick() // let the input watcher (which clears notices) run before we set one
    if (quote.value.approximate_location) {
      quoteNotice.value =
        'We could only match your town or city, so this price may change. ' +
        'Add your street and area, or pick a suggestion, for an exact price.'
    } else if (!form.value.state) {
      quoteNotice.value = 'Please also choose your state below.'
    }
  } catch (e) {
    quote.value = null
    quoteError.value =
      e instanceof Error ? e.message : 'Could not get a delivery quote. Please try again.'
  } finally {
    quoteLoading.value = false
  }
}

// ── Price re-check ───────────────────────────────────────────────
const priceMismatches = ref<PriceMismatch[]>([])

const applyLivePrices = () => {
  for (const m of priceMismatches.value) {
    const item = cart.items.find(i => i.product_slug === m.product_slug)
    if (item) item.price_ngn = m.live_price
  }
  priceMismatches.value = []
}

const formError = ref('')
const submitting = ref(false)
const savedOrderRef = ref<string | null>(null)
const pendingCheckout = ref<CreatedOrder | null>(null)

const resumePendingCheckout = async () => {
  if (submitting.value || !pendingCheckout.value || !auth.user) return
  const ref = pendingCheckout.value.ref
  rememberResumedCheckout(auth.user.id, ref, cart.items)
  await router.push(`/orders/${ref}`)
}

const validate = (): string | null => {
  if (!form.value.fullName.trim())  return 'Full name is required.'
  if (!form.value.phone.trim())     return 'Phone number is required.'
  if (!form.value.address.trim())   return 'Delivery address is required.'
  if (!form.value.state)            return 'Please select a delivery state.'
  if (!deliveryFeeReady.value)      return 'Please get your delivery quote before paying.'
  return null
}

const handlePay = async (acknowledgedOrderId?: string) => {
  if (submitting.value) return
  if (pendingCheckout.value && acknowledgedOrderId !== pendingCheckout.value.id) return
  formError.value = ''

  const validationError = validate()
  if (validationError) {
    formError.value = validationError
    return
  }

  submitting.value = true
  try {
    // Rule: cart prices are never trusted as final — re-check live
    // before charging, every time.
    const mismatches = await ordersStore.reconfirmPrices(cart.items)
    if (mismatches.length > 0) {
      priceMismatches.value = mismatches
      formError.value = 'Prices have changed since you added items to your cart. Please review below.'
      submitting.value = false
      return
    }

    if (!auth.user) throw new Error('Please sign in to pay.')
    const userId=auth.user.id
    const details = {
      items: cart.items.map(i=>({...i})),
      fullName: form.value.fullName,
      phone: form.value.phone,
      deliveryAddress: form.value.address,
      state: form.value.state,
      placeId: selectedPlace.value?.place_id,
      expectedTotalNgn: totalNgn.value,
    }
    const checkoutKey=await checkoutKeyFor(userId,details)
    const order=await ordersStore.createOrder({...details,checkoutKey,acknowledgedOrderId})
    pendingCheckout.value = null
    savedOrderRef.value=order.ref
    rememberCheckoutOrder(userId,checkoutKey,order.ref)

    // A previous request may have already created or even paid this order.
    // Never pay a different total without reviewing its saved details.
    if(order.payment_status==='paid'||Math.round(order.total_ngn*100)!==Math.round(details.expectedTotalNgn*100)){
      submitting.value=false
      await router.push(`/orders/${order.ref}`)
      return
    }
    let payment
    try { payment=await orderPayment(order.id,'start',order.total_ngn) }
    catch(e){
      if(e instanceof PaymentPriceChangedError){
        submitting.value=false
        await router.push(`/orders/${order.ref}`)
        return
      }
      throw e
    }
    if(payment.status!=='ready'||!payment.access_code){
      submitting.value=false
      await router.push(`/orders/${order.ref}`)
      return
    }
    await openPaystackPopup(payment.access_code,
      ()=>{
        // Do not clear the cart until the server confirms the transaction.
        submitting.value=false
        router.push(`/orders/${order.ref}?payment=returned`)
      },
      ()=>{
        formError.value=`Payment was closed. Order ${order.ref} is saved; resume it here or from your dashboard.`
        submitting.value=false
      },
      message=>{formError.value=message;submitting.value=false}
    )
  } catch (e) {
    if (e instanceof PendingCheckoutError) {
      pendingCheckout.value = e.order
      formError.value = ''
    } else if (e instanceof TotalChangedError) {
      // Prices or the delivery fee moved since the customer last looked.
      // Nothing was created. Show the corrected numbers and let them confirm.
      const d = e.details
      for (const line of d.items) {
        const item = cart.items.find((i) => i.product_slug === line.slug)
        if (item) item.price_ngn = line.price_ngn
      }
      if (quote.value) {
        quote.value = {
          ...quote.value,
          quote_id: d.quote.quote_id,
          request_id: d.quote.request_id,
          amount_kobo: d.quote.amount_kobo,
          fee_ngn: d.quote.fee_ngn,
        }
      }
      formError.value =
        `Your total has been updated to ${cart.formatNgn(d.total_ngn)} because a price or ` +
        'the delivery fee changed. Please review the summary and press Pay again.'
    } else {
      formError.value = e instanceof Error ? e.message : 'Something went wrong placing your order.'
    }
    submitting.value = false
  }
}
</script>


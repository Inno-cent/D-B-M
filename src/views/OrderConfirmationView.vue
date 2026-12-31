<template>
  <div class="bg-cream text-earth-900 min-h-screen">
    <div class="page-hero">
      <div class="max-w-3xl mx-auto">
        <span class="section-label">Order Status</span>
        <h1 class="text-4xl md:text-5xl font-bold tracking-tight mb-3 text-earth-900">
          {{ order ? order.ref : "Loading…" }}
        </h1>
      </div>
    </div>

    <div class="max-w-3xl mx-auto px-6 md:px-10 py-12">
      <!-- Loading initial order -->
      <div v-if="loading && !order" class="text-center py-20">
        <p class="text-earth-500">Loading your order…</p>
      </div>

      <!-- Order not found -->
      <div v-else-if="!loading && !order" class="text-center py-20">
        <p class="text-6xl mb-5">❓</p>
        <h3 class="text-xl font-bold text-earth-900 mb-3">Order not found</h3>
        <p class="text-earth-500 mb-8">
          {{
            orderLoadError ||
            "We couldn't find an order with that reference. If you just paid, check your dashboard in a moment."
          }}
        </p>
        <RouterLink to="/dashboard" class="btn-primary px-8 py-4"
          >Go to Dashboard →</RouterLink
        >
      </div>

      <!-- Order found -->
      <div v-else class="space-y-6">
        <!-- Status banner -->
        <div
          class="border-2 rounded-2xl p-6 flex items-start gap-4"
          :class="statusBannerClass"
        >
          <span class="text-3xl leading-none">{{ statusIcon }}</span>
          <div>
            <p class="font-bold" :class="statusTextClass">{{ statusHeading }}</p>
            <p class="text-sm mt-1" :class="statusTextClass">{{ statusSubtext }}</p>
          </div>
        </div>

        <!-- Payment recovery: existing order, never a second order. -->
        <div
          v-if="
            order && order.payment_status !== 'paid' && order.order_status === 'pending'
          "
          class="border-2 border-earth-200 rounded-2xl p-6 bg-white space-y-3"
        >
          <p class="font-bold text-earth-900">Payment</p>
          <p v-if="!order.checkout_key" class="text-sm text-earth-600">
            This order was created using the earlier payment flow. Contact support with
            your order reference before paying again.
          </p>
          <template v-else>
            <p v-if="paymentMessage" class="text-sm text-earth-600" aria-live="polite">
              {{ paymentMessage }}
            </p>
            <p v-if="pollErrorMessage" class="text-sm text-earth-600" role="status">
              {{ pollErrorMessage }}
            </p>
            <div
              v-if="paymentReview"
              class="p-4 bg-amber-50 border border-amber-200 rounded-xl space-y-2 text-sm"
            >
              <p class="font-bold text-earth-900">Updated order price</p>
              <p
                v-for="line in paymentReview.items"
                :key="line.product_slug"
                class="flex justify-between gap-2"
              >
                <span>{{ line.product_name }} × {{ line.quantity }}</span>
                <span>{{ formatNgn(line.subtotal_ngn) }}</span>
              </p>
              <p>Delivery: {{ formatNgn(paymentReview.delivery_fee_ngn) }}</p>
              <p class="font-bold">New total: {{ formatNgn(paymentReview.total_ngn) }}</p>
              <p>Review the updated amount before continuing.</p>
            </div>
            <div class="flex gap-3 flex-wrap">
              <button
                @click="retryPayment"
                :disabled="paymentBusy || checkingPayment"
                class="btn-primary justify-center py-3 px-5 disabled:opacity-50"
              >
                {{
                  paymentBusy
                    ? "Preparing payment…"
                    : paymentReview
                    ? "Confirm updated amount and pay"
                    : `Pay ${formatNgn(order.total_ngn)}`
                }}
              </button>
              <button
                @click="checkPayment"
                :disabled="checkingPayment || paymentBusy"
                class="btn-secondary justify-center py-3 px-5 disabled:opacity-50"
              >
                {{ checkingPayment ? "Checking…" : "Check payment status" }}
              </button>
            </div>
          </template>
        </div>

        <!-- Order items -->
        <div class="border-2 border-earth-200 rounded-2xl p-6 bg-white">
          <h3 class="font-bold text-earth-900 mb-5">Order Items</h3>
          <p v-if="orderLoadError" class="text-sm text-earth-600 mb-3" role="status">
            {{ orderLoadError }}
          </p>
          <div v-if="itemsLoading" class="text-earth-400 text-sm">Loading items…</div>
          <div v-else class="space-y-3 text-sm">
            <div
              v-for="item in items"
              :key="item.id"
              class="flex justify-between text-earth-600"
            >
              <span
                >{{ item.product_name }} × {{ item.quantity }} {{ item.unit
                }}{{ item.quantity > 1 ? "s" : "" }}</span
              >
              <span class="font-semibold text-earth-900">{{
                formatNgn(item.subtotal_ngn)
              }}</span>
            </div>
          </div>
          <div class="border-t-2 border-earth-100 mt-5 pt-5 space-y-2 text-sm">
            <div class="flex justify-between text-earth-600">
              <span>Subtotal</span>
              <span class="font-semibold text-earth-900">{{
                formatNgn(order!.subtotal_ngn)
              }}</span>
            </div>
            <div class="flex justify-between text-earth-600">
              <span>Delivery ({{ order!.delivery_zone ?? order!.state }})</span>
              <span class="font-semibold text-earth-900">{{
                formatNgn(order!.delivery_fee_ngn)
              }}</span>
            </div>
            <div class="flex justify-between pt-2 border-t border-earth-100">
              <span class="font-bold text-earth-900">Total</span>
              <span class="font-bold text-earth-900 text-lg">{{
                formatNgn(order!.total_ngn)
              }}</span>
            </div>
          </div>
        </div>

        <!-- Delivery details -->
        <div class="border-2 border-earth-200 rounded-2xl p-6 bg-white">
          <h3 class="font-bold text-earth-900 mb-4">Delivery Details</h3>
          <dl class="text-sm space-y-2">
            <div class="flex justify-between">
              <dt class="text-earth-500">Name</dt>
              <dd class="text-earth-900 font-medium">{{ order!.full_name }}</dd>
            </div>
            <div class="flex justify-between">
              <dt class="text-earth-500">Phone</dt>
              <dd class="text-earth-900 font-medium">{{ order!.phone }}</dd>
            </div>
            <div class="flex justify-between">
              <dt class="text-earth-500">Address</dt>
              <dd class="text-earth-900 font-medium text-right max-w-xs">
                {{ order!.delivery_address }}
              </dd>
            </div>
            <div class="flex justify-between">
              <dt class="text-earth-500">State</dt>
              <dd class="text-earth-900 font-medium">{{ order!.state }}</dd>
            </div>
          </dl>
        </div>

        <div class="flex gap-3">
          <RouterLink to="/dashboard" class="btn-secondary flex-1 justify-center py-3"
            >View Dashboard</RouterLink
          >
          <RouterLink to="/products" class="btn-primary flex-1 justify-center py-3"
            >Continue Shopping</RouterLink
          >
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref, computed, onMounted, onUnmounted } from "vue";
import { useRoute } from "vue-router";
import { useOrdersStore, orderPayment, PaymentPriceChangedError, type PaymentReview } from "../stores/orders";
import { usePaystack } from "../composables/usePaystack";
import { useCartStore } from "../stores/cart";
import { useAuthStore } from "../stores/auth";
import { finishCheckout } from "../utils/checkoutSession";
import type { Order, OrderItem } from "../types/database";
import { useSeo } from "../composables/useSeo";

const route = useRoute();
const ordersStore = useOrdersStore();
const auth = useAuthStore();
const cart = useCartStore();
const {openPaystackPopup}=usePaystack();
const paymentMessage=ref('');
const paymentBusy=ref(false);
const checkingPayment=ref(false);
const paymentReview=ref<PaymentReview|null>(null);

useSeo({
  title: "Order Confirmation",
  path: route.fullPath,
  noindex: true,
});

const order = ref<Order | null>(null);
const items = ref<OrderItem[]>([]);
const loading = ref(true);
const itemsLoading = ref(true);
const orderLoadError = ref('');

// Verify existing pending payments with the server on entry and on request.
// Poll the database for asynchronous success webhooks, but stop after errors.
const POLL_INTERVAL_MS=3000;
const MAX_POLL_ATTEMPTS=60;
const MAX_POLL_ERRORS=3;
let pollTimer:ReturnType<typeof setInterval>|null=null;
let pollAttempts=0;
let pollBusy=false;
let pollErrors=0;
let pollRevision=0;
let disposed=false;
const pollTimedOut=ref(false);
const pollErrorMessage=ref('');

const stopPolling=()=>{
  if(pollTimer){clearInterval(pollTimer);pollTimer=null}
  pollRevision++;
};
const startPolling=()=>{
  if(disposed||pollTimer||checkingPayment.value||paymentBusy.value||
    order.value?.payment_status!=='pending'||order.value.order_status!=='pending') return;
  pollAttempts=0;
  pollErrors=0;
  pollErrorMessage.value='';
  pollTimedOut.value=false;
  pollTimer=setInterval(poll,POLL_INTERVAL_MS);
};
// Bound UI waits even if Supabase is waiting for an auth lock or connection.
async function readWithDeadline<T>(request: PromiseLike<T>): Promise<T>{
  let timeout: ReturnType<typeof setTimeout> | undefined;
  try{
    return await Promise.race([
      request,
      new Promise<never>((_,reject)=>{
        timeout=setTimeout(()=>reject(new Error('Order data request timed out.')),12000);
      }),
    ]);
  }finally{
    if(timeout!==undefined) clearTimeout(timeout);
  }
}
const loadOrder=async()=>{
  let result: Order | null;
  try{
    result=await readWithDeadline(ordersStore.fetchOrderByRef(route.params.ref as string));
  }catch{
    if(!disposed){
      orderLoadError.value='Could not load your order. Check your connection or sign in again.';
      loading.value=false;
    }
    return false;
  }
  if(disposed) return false;
  loading.value=false;
  if(!result){
    orderLoadError.value='Could not read your order. Check your account and connection, then reload.';
    return false;
  }
  orderLoadError.value='';
  order.value=result;
  if(result.payment_status==='paid'){
    stopPolling();
    paymentReview.value=null;
  }
  itemsLoading.value=true;
  try{
    const freshItems=await readWithDeadline(ordersStore.fetchOrderItems(result.id));
    if(disposed) return false;
    items.value=freshItems;
    if(result.payment_status==='paid'&&auth.user&&freshItems.length) {
      finishCheckout(auth.user.id,result.ref,freshItems,cart.items,()=>cart.clearCart());
    }
  }catch{
    // Keep the already loaded order usable for payment verification.
    if(!disposed) orderLoadError.value='Could not reload the order items. Refresh to see them.';
  }finally{
    if(!disposed) itemsLoading.value=false;
  }
  return !disposed;
};
async function poll(){
  if(disposed||!order.value||pollBusy||checkingPayment.value||paymentBusy.value) return;
  if(order.value.payment_status!=='pending'||order.value.order_status!=='pending'){stopPolling();return}
  if(++pollAttempts>MAX_POLL_ATTEMPTS){pollTimedOut.value=true;stopPolling();return}
  pollBusy=true;
  const revision=pollRevision;
  try{
    const refreshed=await readWithDeadline(ordersStore.fetchOrderByRef(order.value.ref));
    if(disposed||revision!==pollRevision) return;
    if(!refreshed) throw new Error('Order status unavailable');
    pollErrors=0;
    if(refreshed.payment_status!=='pending'||refreshed.order_status!=='pending'){
      order.value=refreshed;
      stopPolling();
      await loadOrder();
    } else order.value=refreshed;
  } catch {
    if(disposed||revision!==pollRevision) return;
    if(++pollErrors>=MAX_POLL_ERRORS){
      pollErrorMessage.value='Automatic order status updates stopped after repeated connection errors. Use Check payment status to verify the payment.';
      pollTimedOut.value=true;
      stopPolling();
    }
  } finally{pollBusy=false}
}
const checkPayment=async()=>{
  if(disposed||!order.value?.checkout_key||checkingPayment.value||paymentBusy.value||
    order.value.payment_status==='paid'||order.value.order_status!=='pending') return;
  const orderId=order.value.id;
  stopPolling();
  checkingPayment.value=true;
  paymentMessage.value='Checking payment with Paystack…';
  pollErrorMessage.value='';
  let resumePolling=false;
  try{
    const result=await orderPayment(orderId,'verify');
    if(disposed) return;
    paymentMessage.value=result.status==='paid'?'Payment verified.':result.status==='failed'
      ?'The payment did not succeed. You may retry this order.':'Payment is not confirmed. If you already transferred, wait before paying again.';
    if(result.status==='paid'||result.status==='failed') {
      // Fetch the committed order status instead of inventing local DB values.
      const refreshed=await loadOrder();
      if(!disposed&&(!refreshed||order.value?.payment_status!==result.status)){
        paymentMessage.value+=' The latest order details could not be confirmed. Reload before trying to pay again.';
      }
    }
    resumePolling=result.status==='pending';
  } catch(e){
    if(!disposed) paymentMessage.value=e instanceof Error?e.message:'Could not check payment.';
  } finally{
    checkingPayment.value=false;
    if(resumePolling) startPolling();
  }
};
const orderIsPaid=()=>order.value?.payment_status==='paid';
const retryPayment=async()=>{
  if(!order.value?.checkout_key||paymentBusy.value||checkingPayment.value||orderIsPaid()) return;
  stopPolling();
  paymentBusy.value=true;paymentMessage.value='';
  try{
    const result=await orderPayment(order.value.id,'start',paymentReview.value?.total_ngn??order.value.total_ngn,paymentReview.value?.review_key);
    if(result.status==='ready'&&result.access_code){
      paymentReview.value=null;
      await loadOrder();
      if(disposed||orderIsPaid()){paymentBusy.value=false;return}
      await openPaystackPopup(result.access_code,()=>{
        paymentBusy.value=false;
        void checkPayment();
      },()=>{
        paymentBusy.value=false;
        paymentMessage.value='Payment window closed. Verifying the saved order before any retry…';
        void checkPayment();
      },message=>{paymentBusy.value=false;paymentMessage.value=message;void checkPayment()});
    }else{
      paymentBusy.value=false;
      paymentMessage.value=result.message??(result.status==='paid'?'Payment verified.':'Payment is not confirmed. Check payment status.');
      await loadOrder();
      startPolling();
    }
  }catch(e){
    if(e instanceof PaymentPriceChangedError){paymentReview.value=e.details;paymentMessage.value=e.message}
    else paymentMessage.value=e instanceof Error?e.message:'Could not resume your payment.';
    paymentBusy.value=false;
  }
};

onMounted(async()=>{
  await loadOrder();
  if(disposed||order.value?.payment_status!=='pending'||order.value.order_status!=='pending') return;
  if(order.value.checkout_key&&order.value.paystack_ref) await checkPayment();
  else startPolling();
});
onUnmounted(()=>{disposed=true;stopPolling()});

const formatNgn = (amount: number) =>
  new Intl.NumberFormat("en-NG", {
    style: "currency",
    currency: "NGN",
    maximumFractionDigits: 2,
  }).format(amount);

const statusHeading = computed(() => {
  if (!order.value) return "";
  if (order.value.payment_status === "paid") return "Payment confirmed";
  if (order.value.payment_status === "failed") return "Payment failed";
  if (pollTimedOut.value) return "Still confirming your payment";
  return order.value.paystack_ref ? "Payment pending" : "Awaiting payment";
});

const statusSubtext = computed(() => {
  if (!order.value) return "";
  if (order.value.payment_status === "paid") {
    return `Your order is confirmed and being prepared. Reference: ${order.value.ref}.`;
  }
  if (order.value.payment_status === "failed") {
    return "Your payment did not go through. Retry this order below if it is eligible.";
  }
  if (pollTimedOut.value) {
    return "This is taking longer than expected. Check your dashboard shortly, or contact support with your order reference if it doesn't update.";
  }
  return "This order is not paid yet. If you already paid, check payment status before trying again.";
});

const statusIcon = computed(() => {
  if (!order.value) return "";
  if (order.value.payment_status === "paid") return "✅";
  if (order.value.payment_status === "failed") return "⚠️";
  return "⏳";
});

const statusBannerClass = computed(() => {
  if (!order.value) return "";
  if (order.value.payment_status === "paid") return "border-forest-300 bg-forest-50";
  if (order.value.payment_status === "failed") return "border-red-300 bg-red-50";
  return "border-amber-300 bg-amber-50";
});

const statusTextClass = computed(() => {
  if (!order.value) return "";
  if (order.value.payment_status === "paid") return "text-forest-800";
  if (order.value.payment_status === "failed") return "text-red-800";
  return "text-amber-800";
});
</script>

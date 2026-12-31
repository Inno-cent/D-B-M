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
          We couldn't find an order with that reference. If you just paid, check your
          dashboard in a moment.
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

// Poll Supabase; explicitly verify with Paystack on return or on request.
const POLL_INTERVAL_MS=3000;
const MAX_POLL_ATTEMPTS=60;
let pollTimer:ReturnType<typeof setInterval>|null=null;
let pollAttempts=0;
let pollBusy=false;
let disposed=false;
const pollTimedOut=ref(false);

const stopPolling=()=>{
  if(pollTimer){clearInterval(pollTimer);pollTimer=null}
};
const startPolling=()=>{
  if(disposed||pollTimer||order.value?.payment_status!=='pending') return;
  pollAttempts=0;
  pollTimedOut.value=false;
  pollTimer=setInterval(poll,POLL_INTERVAL_MS);
};
const loadOrder=async()=>{
  const result=await ordersStore.fetchOrderByRef(route.params.ref as string);
  if(disposed) return;
  if(result) order.value=result;
  loading.value=false;
  if(result){
    itemsLoading.value=true;
    const freshItems=await ordersStore.fetchOrderItems(result.id);
    if(disposed) return;
    items.value=freshItems;
    itemsLoading.value=false;
    if(result.payment_status==='paid'){
      stopPolling();
      paymentReview.value=null;
      if(auth.user&&freshItems.length) finishCheckout(auth.user.id,result.ref,freshItems,cart.items,()=>cart.clearCart());
    }
  }
};
async function poll(){
  if(disposed||!order.value||pollBusy) return;
  if(order.value.payment_status!=='pending'){stopPolling();return}
  if(++pollAttempts>=MAX_POLL_ATTEMPTS){pollTimedOut.value=true;stopPolling();return}
  pollBusy=true;
  try{
    const refreshed=await ordersStore.fetchOrderByRef(order.value.ref);
    if(disposed||!refreshed) return;
    if(refreshed.payment_status!=='pending'){await loadOrder();stopPolling()}
    else order.value=refreshed;
  } finally{pollBusy=false}
}
const checkPayment=async()=>{
  if(!order.value?.checkout_key||checkingPayment.value||paymentBusy.value||order.value.payment_status==='paid') return;
  checkingPayment.value=true;paymentMessage.value='';
  try{
    const result=await orderPayment(order.value.id,'verify');
    paymentMessage.value=result.status==='paid'?'Payment verified.':result.status==='failed'
      ?'The payment did not succeed. You may retry this order.':'Payment is not confirmed. If you already transferred, wait before paying again.';
    await loadOrder();
    startPolling();
  } catch(e){paymentMessage.value=e instanceof Error?e.message:'Could not check payment.'}
  finally{checkingPayment.value=false}
};
const orderIsPaid=()=>order.value?.payment_status==='paid';
const retryPayment=async()=>{
  if(!order.value?.checkout_key||paymentBusy.value||checkingPayment.value||orderIsPaid()) return;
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
        paymentMessage.value='Payment window closed. This order is saved; check its status before paying again.';
        startPolling();
      },message=>{paymentBusy.value=false;paymentMessage.value=message});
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
  if(order.value?.payment_status==='pending'){
    startPolling();
    if(route.query.payment==='returned') await checkPayment();
  }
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

interface PopupCallbacks {
  onSuccess: (response: { reference: string }) => void
  onCancel: () => void
  onError: (error: { message?: string }) => void
}
declare global {
  interface Window {
    PaystackPop?: new () => {
      resumeTransaction: (accessCode: string, callbacks: PopupCallbacks) => unknown
    }
  }
}

let loading: Promise<void> | null = null
const loadScript = (): Promise<void> => {
  if (window.PaystackPop) return Promise.resolve()
  if (loading) return loading
  loading = new Promise<void>((resolve, reject) => {
    const script = document.createElement('script')
    script.src = 'https://js.paystack.co/v2/inline.js'
    script.async = true
    script.onload = () => resolve()
    script.onerror = () => {
      script.remove()
      reject(new Error('Could not load Paystack. Check your connection.'))
    }
    document.head.appendChild(script)
  }).catch((error) => {
    loading = null
    throw error
  })
  return loading
}

// The access code comes from our authenticated server, which initializes
// the amount, customer email, reference, currency and channels itself.
export const usePaystack = () => {
  const openPaystackPopup = async (
    accessCode: string,
    onSuccess: () => void,
    onCancel: () => void,
    onError: (message: string) => void,
  ) => {
    await loadScript()
    if (!window.PaystackPop) {
      loading = null
      throw new Error('Paystack is unavailable. Try again.')
    }
    const popup = new window.PaystackPop()
    await popup.resumeTransaction(accessCode, {
      onSuccess: () => onSuccess(),
      onCancel,
      onError: (e) => onError(e?.message || 'Could not open the payment. Check your saved order.'),
    })
  }
  return { openPaystackPopup }
}

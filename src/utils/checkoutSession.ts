import type { CartItem } from '../stores/cart'
import type { OrderItem } from '../types/database'

interface Session {
  key: string
  fingerprint: string
  ref?: string
}
interface Resume {
  ref: string
  cart: string
}
const resumeMemory = new Map<string, Resume>()
const resumeStorageKey = (userId: string) => 'orena_checkout_resume:' + userId
const readResume = (userId: string): Resume | undefined => {
  try {
    const raw = localStorage.getItem(resumeStorageKey(userId))
    if (raw) {
      const x = JSON.parse(raw) as Resume
      if (typeof x.ref === 'string' && typeof x.cart === 'string') return x
    }
    // A different tab may have cleared the shared marker.
    return undefined
  } catch {
    return resumeMemory.get(userId)
  }
}
const clearResume = (userId: string) => {
  resumeMemory.delete(userId)
  try {
    localStorage.removeItem(resumeStorageKey(userId))
  } catch {
    /* nothing */
  }
}
const memory = new Map<string, Session>()
const storageKey = (userId: string) => 'orena_checkout_v2:' + userId
const read = (userId: string): Session | undefined => {
  try {
    const raw = localStorage.getItem(storageKey(userId))
    if (raw) {
      const x = JSON.parse(raw) as Session
      if (typeof x.key === 'string' && typeof x.fingerprint === 'string') return x
    }
    return undefined
  } catch {
    /* browser storage unavailable */
  }
  return memory.get(userId)
}
const write = (userId: string, value: Session) => {
  memory.set(userId, value)
  try {
    localStorage.setItem(storageKey(userId), JSON.stringify(value))
  } catch {
    /* keep in memory */
  }
}
const cartIdentity = (items: { product_slug: string; quantity: number }[]) =>
  JSON.stringify(
    items
      .map((x) => [x.product_slug, x.quantity])
      .sort((a, b) => String(a[0]).localeCompare(String(b[0]))),
  )
export const checkoutKeyFor = async (
  userId: string,
  details: {
    items: CartItem[]
    fullName: string
    phone: string
    deliveryAddress: string
    state: string
    placeId?: string | null
  },
) => {
  const value = JSON.stringify([
    cartIdentity(details.items),
    details.fullName.trim(),
    details.phone.trim(),
    details.deliveryAddress.trim(),
    details.state.trim(),
    details.placeId ?? '',
  ])
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value))
  const fingerprint = Array.from(new Uint8Array(buf), (x) => x.toString(16).padStart(2, '0')).join(
    '',
  )
  const current = read(userId)
  if (current?.fingerprint === fingerprint) return current.key
  const key = crypto.randomUUID()
  write(userId, { key, fingerprint })
  return key
}
export const rememberCheckoutOrder = (userId: string, key: string, ref: string) => {
  const current = read(userId)
  if (current?.key === key) {
    write(userId, { ...current, ref })
    clearResume(userId)
  }
}

// Link a deliberate resume choice to this cart without pretending the old
// order was created using the current checkout key/fingerprint.
export const rememberResumedCheckout = (userId: string, ref: string, cart: CartItem[]) => {
  const value = { ref, cart: cartIdentity(cart) }
  resumeMemory.set(userId, value)
  try {
    localStorage.setItem(resumeStorageKey(userId), JSON.stringify(value))
  } catch {
    /* keep in memory */
  }
}

// Only clear the original unchanged cart after server payment confirmation.
// Paying an old dashboard order must never wipe an unrelated current cart.
export const finishCheckout = (
  userId: string,
  ref: string,
  items: OrderItem[],
  cart: CartItem[],
  clear: () => void,
) => {
  const original = read(userId)?.ref === ref
  const resume = readResume(userId)
  const resumed = resume?.ref === ref
  if (!original && !resumed) return
  const identity = cartIdentity(cart)
  if (items.length && cartIdentity(items) === identity && (original || resume?.cart === identity))
    clear()
  // Clear the answered resume marker; never erase a separate checkout session.
  if (resumed) clearResume(userId)
  if (original) {
    memory.delete(userId)
    try {
      localStorage.removeItem(storageKey(userId))
    } catch {
      /* nothing */
    }
  }
}

import type { CartItem } from '../stores/cart'
import type { OrderItem } from '../types/database'

interface Session {key:string; fingerprint:string; ref?:string}
const memory=new Map<string,Session>()
const storageKey=(userId:string)=>'orena_checkout_v2:'+userId
const read=(userId:string):Session|undefined=>{
  try {
    const raw=localStorage.getItem(storageKey(userId))
    if(raw) {
      const x=JSON.parse(raw) as Session
      if(typeof x.key==='string'&&typeof x.fingerprint==='string') return x
    }
  } catch { /* browser storage unavailable */ }
  return memory.get(userId)
}
const write=(userId:string,value:Session)=>{
  memory.set(userId,value)
  try {localStorage.setItem(storageKey(userId),JSON.stringify(value))} catch {/* keep in memory */}
}
const cartIdentity=(items: {product_slug:string;quantity:number}[])=>JSON.stringify(
  items.map(x=>[x.product_slug,x.quantity]).sort((a,b)=>String(a[0]).localeCompare(String(b[0])))
)
export const checkoutKeyFor=async(userId:string,details: {
  items:CartItem[];fullName:string;phone:string;deliveryAddress:string;state:string;placeId?:string|null
})=>{
  const value=JSON.stringify([cartIdentity(details.items),details.fullName.trim(),details.phone.trim(),
    details.deliveryAddress.trim(),details.state.trim(),details.placeId??''])
  const buf=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(value))
  const fingerprint=Array.from(new Uint8Array(buf),x=>x.toString(16).padStart(2,'0')).join('')
  const current=read(userId)
  if(current?.fingerprint===fingerprint) return current.key
  const key=crypto.randomUUID()
  write(userId,{key,fingerprint})
  return key
}
export const rememberCheckoutOrder=(userId:string,key:string,ref:string)=>{
  const current=read(userId)
  if(current?.key===key) write(userId,{...current,ref})
}

// Only clear the original unchanged cart after server payment confirmation.
// Paying an old dashboard order must never wipe an unrelated current cart.
export const finishCheckout=(userId:string,ref:string,items:OrderItem[],cart:CartItem[],clear:()=>void)=>{
  if(read(userId)?.ref!==ref) return
  if(items.length && cartIdentity(items)===cartIdentity(cart)) clear()
  memory.delete(userId)
  try {localStorage.removeItem(storageKey(userId))} catch {/* nothing */}
}

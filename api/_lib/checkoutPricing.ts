import type { SupabaseClient } from '@supabase/supabase-js'
import { priceMealKitSlug } from './mealKits.js'
import { getParcelQuote, QuoteError } from './travo.js'
import { estimateWeightKg } from './weight.js'

export class OrderError extends Error {
  status: number
  code?: string
  constructor(message: string, status = 422, code?: string) { super(message); this.status=status; this.code=code }
}

export interface PricedLine {
  slug: string
  name: string
  unit: string
  quantity: number
  unitPriceKobo: number
}
export const kobo = (n: unknown) => Math.round(Number(n) * 100)

export const priceLines = async (admin: SupabaseClient, wanted: Map<string, number>): Promise<PricedLine[]> => {
    const slugs = [...wanted.keys()]

    // ── 3. Price every line from trusted data ───────────────────
    const nonKit = slugs.filter((s) => {
      try {
        return priceMealKitSlug(s) === null
      } catch {
        return false // malformed kit slug — handled below
      }
    })

    const empty = { data: [], error: null }
    const [prices, prods, vars] = nonKit.length ? await Promise.all([
      admin
        .from('product_prices')
        .select('product_slug,product_name,price_ngn,unit,min_qty,is_available')
        .in('product_slug', nonKit),
      admin.from('products').select('slug,is_published').in('slug', nonKit),
      admin.from('product_variants').select('slug,product_slug,is_active').in('slug', nonKit),
    ]) : [empty, empty, empty] as const
    for (const r of [prices, prods, vars]) if (r.error) throw r.error

    const priceRows = (prices.data ?? []) as {product_slug:string;product_name:string;price_ngn:number;unit:string;min_qty:number;is_available:boolean}[]
    const productRows = (prods.data ?? []) as {slug:string;is_published:boolean}[]
    const variantRows = (vars.data ?? []) as {slug:string;product_slug:string;is_active:boolean}[]
    const parentSlugs = [...new Set(variantRows.map(v=>v.product_slug))]
    const parents = parentSlugs.length
      ? await admin.from('products').select('slug,is_published').in('slug', parentSlugs)
      : { data: [] as { slug: string; is_published: boolean }[], error: null }
    if (parents.error) throw parents.error

    const priceBySlug = new Map(priceRows.map(p=>[p.product_slug,p] as const))
    const productBySlug = new Map(productRows.map(p=>[p.slug,p] as const))
    const variantBySlug = new Map(variantRows.map(v=>[v.slug,v] as const))
    const parentBySlug = new Map(((parents.data ?? []) as {slug:string;is_published:boolean}[]).map(p=>[p.slug,p] as const))

    const lines: PricedLine[] = []
    for (const [slug, quantity] of wanted) {
      let kit: ReturnType<typeof priceMealKitSlug>
      try {
        kit = priceMealKitSlug(slug)
      } catch {
        throw new OrderError('An item in your cart is no longer available. Please remove it and try again.')
      }
      if (kit) {
        lines.push({ slug, name: kit.name, unit: 'kit', quantity, unitPriceKobo: kobo(kit.unitPriceNgn) })
        continue
      }

      const price = priceBySlug.get(slug)
      if (!price) {
        throw new OrderError('An item in your cart is no longer available. Please remove it and try again.')
      }
      // Hidden products / retired variants can't be bought even if a price row still exists.
      const product = productBySlug.get(slug)
      const variant = variantBySlug.get(slug)
      const parent = variant ? parentBySlug.get(variant.product_slug) : undefined
      if ((!product && !variant) || (product && !product.is_published) || (variant && (!variant.is_active || !parent?.is_published))) {
        throw new OrderError(`${price.product_name} is no longer available. Please remove it from your cart.`)
      }
      if (!price.is_available) {
        throw new OrderError(`${price.product_name} is currently unavailable. Please remove it from your cart.`)
      }
      if (quantity < price.min_qty) {
        throw new OrderError(`${price.product_name} has a minimum order of ${price.min_qty} ${price.unit}.`)
      }
      lines.push({
        slug,
        name: price.product_name,
        unit: price.unit,
        quantity,
        unitPriceKobo: kobo(price.price_ngn),
      })
    }

    if (!lines.length || lines.some(l => !Number.isSafeInteger(l.unitPriceKobo) || l.unitPriceKobo <= 0 ||
      !Number.isSafeInteger(l.quantity) || l.quantity <= 0 || l.quantity > 10000)) {
      throw new OrderError('Invalid cart price or quantity.')
    }
    return lines
}

export const priceOrder = async (admin: SupabaseClient, wanted: Map<string,number>,
  address: string, state: string, placeId?: string) => {
  const lines = await priceLines(admin, wanted)
  const subtotalKobo = lines.reduce((s,l) => s+l.unitPriceKobo*l.quantity,0)
  const quote = await getParcelQuote({address,state,weightKg:estimateWeightKg(lines),placeId})
    .catch((e: unknown) => { if (e instanceof QuoteError) throw new OrderError(e.message,e.status,e.code); throw e })
  if(typeof quote.quote_id!=='string'||!quote.quote_id) throw new OrderError('Delivery quote could not be verified.',502)
  const feeKobo=kobo(quote.fee_ngn), totalKobo=subtotalKobo+feeKobo
  if (!Number.isSafeInteger(totalKobo) || totalKobo <= 0 || totalKobo > 999999999999 ||
      !Number.isSafeInteger(feeKobo) || feeKobo <= 0) throw new OrderError('Invalid order total.')
  return {
    lines, quote,
    items:lines.map(l=>({product_slug:l.slug,product_name:l.name,quantity:l.quantity,unit:l.unit,
      price_ngn:l.unitPriceKobo/100,subtotal_ngn:l.unitPriceKobo*l.quantity/100})),
    amounts:{subtotal_ngn:subtotalKobo/100,delivery_fee_ngn:feeKobo/100,total_ngn:totalKobo/100,
      travo_quote_id:quote.quote_id,travo_request_id:quote.request_id},
  }
}

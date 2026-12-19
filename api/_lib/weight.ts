// NEW FILE — api/_lib/weight.ts
//
// Estimates parcel weight for Travo's weight bands. Variant slugs encode the
// pack size ("maize--20kg", "palm-oil--5l"); otherwise we read the unit.
// Litres count as 1 kg each. Unknown items count as DEFAULT_ITEM_KG per unit.
//
// Keep in sync with src/utils/cartWeight.ts (same rules, used for the quote
// the customer sees, while this copy decides the price that is charged).

const DEFAULT_ITEM_KG = 1

const parseWeightKg = (text: string): number | null => {
  // "1-4l" is how slugs write 1.4 L
  const normalised = text.toLowerCase().replace(/(\d)-(\d)/g, '$1.$2')
  const m = normalised.match(/(\d+(?:\.\d+)?)\s*(kg|g|l|ml|ltr|litre|litres)\b/)
  if (!m || !m[1]) return null
  const n = parseFloat(m[1])
  switch (m[2]) {
    case 'kg':
    case 'l':
    case 'ltr':
    case 'litre':
    case 'litres':
      return n
    case 'g':
    case 'ml':
      return n / 1000
    default:
      return null
  }
}

export interface WeighableLine {
  slug: string
  unit: string
  quantity: number
}

export const lineWeightKg = (l: { slug: string; unit: string }): number => {
  const packSize = l.slug.includes('--') ? (l.slug.split('--').pop() ?? '') : ''
  return parseWeightKg(packSize) ?? parseWeightKg(l.unit) ?? DEFAULT_ITEM_KG
}

export const estimateWeightKg = (lines: WeighableLine[]): number => {
  const total = lines.reduce((sum, l) => sum + lineWeightKg(l) * l.quantity, 0)
  return Math.max(0.1, Math.ceil(total * 10) / 10)
}

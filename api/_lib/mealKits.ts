// NEW FILE — api/_lib/mealKits.ts
//
// BRIDGE until meal kits move into the database. Meal-kit prices currently
// live in src/data/mealKits.ts and are added up in the browser; the server
// needs its own trusted copy so it can price meal-kit cart lines itself.
// Generated from src/data/mealKits.ts. If you change a meal-kit price there,
// change it here too (this goes away when meal kits move to Supabase).
//
// Cart slug format (see MealKitDetailView.vue):
//   <kit-slug>--serves<N>[--<addOnId>x<qty>_<addOnId>x<qty>...]

interface KitData {
  name: string
  sizes: Record<string, number> // servings -> price (NGN)
  addOns: Record<string, { name: string; priceNgn: number }>
}

export const MEAL_KITS: Record<string, KitData> = {
  'jollof-rice-kit': {
    name: 'Jollof Rice Kit',
    sizes: {
      '2': 4500,
      '4': 7500,
      '6': 9500,
    },
    addOns: {
      chicken: {
        name: 'Chicken',
        priceNgn: 2500,
      },
      beef: {
        name: 'Beef',
        priceNgn: 3000,
      },
      'beef-2': {
        name: 'Beef (Assorted)',
        priceNgn: 3500,
      },
      'goat-meat': {
        name: 'Goat Meat',
        priceNgn: 4200,
      },
    },
  },
  'egusi-soup-kit': {
    name: 'Egusi Soup Kit',
    sizes: {
      '2': 4200,
      '4': 7000,
      '6': 9000,
    },
    addOns: {
      chicken: {
        name: 'Chicken',
        priceNgn: 2500,
      },
      stockfish: {
        name: 'Stockfish',
        priceNgn: 3800,
      },
    },
  },
  'fried-rice-kit': {
    name: 'Fried Rice Kit',
    sizes: {
      '2': 4800,
      '4': 8000,
      '6': 10500,
    },
    addOns: {
      chicken: {
        name: 'Chicken',
        priceNgn: 2500,
      },
      prawns: {
        name: 'Prawns',
        priceNgn: 4500,
      },
    },
  },
  'pepper-soup-kit': {
    name: 'Pepper Soup Kit',
    sizes: {
      '2': 4300,
      '4': 7200,
      '6': 9200,
    },
    addOns: {
      'goat-meat': {
        name: 'Goat Meat',
        priceNgn: 4200,
      },
      catfish: {
        name: 'Catfish',
        priceNgn: 3900,
      },
      'cow-leg': {
        name: 'Cow Leg',
        priceNgn: 3600,
      },
    },
  },
  'efo-riro-kit': {
    name: 'Efo Riro Kit',
    sizes: {
      '2': 4000,
      '4': 6800,
      '6': 8800,
    },
    addOns: {
      beef: {
        name: 'Beef',
        priceNgn: 3000,
      },
      shaki: {
        name: 'Shaki (Tripe)',
        priceNgn: 2800,
      },
    },
  },
}

export interface PricedMealKit {
  name: string
  unitPriceNgn: number
}

const SLUG_RE = /^(.+?)--serves(\d+)(?:--(.+))?$/

/** Returns null when the slug is not a meal-kit line, or throws on a malformed one. */
export const priceMealKitSlug = (slug: string): PricedMealKit | null => {
  const [, kitSlug, servings, addOns] = slug.match(SLUG_RE) ?? []
  if (!kitSlug || !servings) return null
  if (!Object.prototype.hasOwnProperty.call(MEAL_KITS, kitSlug)) return null
  const kit = MEAL_KITS[kitSlug]
  if (!kit) return null

  const size = kit.sizes[servings]
  if (size === undefined) throw new Error(`Unknown size for ${kit.name}`)

  let unit = size
  const labels: string[] = []
  if (addOns) {
    for (const part of addOns.split('_')) {
      const [, addOnId, quantity] = part.match(/^(.+)x(\d+)$/) ?? []
      if (!addOnId || !quantity) throw new Error(`Unknown add-on in ${kit.name}`)
      if (!Object.prototype.hasOwnProperty.call(kit.addOns, addOnId))
        throw new Error(`Unknown add-on in ${kit.name}`)
      const addOn = kit.addOns[addOnId]
      const qty = parseInt(quantity, 10)
      if (!addOn || qty < 1 || qty > 99) throw new Error(`Unknown add-on in ${kit.name}`)
      unit += addOn.priceNgn * qty
      labels.push(qty > 1 ? `${addOn.name} x${qty}` : addOn.name)
    }
  }
  return {
    name: `${kit.name} (Serves ${servings})${labels.length ? ` + ${labels.join(', ')}` : ''}`,
    unitPriceNgn: unit,
  }
}

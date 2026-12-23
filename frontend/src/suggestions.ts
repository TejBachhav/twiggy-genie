import type { CartState, Dish, Restaurant, ToolCallTrace } from "./types";

export interface SuggestedDishEntry {
  dish: Dish;
  restaurant: Restaurant;
  mentionedInReply: boolean;
  inCartQty: number;
  sameRestaurantAsCart: boolean;
  needsRestaurantSwitch: boolean;
  projectedTotalIfAdded: number;
  itemOverBudget: boolean;
  projectedOverBudget: boolean;
  isOverBudget: boolean;
  overBudgetDelta: number;
  exceeds2000: boolean;
}

function normalizeText(s: string): string {
  return (s || "").toLowerCase().replace(/[^a-z0-9\s]/g, " ").replace(/\s+/g, " ").trim();
}

function dishMentioned(dishName: string, replyNorm: string): boolean {
  if (!replyNorm) return false;
  const full = normalizeText(dishName);
  if (full && replyNorm.includes(full)) return true;
  const base = normalizeText(dishName.replace(/\s*\([^)]*\)\s*/g, " "));
  return Boolean(base && base.length >= 4 && replyNorm.includes(base));
}

/**
 * Extracts deduplicated safe dish suggestions from tool traces (`get_menu`, `search_restaurants`),
 * prioritizes dishes named in Genie's reply, and computes per-item and cart-projected budget status.
 */
export function extractSuggestedDishes(
  toolCalls: ToolCallTrace[] | undefined,
  replyText: string,
  cart: CartState | null,
  userBudget: number,
  maxItems = 6,
): SuggestedDishEntry[] {
  if (!toolCalls || toolCalls.length === 0) return [];

  const candidates = new Map<string, { dish: Dish; restaurant: Restaurant; orderIdx: number }>();
  let orderCounter = 0;

  // Walk newest-to-oldest so the latest search/menu turn wins priority
  for (let i = toolCalls.length - 1; i >= 0; i--) {
    const tc = toolCalls[i];
    if (tc.error || !tc.result) continue;

    if (tc.tool === "get_menu") {
      const rest = (tc.result as any).restaurant as Restaurant | undefined;
      const dishes = (tc.result as any).dishes as Dish[] | undefined;
      if (rest && Array.isArray(dishes)) {
        for (const d of dishes) {
          if (d?.id && d.safe_for_user !== false && !candidates.has(d.id)) {
            candidates.set(d.id, { dish: d, restaurant: rest, orderIdx: orderCounter++ });
          }
        }
      }
    } else if (tc.tool === "search_restaurants") {
      const rests = (tc.result as any).restaurants as Restaurant[] | undefined;
      if (Array.isArray(rests)) {
        for (const r of rests) {
          const sampleDishes = r.sample_safe_dishes || [];
          for (const d of sampleDishes) {
            if (d?.id && d.safe_for_user !== false && !candidates.has(d.id)) {
              candidates.set(d.id, { dish: d, restaurant: r, orderIdx: orderCounter++ });
            }
          }
        }
      }
    }
  }

  if (candidates.size === 0) return [];

  const replyNorm = normalizeText(replyText);
  const cartQtyMap = new Map<string, number>();
  for (const it of cart?.items || []) {
    cartQtyMap.set(it.dish_id, it.quantity);
  }
  const cartHasItems = Boolean(cart && !cart.empty && cart.items.length > 0);
  const currentCartTotal = cartHasItems ? cart?.total_amount || 0 : 0;

  const entries: Array<SuggestedDishEntry & { _orderIdx: number }> = [];
  for (const { dish, restaurant, orderIdx } of candidates.values()) {
    const inCartQty = cartQtyMap.get(dish.id) || 0;
    const sameRestaurantAsCart = !cartHasItems || cart?.restaurant?.id === restaurant.id;
    const needsRestaurantSwitch = cartHasItems && !sameRestaurantAsCart;
    const projectedTotalIfAdded = sameRestaurantAsCart ? currentCartTotal + dish.price : dish.price;

    const itemOverBudget = userBudget > 0 && dish.price > userBudget;
    const projectedOverBudget = userBudget > 0 && projectedTotalIfAdded > userBudget;
    const isOverBudget = itemOverBudget || projectedOverBudget;
    const overBudgetDelta = itemOverBudget
      ? dish.price - userBudget
      : Math.max(0, projectedTotalIfAdded - userBudget);

    entries.push({
      dish,
      restaurant,
      mentionedInReply: dishMentioned(dish.name, replyNorm),
      inCartQty,
      sameRestaurantAsCart,
      needsRestaurantSwitch,
      projectedTotalIfAdded,
      itemOverBudget,
      projectedOverBudget,
      isOverBudget,
      overBudgetDelta,
      exceeds2000: dish.price > 2000 || projectedTotalIfAdded > 2000,
      _orderIdx: orderIdx,
    });
  }

  entries.sort((a, b) => {
    if (a.mentionedInReply !== b.mentionedInReply) return a.mentionedInReply ? -1 : 1;
    if ((a.inCartQty > 0) !== (b.inCartQty > 0)) return a.inCartQty > 0 ? -1 : 1;
    // Slight preference to items matching user's budget first unless explicitly mentioned above
    if (a.isOverBudget !== b.isOverBudget) return a.isOverBudget ? 1 : -1;
    if (Math.abs(a._orderIdx - b._orderIdx) > 8) return a._orderIdx - b._orderIdx;
    return b.dish.rating - a.dish.rating || a.dish.price - b.dish.price;
  });

  return entries.slice(0, maxItems).map(({ _orderIdx, ...rest }) => rest);
}

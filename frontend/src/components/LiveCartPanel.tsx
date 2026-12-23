import { useEffect, useState } from "react";
import {
  AlertCircle,
  Clock,
  Flame,
  Minus,
  Plus,
  Receipt,
  Search,
  ShieldAlert,
  ShoppingCart,
  Store,
  Trash2,
} from "lucide-react";
import { api } from "../api";
import { getDishImage, getRestaurantImage } from "../foodImages";
import type { CartState, Dish, OrderPreview, OrderRecord, Restaurant, UserProfile } from "../types";
import { Tilt3DCard } from "./Tilt3DCard";

interface LiveCartPanelProps {
  user: UserProfile;
  cart: CartState | null;
  orders: OrderRecord[];
  onCartChanged: (cart: CartState) => void;
  onOrderPlaced: (order: OrderRecord) => void;
  onAskGenie: (prompt: string) => void;
}

export function LiveCartPanel({
  user,
  cart,
  orders,
  onCartChanged,
  onOrderPlaced,
  onAskGenie,
}: LiveCartPanelProps) {
  const [tab, setTab] = useState<"cart" | "browse" | "orders">("cart");
  const [preview, setPreview] = useState<OrderPreview | null>(null);
  const [highValueStep2, setHighValueStep2] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const [searchQuery, setSearchQuery] = useState("");
  const [restaurants, setRestaurants] = useState<Restaurant[]>([]);
  const [selectedRest, setSelectedRest] = useState<Restaurant | null>(null);
  const [dishes, setDishes] = useState<Dish[]>([]);

  useEffect(() => {
    setPreview(null);
    setHighValueStep2(false);
  }, [cart?.total_amount, cart?.items.length]);

  const loadRestaurants = async (q = searchQuery) => {
    try {
      const res = await api.searchRestaurants({ city: user.city, query: q || undefined, open_only: false, limit: 20 });
      setRestaurants(res.restaurants);
    } catch {
      // ignore
    }
  };

  useEffect(() => {
    if (tab === "browse") {
      loadRestaurants();
    }
  }, [tab, user.city]);

  const openMenu = async (r: Restaurant) => {
    setSelectedRest(r);
    setActionError(null);
    try {
      const res = await api.getMenu(r.id);
      setDishes(res.dishes);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : "Failed to load menu");
    }
  };

  const handleMutateCart = async (dishId: string, qty: number, mode: "add" | "set" | "remove") => {
    setActionError(null);
    try {
      const updated = await api.mutateCart(dishId, qty, mode);
      onCartChanged(updated);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : "Cart update failed");
    }
  };

  const handleClearCart = async () => {
    setActionError(null);
    const updated = await api.clearCart();
    onCartChanged(updated);
    setPreview(null);
  };

  const handlePreview = async () => {
    setActionError(null);
    setLoading(true);
    try {
      const prev = await api.previewOrder();
      setPreview(prev);
      setHighValueStep2(false);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : "Could not preview order");
    } finally {
      setLoading(false);
    }
  };

  const handleConfirmOrder = async () => {
    if (!preview) return;
    if (preview.requires_high_value_reconfirmation && !highValueStep2) {
      setHighValueStep2(true);
      return;
    }
    setActionError(null);
    setLoading(true);
    try {
      const placed = await api.placeOrder(preview.confirmation_id, preview.requires_high_value_reconfirmation);
      setPreview(null);
      setHighValueStep2(false);
      onOrderPlaced(placed);
      const empty = await api.getCart();
      onCartChanged(empty);
      setTab("orders");
    } catch (err) {
      setActionError(err instanceof Error ? err.message : "Could not place order");
    } finally {
      setLoading(false);
    }
  };

  const itemCount = cart?.items.reduce((acc, i) => acc + i.quantity, 0) || 0;
  const budgetRatio = cart && user.budget > 0 ? Math.min(100, Math.round((cart.total_amount / user.budget) * 100)) : 0;
  const cartQtyByDishId: Record<string, number> = {};
  for (const item of cart?.items || []) {
    cartQtyByDishId[item.dish_id] = item.quantity;
  }

  return (
    <div className="flex flex-col h-full glass-panel rounded-2xl border border-white/10 shadow-2xl overflow-hidden">
      {/* Tabs */}
      <div className="grid grid-cols-3 border-b border-white/10 bg-white/[0.02] p-1.5 gap-1">
        <button
          type="button"
          onClick={() => setTab("cart")}
          className={`py-2 rounded-xl text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition ${
            tab === "cart" ? "bg-white/10 text-white shadow-sm" : "text-stone-400 hover:text-stone-200"
          }`}
        >
          <ShoppingCart className="w-3.5 h-3.5 text-orange-400" />
          Cart ({itemCount})
        </button>
        <button
          type="button"
          onClick={() => setTab("browse")}
          className={`py-2 rounded-xl text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition ${
            tab === "browse" ? "bg-white/10 text-white shadow-sm" : "text-stone-400 hover:text-stone-200"
          }`}
        >
          <Store className="w-3.5 h-3.5 text-sky-400" />
          Explore
        </button>
        <button
          type="button"
          onClick={() => setTab("orders")}
          className={`py-2 rounded-xl text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition ${
            tab === "orders" ? "bg-white/10 text-white shadow-sm" : "text-stone-400 hover:text-stone-200"
          }`}
        >
          <Receipt className="w-3.5 h-3.5 text-emerald-400" />
          Orders ({orders.length})
        </button>
      </div>

      {actionError && (
        <div className="mx-3 mt-3 p-2.5 rounded-xl bg-red-500/15 border border-red-500/30 text-red-200 text-xs flex items-start gap-2">
          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
          <span>{actionError}</span>
        </div>
      )}

      {/* CART TAB */}
      {tab === "cart" && (
        <div className="flex-1 flex flex-col justify-between overflow-y-auto p-4 scrollbar-thin">
          {!cart || cart.empty ? (
            <div className="my-auto text-center py-10 space-y-2.5">
              <div className="w-12 h-12 rounded-2xl bg-white/[0.04] border border-white/10 flex items-center justify-center mx-auto">
                <ShoppingCart className="w-6 h-6 text-stone-500" />
              </div>
              <p className="text-sm font-semibold text-stone-200">Your live cart is empty</p>
              <p className="text-xs text-stone-500">Ask Genie or tap Explore to add safe dishes.</p>
            </div>
          ) : (
            <>
              <div className="space-y-3">
                <div className="flex items-start justify-between gap-2 pb-2.5 border-b border-white/10">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <img
                      src={getRestaurantImage(cart.restaurant?.cuisine)}
                      alt={cart.restaurant?.name || "Restaurant"}
                      className="w-10 h-10 rounded-xl object-cover border border-white/15 shrink-0"
                    />
                    <div className="min-w-0">
                      <p className="text-sm font-bold text-white truncate">{cart.restaurant?.name}</p>
                      <p className="text-[11px] text-stone-400 flex items-center gap-1.5 mt-0.5 truncate">
                        <Clock className="w-3 h-3 text-orange-400 shrink-0" /> {cart.eta_minutes} mins · {cart.delivery_address}
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={handleClearCart}
                    className="p-1.5 rounded-lg text-stone-400 hover:text-red-400 hover:bg-red-500/10 transition shrink-0"
                    title="Clear cart"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>

                <div className="space-y-2.5">
                  {cart.items.map((item) => (
                    <Tilt3DCard
                      key={item.dish_id}
                      maxTilt={3}
                      glareOpacity={0.07}
                      className="flex items-center justify-between gap-2.5 p-2.5 rounded-xl bg-white/[0.04] border border-white/10"
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <img
                          src={getDishImage(item.name, cart.restaurant?.cuisine)}
                          alt={item.name}
                          className="w-11 h-11 rounded-lg object-cover border border-white/10 shrink-0"
                        />
                        <div className="min-w-0">
                          <p className="text-sm font-semibold text-white truncate">{item.name}</p>
                          <p className="text-[11px] text-stone-400">
                            ₹{item.unit_price} each · {item.veg_type}
                            {item.jain_friendly ? " · Jain" : ""}
                          </p>
                        </div>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <div className="inline-flex items-center rounded-lg border border-white/10 bg-stone-900/90">
                          <button
                            type="button"
                            onClick={() => handleMutateCart(item.dish_id, item.quantity - 1, "set")}
                            className="p-1.5 hover:bg-white/10 text-stone-300"
                          >
                            <Minus className="w-3 h-3" />
                          </button>
                          <span className="px-2 text-xs font-bold text-white">{item.quantity}</span>
                          <button
                            type="button"
                            onClick={() => handleMutateCart(item.dish_id, item.quantity + 1, "set")}
                            className="p-1.5 hover:bg-white/10 text-stone-300"
                          >
                            <Plus className="w-3 h-3" />
                          </button>
                        </div>
                        <span className="text-xs font-bold text-orange-300 w-12 text-right tabular-nums">
                          ₹{item.line_total}
                        </span>
                      </div>
                    </Tilt3DCard>
                  ))}
                </div>

                {/* Budget Progress */}
                <div className="p-2.5 rounded-xl bg-white/[0.03] border border-white/10 space-y-1.5">
                  <div className="flex justify-between text-[11px] text-stone-400">
                    <span>Budget Meter</span>
                    <span className={cart.exceeds_user_budget ? "text-amber-300 font-semibold" : "text-emerald-300"}>
                      ₹{cart.total_amount} / ₹{cart.user_budget}
                    </span>
                  </div>
                  <div className="h-1.5 rounded-full bg-white/10 overflow-hidden">
                    <div
                      className={`h-full rounded-full transition-all duration-300 ${
                        cart.exceeds_user_budget ? "bg-amber-400" : "bg-emerald-400"
                      }`}
                      style={{ width: `${budgetRatio}%` }}
                    />
                  </div>
                </div>

                {cart.exceeds_2000_threshold && (
                  <div className="p-2.5 rounded-xl bg-amber-500/15 border border-amber-400/30 text-amber-200 text-xs flex items-start gap-2">
                    <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5 text-amber-300" />
                    <span>High-value guardrail: Orders above ₹2,000 require explicit double confirmation.</span>
                  </div>
                )}
              </div>

              <div className="pt-4 mt-4 border-t border-white/10 space-y-3">
                <div className="space-y-1 text-xs text-stone-400">
                  <div className="flex justify-between">
                    <span>Item Subtotal</span>
                    <span className="text-stone-200">₹{cart.subtotal}</span>
                  </div>
                  <div className="flex justify-between">
                    <span>Delivery Fee</span>
                    <span className="text-emerald-400 font-semibold">FREE</span>
                  </div>
                  <div className="flex justify-between text-sm font-bold text-white pt-1">
                    <span>Total</span>
                    <span className="text-orange-300">₹{cart.total_amount}</span>
                  </div>
                </div>

                {!preview ? (
                  <button
                    type="button"
                    disabled={loading}
                    onClick={handlePreview}
                    className="w-full py-2.5 rounded-xl bg-white/10 hover:bg-white/15 border border-white/15 text-white text-xs font-semibold transition"
                  >
                    {loading ? "Generating preview..." : "Preview Order & Confirmation ID"}
                  </button>
                ) : (
                  <div className="p-3 rounded-xl bg-emerald-500/15 border border-emerald-500/30 space-y-2">
                    <div className="flex justify-between items-center text-[11px] text-emerald-200">
                      <span className="font-semibold">Confirmation ID:</span>
                      <span className="font-mono font-bold">{preview.confirmation_id}</span>
                    </div>
                    {highValueStep2 && (
                      <p className="text-xs font-semibold text-amber-200">
                        Please click again to confirm this ₹{preview.total_amount} (&gt;₹2,000) order!
                      </p>
                    )}
                    <button
                      type="button"
                      disabled={loading}
                      onClick={handleConfirmOrder}
                      className="w-full py-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-stone-950 text-xs font-bold transition"
                    >
                      {highValueStep2
                        ? "Confirm High-Value Order Now"
                        : preview.requires_high_value_reconfirmation
                        ? "Review & Continue (>₹2,000)"
                        : "Confirm & Place Order"}
                    </button>
                  </div>
                )}
              </div>
            </>
          )}
        </div>
      )}

      {/* EXPLORE TAB */}
      {tab === "browse" && (
        <div className="flex-1 flex flex-col overflow-hidden">
          {!selectedRest ? (
            <div className="flex-1 overflow-y-auto p-3 space-y-2.5 scrollbar-thin">
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  loadRestaurants();
                }}
                className="flex gap-2"
              >
                <div className="relative flex-1">
                  <Search className="w-3.5 h-3.5 text-stone-400 absolute left-3 top-2.5" />
                  <input
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder={`Search ${user.city} restaurants or dishes...`}
                    className="w-full pl-8 pr-3 py-2 rounded-xl bg-white/[0.04] border border-white/10 text-xs text-white placeholder:text-stone-500"
                  />
                </div>
                <button
                  type="submit"
                  className="px-3 py-2 rounded-xl bg-orange-500 hover:bg-orange-400 text-white text-xs font-semibold"
                >
                  Go
                </button>
              </form>

              {restaurants.map((r) => (
                <Tilt3DCard
                  key={r.id}
                  maxTilt={4}
                  glareOpacity={0.08}
                  onClick={() => openMenu(r)}
                  className="p-2.5 rounded-xl bg-white/[0.03] border border-white/10 hover:border-orange-500/40 cursor-pointer transition flex items-center gap-3"
                >
                  <img
                    src={getRestaurantImage(r.cuisine)}
                    alt={r.name}
                    loading="lazy"
                    className="w-16 h-14 rounded-lg object-cover border border-white/10 shrink-0"
                  />
                  <div className="flex-1 min-w-0 space-y-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-sm font-bold text-white truncate">{r.name}</span>
                      <span
                        className={`px-2 py-0.5 rounded-full text-[10px] font-semibold shrink-0 ${
                          r.is_open ? "bg-emerald-500/20 text-emerald-300" : "bg-red-500/20 text-red-300"
                        }`}
                      >
                        {r.is_open ? `★ ${r.rating}` : "CLOSED"}
                      </span>
                    </div>
                    <p className="text-[11px] text-stone-400 truncate">
                      {r.cuisine} · ~{r.estimated_eta_minutes}m · {r.open_hours}
                    </p>
                  </div>
                </Tilt3DCard>
              ))}
            </div>
          ) : (
            <div className="flex-1 overflow-y-auto p-3 space-y-2.5 scrollbar-thin">
              <div className="relative rounded-2xl overflow-hidden border border-white/10 h-28">
                <img
                  src={getRestaurantImage(selectedRest.cuisine)}
                  alt={selectedRest.name}
                  className="w-full h-full object-cover"
                />
                <div className="absolute inset-0 bg-gradient-to-t from-stone-950 via-stone-950/55 to-black/20 p-3 flex flex-col justify-between">
                  <div className="flex items-center justify-between">
                    <button
                      type="button"
                      onClick={() => setSelectedRest(null)}
                      className="px-2.5 py-1 rounded-lg bg-black/55 backdrop-blur-md text-xs text-orange-300 font-semibold hover:bg-black/75"
                    >
                      ← All Restaurants
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        onAskGenie(`Recommend something safe from ${selectedRest.name} (${selectedRest.id})`);
                        setTab("cart");
                      }}
                      className="px-2.5 py-1 rounded-lg bg-orange-500/80 hover:bg-orange-500 text-white text-[11px] font-semibold shadow"
                    >
                      Ask Genie
                    </button>
                  </div>
                  <div className="flex items-end justify-between gap-2">
                    <div>
                      <h3 className="text-sm font-bold text-white leading-tight">{selectedRest.name}</h3>
                      <p className="text-[11px] text-stone-300">
                        {selectedRest.cuisine} · ~{selectedRest.estimated_eta_minutes}m
                      </p>
                    </div>
                    <span className="px-2 py-0.5 rounded-full bg-emerald-500/25 border border-emerald-400/30 text-emerald-200 text-[10px] font-bold">
                      ★ {selectedRest.rating}
                    </span>
                  </div>
                </div>
              </div>

              {dishes.map((d) => {
                const inCartQty = cartQtyByDishId[d.id] || 0;
                return (
                  <div
                    key={d.id}
                    className={`p-2.5 rounded-xl border flex items-center justify-between gap-2.5 transition ${
                      inCartQty > 0
                        ? "border-orange-500/50 bg-orange-500/[0.08]"
                        : d.safe_for_user
                        ? "border-white/10 bg-white/[0.03]"
                        : "border-red-500/25 bg-red-500/10 opacity-75"
                    }`}
                  >
                    <img
                      src={getDishImage(d.name, selectedRest.cuisine)}
                      alt={d.name}
                      loading="lazy"
                      className="w-14 h-14 rounded-xl object-cover border border-white/10 shrink-0"
                    />
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-1.5">
                        <p className="text-xs font-semibold text-white truncate">{d.name}</p>
                        {inCartQty > 0 && (
                          <span className="px-1.5 py-0.5 rounded-md bg-orange-500/25 border border-orange-400/40 text-orange-200 text-[10px] font-bold shrink-0">
                            +{inCartQty}
                          </span>
                        )}
                      </div>
                      <p className="text-[11px] text-stone-400 flex items-center gap-1.5">
                        <span className="text-orange-300 font-semibold">₹{d.price}</span>
                        <span>· {d.estimated_eta_minutes}m</span>
                        {d.spice_level >= 3 && (
                          <span className="inline-flex items-center text-orange-400">
                            <Flame className="w-3 h-3" /> {d.spice_level}
                          </span>
                        )}
                        {d.jain_friendly && <span className="text-emerald-300 font-medium">· Jain</span>}
                      </p>
                      {!d.safe_for_user && d.blocked_reasons[0] && (
                        <p className="text-[10px] text-red-300 mt-0.5">{d.blocked_reasons[0]}</p>
                      )}
                    </div>
                    {inCartQty > 0 ? (
                      <div className="inline-flex items-center rounded-lg border border-orange-500/40 bg-stone-900/90 shrink-0">
                        <button
                          type="button"
                          onClick={() => handleMutateCart(d.id, inCartQty - 1, "set")}
                          className="p-1.5 hover:bg-white/10 text-stone-200"
                          title="Decrease quantity"
                        >
                          <Minus className="w-3 h-3" />
                        </button>
                        <span className="px-2 text-xs font-bold text-orange-300 tabular-nums">{inCartQty}</span>
                        <button
                          type="button"
                          onClick={() => handleMutateCart(d.id, inCartQty + 1, "set")}
                          className="p-1.5 hover:bg-white/10 text-stone-200"
                          title="Increase quantity"
                        >
                          <Plus className="w-3 h-3" />
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => handleMutateCart(d.id, 1, "add")}
                        className="shrink-0 px-2.5 py-1.5 rounded-lg bg-white/10 hover:bg-orange-500 text-white text-[11px] font-semibold transition"
                      >
                        + Add
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* ORDERS TAB */}
      {tab === "orders" && (
        <div className="flex-1 overflow-y-auto p-3 space-y-3 scrollbar-thin">
          {orders.length === 0 ? (
            <p className="text-xs text-stone-500 text-center py-10">No orders placed yet.</p>
          ) : (
            orders.map((o) => (
              <Tilt3DCard
                key={o.order_id}
                maxTilt={3}
                glareOpacity={0.07}
                className="p-3 rounded-xl bg-white/[0.03] border border-white/10 space-y-2"
              >
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold text-white">{o.restaurant_name}</span>
                  <span
                    className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                      o.status === "DELIVERED"
                        ? "bg-emerald-500/20 text-emerald-300"
                        : o.status === "CANCELLED"
                        ? "bg-red-500/20 text-red-300"
                        : "bg-orange-500/20 text-orange-300"
                    }`}
                  >
                    {o.status}
                  </span>
                </div>
                <p className="text-[11px] text-stone-400 font-mono">
                  {o.order_id} · ₹{o.total_amount} · ETA {o.eta_minutes}m
                </p>
                <p className="text-xs text-stone-300">{o.items.map((i) => `${i.quantity}× ${i.name}`).join(", ")}</p>
                <div className="flex gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => onAskGenie(`Reorder my previous items from ${o.restaurant_name}`)}
                    className="px-2.5 py-1 rounded-lg bg-orange-500/20 hover:bg-orange-500/30 border border-orange-500/30 text-orange-200 text-[11px] font-semibold"
                  >
                    Reorder with Genie
                  </button>
                </div>
              </Tilt3DCard>
            ))
          )}
        </div>
      )}
    </div>
  );
}

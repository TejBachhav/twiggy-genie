import { useEffect, useState } from "react";
import { ArrowLeft, Check, Copy, Plus, ShoppingBag, Trash2, Users } from "lucide-react";
import { api, getStoredToken } from "../api";
import { getDishImage } from "../foodImages";
import type { Dish, GroupOrder } from "../types";
import { CursorAura } from "./CursorAura";
import { Tilt3DCard } from "./Tilt3DCard";

interface GroupOrderPageProps {
  groupId: string;
  currentUserId?: string;
  onImportedToCart: () => void;
  onBackHome: () => void;
}

export function GroupOrderPage({ groupId, currentUserId, onImportedToCart, onBackHome }: GroupOrderPageProps) {
  const [group, setGroup] = useState<GroupOrder | null>(null);
  const [restaurants, setRestaurants] = useState<
    Array<{ id: string; name: string; cuisine: string; rating: number; dishes: Dish[] }>
  >([]);
  const [selectedRestId, setSelectedRestId] = useState<string>("");
  const [participantName, setParticipantName] = useState("Friend");
  const [notes, setNotes] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const load = async () => {
    try {
      const [g, cat] = await Promise.all([api.getGroupOrder(groupId), api.getGroupCatalog(groupId)]);
      setGroup(g);
      setRestaurants(cat.restaurants);
      if (g.restaurant?.id) {
        setSelectedRestId(g.restaurant.id);
      } else if (cat.restaurants.length > 0 && !selectedRestId) {
        setSelectedRestId(cat.restaurants[0].id);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load group order");
    }
  };

  useEffect(() => {
    load();
    const timer = setInterval(load, 5000);
    return () => clearInterval(timer);
  }, [groupId]);

  const activeRest = restaurants.find((r) => r.id === (group?.restaurant?.id || selectedRestId)) || restaurants[0];

  const handleAdd = async (dishId: string) => {
    setError(null);
    setInfo(null);
    if (!participantName.trim()) {
      setError("Enter your name before adding items.");
      return;
    }
    try {
      const updated = await api.addGroupItem(groupId, {
        participant_name: participantName.trim(),
        dish_id: dishId,
        quantity: 1,
        notes,
      });
      setGroup(updated);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not add item");
    }
  };

  const handleRemove = async (itemId: string) => {
    try {
      const updated = await api.removeGroupItem(groupId, itemId);
      setGroup(updated);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not remove item");
    }
  };

  const handleHostCheckout = async () => {
    setError(null);
    setInfo(null);
    try {
      const res = await api.checkoutGroupToCart(groupId);
      if (res.skipped_for_host_safety.length > 0) {
        setInfo(
          `Imported ${res.added_items.length} safe item(s). Skipped ${res.skipped_for_host_safety.length} item(s) due to host diet/allergen rules.`,
        );
      } else {
        setInfo(`Imported all ${res.added_items.length} item(s) into your cart!`);
      }
      onImportedToCart();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Checkout import failed");
    }
  };

  const copyShareUrl = () => {
    navigator.clipboard.writeText(window.location.href);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };

  return (
    <div className="relative min-h-screen bg-[#090807] text-stone-100 p-4 md:p-8 overflow-hidden">
      <CursorAura />
      <div className="relative z-10 max-w-5xl mx-auto space-y-6">
        <div className="glass-panel rounded-2xl border border-white/10 p-5 flex flex-wrap items-center justify-between gap-4 shadow-2xl">
          <div className="flex items-center gap-3">
            <button onClick={onBackHome} className="p-2 rounded-xl border border-white/10 hover:bg-white/10 text-stone-300">
              <ArrowLeft className="w-4 h-4" />
            </button>
            <div>
              <div className="flex items-center gap-2">
                <Users className="w-4 h-4 text-orange-400" />
                <h1 className="text-lg font-bold text-white">{group?.title || "Group Order"}</h1>
                <span className="px-2 py-0.5 rounded-full text-xs font-semibold bg-orange-500/20 text-orange-300 border border-orange-500/30">
                  {group?.group_id || groupId}
                </span>
              </div>
              <p className="text-xs text-stone-400">
                City: {group?.city || "—"} ·{" "}
                {group?.restaurant ? `Pinned to ${group.restaurant.name}` : "First item picks the restaurant"}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              onClick={copyShareUrl}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-white/10 bg-white/5 text-xs font-semibold hover:bg-white/10 text-stone-200"
            >
              {copied ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
              {copied ? "Link Copied!" : "Copy Share Link"}
            </button>
            {getStoredToken() && group && currentUserId === group.host_user_id && (
              <button
                onClick={handleHostCheckout}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-gradient-to-r from-orange-500 to-rose-500 text-white text-xs font-semibold hover:from-orange-400 hover:to-rose-400 shadow-lg shadow-orange-500/20"
              >
                <ShoppingBag className="w-3.5 h-3.5" />
                Import to Host Cart & Checkout
              </button>
            )}
          </div>
        </div>

        {error && (
          <div className="p-3 rounded-xl bg-red-500/15 border border-red-500/30 text-red-200 text-sm">{error}</div>
        )}
        {info && (
          <div className="p-3 rounded-xl bg-emerald-500/15 border border-emerald-500/30 text-emerald-200 text-sm">
            {info}
          </div>
        )}

        <div className="grid md:grid-cols-3 gap-6">
          <div className="md:col-span-2 glass-panel rounded-2xl border border-white/10 p-5 shadow-2xl space-y-4">
            <div className="grid sm:grid-cols-3 gap-3">
              <div>
                <label className="block text-xs font-medium text-stone-400 mb-1">Your Name</label>
                <input
                  value={participantName}
                  onChange={(e) => setParticipantName(e.target.value)}
                  placeholder="e.g. Priya"
                  className="w-full px-3 py-2 rounded-xl bg-white/[0.04] border border-white/10 text-sm text-white"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-stone-400 mb-1">Restaurant</label>
                <select
                  disabled={Boolean(group?.restaurant)}
                  value={activeRest?.id || ""}
                  onChange={(e) => setSelectedRestId(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl bg-stone-900 border border-white/10 text-sm text-white disabled:opacity-60"
                >
                  {restaurants.map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.name} ({r.cuisine} · ★{r.rating})
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-stone-400 mb-1">Item Note</label>
                <input
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="Less oil / extra chutney"
                  className="w-full px-3 py-2 rounded-xl bg-white/[0.04] border border-white/10 text-sm text-white"
                />
              </div>
            </div>

            <div className="grid sm:grid-cols-2 gap-2.5 max-h-[520px] overflow-y-auto pr-1 scrollbar-thin">
              {(activeRest?.dishes || []).map((d) => (
                <Tilt3DCard
                  key={d.id}
                  maxTilt={3.5}
                  glareOpacity={0.07}
                  className="p-2.5 rounded-xl bg-white/[0.03] border border-white/10 hover:border-orange-500/40 transition flex items-center justify-between gap-2.5"
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <img
                      src={getDishImage(d.name, activeRest?.cuisine)}
                      alt={d.name}
                      loading="lazy"
                      className="w-12 h-12 rounded-lg object-cover border border-white/10 shrink-0"
                    />
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        <span
                          className={`w-2.5 h-2.5 rounded-sm shrink-0 ${
                            d.veg_type === "veg" ? "bg-emerald-400" : d.veg_type === "egg" ? "bg-amber-400" : "bg-red-400"
                          }`}
                        />
                        <span className="text-sm font-semibold text-white truncate">{d.name}</span>
                      </div>
                      <p className="text-[11px] text-stone-400 mt-0.5 truncate">
                        ₹{d.price} · Spice {d.spice_level}/5 {d.jain_friendly ? "· Jain" : ""}
                        {d.allergens.length > 0 ? ` · ${d.allergens.join(", ")}` : ""}
                      </p>
                    </div>
                  </div>
                  <button
                    onClick={() => handleAdd(d.id)}
                    className="shrink-0 inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-orange-500/20 text-orange-300 hover:bg-orange-500/30 border border-orange-500/30 text-xs font-semibold"
                  >
                    <Plus className="w-3.5 h-3.5" /> Add
                  </button>
                </Tilt3DCard>
              ))}
            </div>
          </div>

          <div className="glass-panel rounded-2xl border border-white/10 p-5 shadow-2xl flex flex-col justify-between">
            <div>
              <h2 className="text-base font-bold text-white mb-3">Squad Basket ({group?.items.length || 0})</h2>
              {!group || group.items.length === 0 ? (
                <p className="text-sm text-stone-500 py-8 text-center">No items added yet. Pick a dish on the left!</p>
              ) : (
                <div className="space-y-2.5 max-h-[380px] overflow-y-auto scrollbar-thin">
                  {group.items.map((item) => (
                    <div
                      key={item.id}
                      className="p-2.5 rounded-xl bg-white/[0.04] border border-white/10 flex justify-between gap-2"
                    >
                      <div>
                        <p className="text-xs font-semibold text-orange-300">{item.participant_name}</p>
                        <p className="text-sm font-medium text-white">
                          {item.quantity}× {item.dish_name}
                        </p>
                        {item.notes && <p className="text-[11px] text-stone-400">{item.notes}</p>}
                      </div>
                      <div className="text-right flex flex-col items-end justify-between">
                        <span className="text-xs font-semibold text-stone-200">₹{item.line_total}</span>
                        <button onClick={() => handleRemove(item.id)} className="text-stone-500 hover:text-red-400">
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {group && Object.keys(group.participant_totals).length > 0 && (
              <div className="pt-4 mt-4 border-t border-white/10 space-y-2">
                <p className="text-xs font-semibold text-stone-400 uppercase">Per-Person Split</p>
                {Object.entries(group.participant_totals).map(([person, amt]) => (
                  <div key={person} className="flex justify-between text-xs text-stone-300">
                    <span>{person}</span>
                    <span className="font-semibold text-white">₹{amt}</span>
                  </div>
                ))}
                <div className="flex justify-between text-sm font-bold text-white pt-2 border-t border-white/10">
                  <span>Group Total</span>
                  <span className="text-orange-300">₹{group.total_amount}</span>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

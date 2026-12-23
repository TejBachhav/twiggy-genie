import { useState } from "react";
import { AlertTriangle, ChevronUp, Clock, Flame, Minus, Plus, RefreshCw, ShieldAlert, Sparkles, X } from "lucide-react";
import { getDishImage } from "../foodImages";
import type { SuggestedDishEntry } from "../suggestions";
import { Tilt3DCard } from "./Tilt3DCard";

interface SuggestedItemsPopupProps {
  entries: SuggestedDishEntry[];
  userBudget: number;
  variant?: "popup" | "inline";
  busyDishId?: string | null;
  errorMsg?: string | null;
  onMutateDish: (dishId: string, quantity: number, mode: "add" | "set", clearExisting?: boolean) => void;
  onAskGenieAboutDish?: (entry: SuggestedDishEntry) => void;
}

export function SuggestedItemsPopup({
  entries,
  userBudget,
  variant = "popup",
  busyDishId = null,
  errorMsg = null,
  onMutateDish,
  onAskGenieAboutDish,
}: SuggestedItemsPopupProps) {
  const [minimized, setMinimized] = useState(false);
  const [onlyOverBudget, setOnlyOverBudget] = useState(false);

  if (!entries || entries.length === 0) return null;

  const overBudgetCount = entries.filter((e) => e.isOverBudget).length;
  const visibleEntries = onlyOverBudget && overBudgetCount > 0 ? entries.filter((e) => e.isOverBudget) : entries;

  if (variant === "popup" && minimized) {
    return (
      <div className="flex justify-center animate-popup-in">
        <button
          type="button"
          onClick={() => setMinimized(false)}
          className={`inline-flex items-center gap-2 px-4 py-2 rounded-full border text-xs font-semibold backdrop-blur-xl transition shadow-lg ${
            overBudgetCount > 0
              ? "border-amber-400/60 bg-amber-500/15 text-amber-200 hover:bg-amber-500/25 shadow-amber-500/10"
              : "border-orange-500/40 bg-white/10 text-stone-100 hover:bg-white/15"
          }`}
        >
          <Sparkles className="w-3.5 h-3.5 text-orange-400" />
          <span>Show {entries.length} suggested picks</span>
          {overBudgetCount > 0 && (
            <span className="px-1.5 py-0.5 rounded-full bg-rose-500/30 border border-rose-400/40 text-rose-200 text-[10px] font-bold">
              {overBudgetCount} over ₹{userBudget}
            </span>
          )}
          <ChevronUp className="w-3.5 h-3.5" />
        </button>
      </div>
    );
  }

  return (
    <div
      className={
        variant === "popup"
          ? "w-full max-w-3xl mx-auto rounded-2xl border border-white/15 bg-stone-950/90 backdrop-blur-2xl shadow-2xl shadow-black/70 p-3.5 space-y-2.5 text-left animate-popup-in"
          : "w-full rounded-2xl border border-white/10 bg-white/[0.03] p-3 space-y-2.5 animate-popup-in"
      }
    >
      {/* Popup / Strip Header */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <span className="inline-flex items-center gap-1.5 text-xs font-bold text-white">
            <Sparkles className="w-3.5 h-3.5 text-orange-400" />
            {variant === "popup" ? "Suggested Items Pop-up" : "Suggested Dishes"}
          </span>
          <span className="px-2 py-0.5 rounded-full bg-white/10 text-[10.5px] font-semibold text-stone-300">
            Budget ₹{userBudget}
          </span>
          {overBudgetCount > 0 && (
            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-amber-500/20 border border-amber-400/50 text-amber-200 text-[10.5px] font-bold animate-pulse">
              <AlertTriangle className="w-3 h-3 text-amber-300" />
              {overBudgetCount} over budget
            </span>
          )}
        </div>

        <div className="flex items-center gap-1.5">
          {overBudgetCount > 0 && overBudgetCount < entries.length && (
            <button
              type="button"
              onClick={() => setOnlyOverBudget((v) => !v)}
              className={`px-2 py-1 rounded-lg text-[10.5px] font-semibold border transition ${
                onlyOverBudget
                  ? "border-amber-400/60 bg-amber-500/20 text-amber-200"
                  : "border-white/10 bg-white/5 text-stone-300 hover:bg-white/10"
              }`}
            >
              {onlyOverBudget ? "Show All" : "Only Over Budget"}
            </button>
          )}
          {variant === "popup" && (
            <button
              type="button"
              onClick={() => setMinimized(true)}
              className="p-1 rounded-lg text-stone-400 hover:text-white hover:bg-white/10 transition"
              title="Minimize suggestions"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      </div>

      {errorMsg && (
        <p className="text-[11px] text-rose-300 bg-rose-500/15 border border-rose-500/30 rounded-lg px-2.5 py-1">
          {errorMsg}
        </p>
      )}

      {/* Interactive Dish Cards */}
      <div
        className={
          variant === "popup"
            ? "grid sm:grid-cols-2 lg:grid-cols-3 gap-2.5 max-h-[230px] overflow-y-auto pr-0.5 scrollbar-thin"
            : "grid sm:grid-cols-2 gap-2"
        }
      >
        {visibleEntries.map((entry) => {
          const { dish, restaurant, inCartQty, isOverBudget, itemOverBudget, overBudgetDelta, exceeds2000 } = entry;
          const isBusy = busyDishId === dish.id;

          return (
            <Tilt3DCard
              key={dish.id}
              maxTilt={3}
              glareOpacity={0.08}
              className={`rounded-xl border p-2.5 flex flex-col justify-between gap-2 transition ${
                isOverBudget
                  ? "border-amber-400/75 bg-gradient-to-br from-rose-500/20 via-amber-500/12 to-stone-950/95 ring-1 ring-amber-400/35 shadow-lg shadow-amber-500/15"
                  : inCartQty > 0
                  ? "border-orange-500/60 bg-orange-500/[0.10]"
                  : "border-white/10 bg-white/[0.04] hover:border-orange-500/40"
              }`}
            >
              {/* Budget / Highlight Strip */}
              <div className="flex items-center justify-between gap-1.5">
                {isOverBudget ? (
                  <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md bg-rose-500/25 border border-amber-400/50 text-amber-200 text-[10px] font-bold truncate">
                    <AlertTriangle className="w-2.5 h-2.5 text-amber-300 shrink-0" />
                    {itemOverBudget
                      ? `Over budget (+₹${overBudgetDelta})`
                      : `Cart ₹${entry.projectedTotalIfAdded} (+₹${overBudgetDelta} over)`}
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md bg-emerald-500/15 border border-emerald-500/30 text-emerald-300 text-[10px] font-semibold">
                    {entry.mentionedInReply ? "Top Pick · Within Budget" : "Within Budget"}
                  </span>
                )}
                {exceeds2000 && (
                  <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-md bg-amber-500/25 text-amber-200 text-[9.5px] font-bold shrink-0">
                    <ShieldAlert className="w-2.5 h-2.5" /> &gt;₹2k
                  </span>
                )}
              </div>

              {/* Dish Thumbnail & Details */}
              <div className="flex items-start gap-2.5">
                <img
                  src={getDishImage(dish.name, restaurant.cuisine)}
                  alt={dish.name}
                  loading="lazy"
                  className="w-12 h-12 rounded-lg object-cover border border-white/15 shrink-0"
                />
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5">
                    <p
                      onClick={() => onAskGenieAboutDish?.(entry)}
                      className={`text-xs font-bold text-white truncate ${
                        onAskGenieAboutDish ? "cursor-pointer hover:text-orange-300" : ""
                      }`}
                      title={dish.name}
                    >
                      {dish.name}
                    </p>
                    {inCartQty > 0 && (
                      <span className="px-1.5 py-0.5 rounded bg-orange-500/25 border border-orange-400/40 text-orange-200 text-[9.5px] font-bold shrink-0">
                        +{inCartQty}
                      </span>
                    )}
                  </div>
                  <p className="text-[10.5px] text-stone-400 truncate">
                    {restaurant.name} · ★ {dish.rating}
                  </p>
                  <div className="flex items-center gap-1.5 text-[10px] text-stone-400 mt-0.5">
                    <span className="inline-flex items-center gap-0.5">
                      <Clock className="w-2.5 h-2.5 text-orange-400" /> {dish.estimated_eta_minutes}m
                    </span>
                    {dish.spice_level >= 3 && (
                      <span className="inline-flex items-center gap-0.5 text-orange-300">
                        <Flame className="w-2.5 h-2.5" /> {dish.spice_level}
                      </span>
                    )}
                    {dish.jain_friendly && <span className="text-emerald-300 font-semibold">· Jain</span>}
                  </div>
                </div>
              </div>

              {/* Price & Quick Cart Controls */}
              <div className="flex items-center justify-between gap-2 pt-1 border-t border-white/10">
                <span
                  className={`text-xs font-extrabold tabular-nums ${
                    isOverBudget ? "text-amber-300" : "text-orange-300"
                  }`}
                >
                  ₹{dish.price}
                </span>

                {inCartQty > 0 ? (
                  <div className="inline-flex items-center rounded-lg border border-orange-500/40 bg-stone-900/90">
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => onMutateDish(dish.id, inCartQty - 1, "set", false)}
                      className="p-1 hover:bg-white/10 text-stone-200 disabled:opacity-50"
                      title="Decrease quantity"
                    >
                      <Minus className="w-3 h-3" />
                    </button>
                    <span className="px-2 text-[11px] font-bold text-orange-300 tabular-nums">{inCartQty}</span>
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => onMutateDish(dish.id, inCartQty + 1, "set", false)}
                      className="p-1 hover:bg-white/10 text-stone-200 disabled:opacity-50"
                      title="Increase quantity"
                    >
                      <Plus className="w-3 h-3" />
                    </button>
                  </div>
                ) : entry.needsRestaurantSwitch ? (
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => onMutateDish(dish.id, 1, "add", true)}
                    className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-white/10 hover:bg-orange-500 text-stone-100 text-[10.5px] font-semibold transition disabled:opacity-50"
                    title={`Replace cart with ${restaurant.name}`}
                  >
                    <RefreshCw className="w-2.5 h-2.5" />
                    Switch & Add
                  </button>
                ) : (
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => onMutateDish(dish.id, 1, "add", false)}
                    className={`px-2.5 py-1 rounded-lg text-[10.5px] font-semibold transition disabled:opacity-50 ${
                      isOverBudget
                        ? "bg-amber-500/25 hover:bg-amber-500/40 border border-amber-400/50 text-amber-100"
                        : "bg-orange-500/90 hover:bg-orange-500 text-white"
                    }`}
                  >
                    {isBusy ? "Adding..." : "+ Add"}
                  </button>
                )}
              </div>
            </Tilt3DCard>
          );
        })}
      </div>
    </div>
  );
}

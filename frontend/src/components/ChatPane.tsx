import { useEffect, useRef, useState } from "react";
import {
  AlertTriangle,
  AudioWaveform,
  Bot,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Clock,
  Globe2,
  Loader2,
  MapPin,
  Mic,
  MicOff,
  PlusCircle,
  Send,
  ShieldAlert,
  Sparkles,
  Volume2,
  VolumeX,
  Wrench,
  XCircle,
} from "lucide-react";
import type {
  CartState,
  ChatMessage,
  ChatSessionSummary,
  OrderRecord,
  PreferenceMemory,
  ToolCallTrace,
  UserProfile,
} from "../types";
import { api } from "../api";
import { getDishImage, getRestaurantImage } from "../foodImages";
import { extractSuggestedDishes } from "../suggestions";
import { startWhisperRecorder, type WhisperRecorderHandle } from "../voice";
import { MarkdownText } from "./MarkdownText";
import { SuggestedItemsPopup } from "./SuggestedItemsPopup";
import { Tilt3DCard } from "./Tilt3DCard";

const ORDER_STAGES = ["PLACED", "ACCEPTED", "PREPARING", "OUT_FOR_DELIVERY", "DELIVERED"] as const;

interface ChatPaneProps {
  user: UserProfile;
  cart: CartState | null;
  preferences: PreferenceMemory | null;
  sessions: ChatSessionSummary[];
  activeSessionId: string | null;
  messages: ChatMessage[];
  activeOrders: OrderRecord[];
  sending: boolean;
  statusLine: string | null;
  hinglishMode: boolean;
  onToggleHinglish: () => void;
  onSelectSession: (id: string) => void;
  onNewSession: () => void;
  onSendMessage: (
    text: string,
    opts?: { languageHint?: string; fromVoice?: boolean; voiceMode?: boolean },
  ) => void;
  onCartChanged: (cart: CartState) => void;
  onCancelOrder: (orderId: string) => void;
  speakEnabled: boolean;
  onToggleSpeak: () => void;
  onOpenLiveVoice: () => void;
}

function ToolTraceCard({ trace }: { trace: ToolCallTrace }) {
  const [open, setOpen] = useState(false);
  const isErr = Boolean(trace.error || trace.status === "error");
  const isRunning = trace.status === "running";

  return (
    <div
      className={`rounded-xl border text-xs transition ${
        isErr
          ? "border-red-500/30 bg-red-500/10 text-red-200"
          : isRunning
          ? "border-orange-500/30 bg-orange-500/10 text-orange-200"
          : "border-white/10 bg-white/[0.03] text-stone-300"
      }`}
    >
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        className="w-full px-3 py-1.5 flex items-center justify-between gap-2 text-left"
      >
        <div className="flex items-center gap-2 min-w-0">
          {isRunning ? (
            <Loader2 className="w-3.5 h-3.5 animate-spin text-orange-400 shrink-0" />
          ) : isErr ? (
            <AlertTriangle className="w-3.5 h-3.5 text-red-400 shrink-0" />
          ) : (
            <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
          )}
          <Wrench className="w-3 h-3 opacity-60 shrink-0" />
          <span className="font-mono text-[11.5px] font-semibold truncate">{trace.tool}</span>
          {trace.error && (
            <span className="px-1.5 py-0.5 rounded bg-red-500/20 text-red-300 text-[10px] font-semibold">
              {trace.error}
            </span>
          )}
        </div>
        <div className="flex items-center gap-2 shrink-0 text-[11px] text-stone-400">
          {trace.duration_ms !== undefined && <span>{trace.duration_ms}ms</span>}
          {open ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}
        </div>
      </button>
      {open && (
        <div className="px-3 pb-2.5 pt-1 border-t border-white/10 space-y-2">
          <div>
            <p className="text-[10px] uppercase font-semibold text-stone-500 mb-0.5">Arguments</p>
            <pre className="p-2 rounded-lg bg-black/40 border border-white/10 font-mono text-[11px] text-stone-300 overflow-x-auto">
              {JSON.stringify(trace.args, null, 2)}
            </pre>
          </div>
          {trace.result && (
            <div>
              <p className="text-[10px] uppercase font-semibold text-stone-500 mb-0.5">Output</p>
              <pre className="p-2 rounded-lg bg-black/40 border border-white/10 font-mono text-[11px] text-stone-300 overflow-x-auto max-h-48">
                {JSON.stringify(trace.result, null, 2)}
              </pre>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function PreviewSummaryCard({ preview }: { preview: Record<string, any> }) {
  const rest = preview.restaurant || {};
  const items: any[] = preview.items || [];
  const highVal = Boolean(preview.requires_high_value_reconfirmation);

  return (
    <Tilt3DCard
      maxTilt={3}
      glareOpacity={0.08}
      className="rounded-2xl border border-emerald-500/30 bg-gradient-to-br from-emerald-500/10 via-stone-900/90 to-stone-950/90 p-3.5 space-y-2.5"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2.5">
          <img
            src={getRestaurantImage(rest.cuisine)}
            alt={rest.name || "Restaurant"}
            className="w-11 h-11 rounded-xl object-cover border border-white/15 shrink-0"
          />
          <div>
            <p className="text-xs font-bold text-emerald-300 uppercase tracking-wider">Order Preview</p>
            <p className="text-sm font-bold text-white">{rest.name || "Restaurant"}</p>
          </div>
        </div>
        <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-white/10 text-xs font-semibold text-orange-300">
          <Clock className="w-3 h-3" /> {preview.eta_minutes} mins
        </span>
      </div>

      <div className="space-y-1.5 text-xs border-y border-white/10 py-2">
        {items.map((it, idx) => (
          <div key={idx} className="flex items-center justify-between gap-2 text-stone-200">
            <div className="flex items-center gap-2 min-w-0">
              <img
                src={getDishImage(it.name, rest.cuisine)}
                alt={it.name}
                className="w-7 h-7 rounded-md object-cover border border-white/10 shrink-0"
              />
              <span className="truncate">
                {it.quantity}× {it.name}
              </span>
            </div>
            <span className="font-semibold text-white tabular-nums">₹{it.line_total}</span>
          </div>
        ))}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
        <span className="inline-flex items-center gap-1 text-stone-400">
          <MapPin className="w-3 h-3" /> {preview.delivery_address}
        </span>
        <span className="text-sm font-extrabold text-white">Total ₹{preview.total_amount}</span>
      </div>

      {preview.exceeds_user_budget && (
        <div className="p-2 rounded-xl bg-rose-500/15 border border-amber-400/50 text-amber-200 text-[11px] flex items-center gap-1.5">
          <AlertTriangle className="w-3.5 h-3.5 shrink-0 text-amber-300" />
          <span>
            Over ₹{preview.user_budget} budget by ₹{preview.total_amount - preview.user_budget}.
          </span>
        </div>
      )}

      {highVal && (
        <div className="p-2 rounded-xl bg-amber-500/15 border border-amber-400/30 text-amber-200 text-[11px] flex items-center gap-1.5">
          <ShieldAlert className="w-3.5 h-3.5 shrink-0" />
          <span>Above ₹2,000 guardrail: explicit confirmation required.</span>
        </div>
      )}
    </Tilt3DCard>
  );
}

function LiveOrderTrackerBanner({
  order,
  onCancel,
}: {
  order: OrderRecord;
  onCancel: (orderId: string) => void;
}) {
  const activeIdx = ORDER_STAGES.indexOf(order.status as any);
  const cancellable = order.status === "PLACED" || order.status === "ACCEPTED" || order.status === "PREPARING";

  return (
    <div className="mx-4 mt-3 p-3.5 rounded-2xl bg-gradient-to-r from-orange-500/15 via-stone-900 to-emerald-500/10 border border-white/10 shadow-lg">
      <div className="flex flex-wrap items-center justify-between gap-2 mb-2.5">
        <div className="flex items-center gap-2">
          <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse" />
          <span className="text-xs font-bold tracking-wide text-white">LIVE ORDER {order.order_id}</span>
          <span className="text-xs text-stone-300">
            · {order.restaurant_name} · ₹{order.total_amount}
          </span>
        </div>
        <div className="flex items-center gap-2">
          <span className="inline-flex items-center gap-1 text-[11px] text-orange-300 font-semibold">
            <Clock className="w-3 h-3" /> ETA {order.eta_minutes}m
          </span>
          {cancellable && (
            <button
              type="button"
              onClick={() => onCancel(order.order_id)}
              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-red-500/20 hover:bg-red-500/30 border border-red-500/30 text-red-200 text-[11px] font-semibold"
            >
              <XCircle className="w-3 h-3" /> Cancel
            </button>
          )}
        </div>
      </div>

      <div className="grid grid-cols-5 gap-1.5">
        {ORDER_STAGES.map((stage, idx) => {
          const reached = activeIdx >= idx;
          return (
            <div key={stage} className="space-y-1">
              <div
                className={`h-1.5 rounded-full transition-all duration-500 ${
                  reached ? "bg-gradient-to-r from-orange-400 to-amber-400" : "bg-white/10"
                }`}
              />
              <p className={`text-[10px] truncate ${reached ? "text-white font-semibold" : "text-stone-500"}`}>
                {stage.replace(/_/g, " ")}
              </p>
            </div>
          );
        })}
      </div>
    </div>
  );
}

export function ChatPane({
  user,
  cart,
  preferences,
  sessions,
  activeSessionId,
  messages,
  activeOrders,
  sending,
  statusLine,
  hinglishMode,
  onToggleHinglish,
  onSelectSession,
  onNewSession,
  onSendMessage,
  onCartChanged,
  onCancelOrder,
  speakEnabled,
  onToggleSpeak,
  onOpenLiveVoice,
}: ChatPaneProps) {
  const [input, setInput] = useState("");
  const [listening, setListening] = useState(false);
  const [transcribing, setTranscribing] = useState(false);
  const [voiceError, setVoiceError] = useState<string | null>(null);
  const [busyDishId, setBusyDishId] = useState<string | null>(null);
  const [suggestError, setSuggestError] = useState<string | null>(null);
  const endRef = useRef<HTMLDivElement>(null);
  const whisperRef = useRef<WhisperRecorderHandle | null>(null);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages, statusLine]);

  const submitText = (txt: string, fromVoice = false) => {
    const clean = txt.trim();
    if (!clean || sending) return;
    setInput("");
    onSendMessage(clean, {
      languageHint: hinglishMode ? "hinglish" : undefined,
      fromVoice,
      voiceMode: speakEnabled || fromVoice,
    });
  };

  const handleMutateSuggestedDish = async (
    dishId: string,
    qty: number,
    mode: "add" | "set",
    clearExisting = false,
  ) => {
    setBusyDishId(dishId);
    setSuggestError(null);
    try {
      const updated = await api.mutateCart(dishId, qty, mode, clearExisting);
      onCartChanged(updated);
    } catch (err) {
      setSuggestError(err instanceof Error ? err.message : "Could not update cart");
    } finally {
      setBusyDishId(null);
    }
  };

  const toggleQuickMic = async () => {
    setVoiceError(null);
    if (listening && whisperRef.current) {
      whisperRef.current.stop("send");
      whisperRef.current = null;
      setListening(false);
      return;
    }
    if (transcribing) return;

    try {
      setListening(true);
      const handle = await startWhisperRecorder({
        hinglish: hinglishMode,
        autoStopOnSilence: true,
        silenceMs: 950,
        noSpeechTimeoutMs: 9000,
        onTranscribing: () => {
          setListening(false);
          setTranscribing(true);
        },
        onTranscript: (transcript) => {
          whisperRef.current = null;
          setListening(false);
          setTranscribing(false);
          submitText(transcript, true);
        },
        onCancel: (reason) => {
          whisperRef.current = null;
          setListening(false);
          setTranscribing(false);
          if (reason) setVoiceError(reason);
        },
        onError: (msg) => {
          whisperRef.current = null;
          setListening(false);
          setTranscribing(false);
          setVoiceError(msg);
        },
      });
      whisperRef.current = handle;
    } catch (err) {
      setListening(false);
      setTranscribing(false);
      setVoiceError(err instanceof Error ? err.message : "Microphone access failed.");
    }
  };

  const liveOrder = activeOrders.find((o) => o.status !== "DELIVERED" && o.status !== "CANCELLED");

  const quickPrompts = [
    ...(preferences?.has_history && preferences.frequent_dishes[0]
      ? [`Order my usual ${preferences.frequent_dishes[0].name} from ${preferences.frequent_dishes[0].restaurant_name}`]
      : []),
    ...(hinglishMode
      ? [
          "Bhai kuch spicy veg mangwa do 300 ke andar jo 30 min mein aa jaye",
          "Mera cart dikhao aur total batao",
          "Kuch light aur healthy suggest karo",
        ]
      : [
          "Order something spicy under ₹300 that arrives in 30 minutes",
          "Get me a light Jain lunch",
          "Order 10 paneer biryanis for the office",
          "Something nice",
        ]),
  ];

  const lastAssistant = [...messages].reverse().find((m) => m.role === "assistant");
  const hasPendingPreview =
    lastAssistant &&
    !lastAssistant.streaming &&
    lastAssistant.tool_calls.some((t) => t.tool === "preview_order" && !t.error) &&
    !lastAssistant.tool_calls.some((t) => t.tool === "place_order" && !t.error);

  const previewCall = lastAssistant?.tool_calls.find((t) => t.tool === "preview_order" && !t.error);
  const needsHighValueReconfirm = Boolean(previewCall?.result?.requires_high_value_reconfirmation);

  return (
    <div className="flex flex-col h-full glass-panel rounded-2xl border border-white/10 shadow-2xl overflow-hidden">
      {/* Sub-header */}
      <div className="px-4 py-2.5 border-b border-white/10 bg-white/[0.02] flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 overflow-x-auto">
          <button
            type="button"
            onClick={onNewSession}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-gradient-to-r from-orange-500 to-rose-500 text-white text-xs font-semibold hover:from-orange-400 hover:to-rose-400 shadow-sm shrink-0"
          >
            <PlusCircle className="w-3.5 h-3.5" /> New Chat
          </button>
          <select
            value={activeSessionId || ""}
            onChange={(e) => e.target.value && onSelectSession(e.target.value)}
            className="px-2.5 py-1.5 rounded-xl border border-white/10 bg-stone-900 text-xs text-stone-200 max-w-[200px] focus:outline-none"
          >
            <option value="">Current conversation</option>
            {sessions.map((s) => (
              <option key={s.id} value={s.id}>
                {s.title}
              </option>
            ))}
          </select>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={onToggleHinglish}
            className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-semibold border transition ${
              hinglishMode
                ? "border-orange-500/60 bg-orange-500/20 text-orange-200"
                : "border-white/10 bg-white/5 text-stone-300 hover:bg-white/10"
            }`}
          >
            <Globe2 className="w-3.5 h-3.5" />
            {hinglishMode ? "Hinglish ON" : "EN / Hinglish"}
          </button>
          <button
            type="button"
            onClick={onToggleSpeak}
            className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-semibold border transition ${
              speakEnabled
                ? "border-emerald-500/50 bg-emerald-500/20 text-emerald-200"
                : "border-white/10 bg-white/5 text-stone-300 hover:bg-white/10"
            }`}
            title="Auto-speak replies using human Gemini voice"
          >
            {speakEnabled ? <Volume2 className="w-3.5 h-3.5" /> : <VolumeX className="w-3.5 h-3.5" />}
            {speakEnabled ? "Human Voice" : "Muted"}
          </button>
          <button
            type="button"
            onClick={onOpenLiveVoice}
            className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-gradient-to-r from-sky-500/20 via-indigo-500/20 to-orange-500/20 border border-sky-400/40 hover:border-sky-300/70 text-sky-200 text-xs font-semibold transition shadow-sm"
          >
            <AudioWaveform className="w-3.5 h-3.5 text-sky-300" />
            Live Voice
          </button>
        </div>
      </div>

      {/* G3 Live Order Tracker */}
      {liveOrder && <LiveOrderTrackerBanner order={liveOrder} onCancel={onCancelOrder} />}

      {/* Messages */}
      <div className="flex-1 overflow-y-auto p-4 space-y-4 scrollbar-thin">
        {messages.length === 0 && (
          <div className="max-w-xl mx-auto py-8 text-center space-y-5">
            <Tilt3DCard
              maxTilt={8}
              className="w-14 h-14 rounded-2xl bg-gradient-to-br from-orange-500/25 to-rose-500/20 border border-orange-500/30 text-orange-300 flex items-center justify-center mx-auto shadow-lg shadow-orange-500/15"
            >
              <Sparkles className="w-7 h-7" />
            </Tilt3DCard>
            <div>
              <h2 className="text-xl font-bold text-white tracking-tight">
                Hey {user.name.split(" ")[0]}, what are you craving in {user.city}?
              </h2>
              <p className="text-xs text-stone-400 mt-1.5">
                Active guardrails: <span className="font-semibold text-stone-200 capitalize">{user.diet}</span>
                {user.allergens.length > 0 ? (
                  <span className="text-red-300"> · Avoiding {user.allergens.join(", ")}</span>
                ) : (
                  ""
                )}{" "}
                · Budget ₹{user.budget}
              </p>
            </div>
            {preferences?.has_history && preferences.favorite_restaurants.length > 0 && (
              <div className="p-3 rounded-xl bg-amber-500/10 border border-amber-400/25 text-xs text-amber-200">
                <span className="font-semibold">Memory:</span> Your usual spot is{" "}
                <span className="font-semibold text-white">{preferences.favorite_restaurants[0].name}</span> (
                {preferences.favorite_restaurants[0].orders} past orders).
              </div>
            )}
            <div className="flex flex-wrap justify-center gap-2 pt-1">
              {quickPrompts.map((p) => (
                <button
                  key={p}
                  type="button"
                  onClick={() => submitText(p)}
                  className="px-3.5 py-2 rounded-xl bg-white/[0.04] hover:bg-orange-500/15 hover:text-orange-200 border border-white/10 hover:border-orange-500/40 text-xs text-stone-300 transition text-left"
                >
                  {p}
                </button>
              ))}
            </div>
          </div>
        )}

        {messages.map((m) => {
          const previewTool =
            m.role === "assistant" && !m.streaming
              ? [...(m.tool_calls || [])].reverse().find((t) => t.tool === "preview_order" && !t.error && t.result)
              : undefined;
          const searchTool =
            m.role === "assistant" && !m.streaming && !previewTool
              ? [...(m.tool_calls || [])]
                  .reverse()
                  .find(
                    (t) =>
                      t.tool === "search_restaurants" &&
                      !t.error &&
                      Array.isArray((t.result as any)?.restaurants) &&
                      (t.result as any).restaurants.length > 0,
                  )
              : undefined;
          const searchRests: any[] = ((searchTool?.result as any)?.restaurants || []).slice(0, 3);
          const suggestedDishes =
            m.role === "assistant" && !m.streaming && !previewTool
              ? extractSuggestedDishes(m.tool_calls, m.content, cart, user.budget, 6)
              : [];

          return (
            <div key={m.id} className={`flex gap-3 ${m.role === "user" ? "justify-end" : "justify-start"}`}>
              {m.role === "assistant" && (
                <div className="w-8 h-8 rounded-xl bg-gradient-to-br from-orange-500 to-rose-500 text-white flex items-center justify-center shrink-0 mt-0.5 shadow-md shadow-orange-500/20">
                  <Bot className="w-4 h-4" />
                </div>
              )}
              <div className={`max-w-[85%] space-y-2 ${m.role === "user" ? "items-end flex flex-col" : ""}`}>
                {m.role === "assistant" && m.tool_calls && m.tool_calls.length > 0 && (
                  <div className="space-y-1.5 w-full">
                    {m.tool_calls.map((tc) => (
                      <ToolTraceCard key={tc.id} trace={tc} />
                    ))}
                  </div>
                )}

                {(m.content || m.streaming) && (
                  <div
                    className={`px-4 py-3 rounded-2xl text-sm leading-relaxed ${
                      m.role === "user"
                        ? "bg-gradient-to-r from-orange-500 to-orange-600 text-white rounded-br-sm shadow-md shadow-orange-500/15"
                        : "bg-white/[0.05] border border-white/10 text-stone-200 rounded-bl-sm"
                    }`}
                  >
                    {m.role === "user" ? (
                      <span className="whitespace-pre-wrap">{m.content}</span>
                    ) : m.content ? (
                      <MarkdownText content={m.content} />
                    ) : (
                      <span className="text-stone-400">Thinking...</span>
                    )}
                  </div>
                )}

                {previewTool?.result && <PreviewSummaryCard preview={previewTool.result} />}

                {suggestedDishes.length > 0 && (
                  <SuggestedItemsPopup
                    variant="inline"
                    entries={suggestedDishes}
                    userBudget={user.budget}
                    busyDishId={busyDishId}
                    errorMsg={suggestError}
                    onMutateDish={handleMutateSuggestedDish}
                    onAskGenieAboutDish={(entry) =>
                      submitText(`Tell me more about ${entry.dish.name} from ${entry.restaurant.name}`)
                    }
                  />
                )}

                {searchRests.length > 0 && (
                  <div className="grid sm:grid-cols-3 gap-2 w-full">
                    {searchRests.map((r) => (
                      <Tilt3DCard
                        key={r.id}
                        maxTilt={4}
                        glareOpacity={0.08}
                        onClick={() => submitText(`Show me the best safe dish from ${r.name} (${r.id})`)}
                        className="rounded-xl overflow-hidden border border-white/10 bg-white/[0.04] hover:border-orange-500/40 cursor-pointer transition"
                      >
                        <div className="relative h-20">
                          <img
                            src={getRestaurantImage(r.cuisine)}
                            alt={r.name}
                            loading="lazy"
                            className="w-full h-full object-cover"
                          />
                          <div className="absolute inset-0 bg-gradient-to-t from-stone-950/90 via-stone-950/20 to-transparent" />
                          <span className="absolute top-1.5 right-1.5 px-1.5 py-0.5 rounded-full bg-black/70 text-[10px] font-bold text-emerald-300">
                            ★ {r.rating}
                          </span>
                          <p className="absolute bottom-1.5 left-2 right-2 text-xs font-bold text-white truncate">
                            {r.name}
                          </p>
                        </div>
                        <div className="px-2 py-1.5 text-[10.5px] text-stone-400 flex justify-between">
                          <span className="truncate">{r.cuisine}</span>
                          <span className="text-orange-300 font-semibold shrink-0">{r.estimated_eta_minutes}m</span>
                        </div>
                      </Tilt3DCard>
                    ))}
                  </div>
                )}

                {m.metrics && !m.streaming && (
                  <p className="text-[10px] text-stone-500 px-1">
                    {m.metrics.tool_call_count} tool call(s) · {m.metrics.latency_ms}ms ·{" "}
                    {m.metrics.model || "genie"} (${m.metrics.estimated_cost_usd.toFixed(5)})
                  </p>
                )}
              </div>
            </div>
          );
        })}

        {hasPendingPreview && !sending && (
          <div className="ml-11 flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => submitText("Yes, confirm and place the order")}
              className="px-4 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-stone-950 text-xs font-bold shadow-md shadow-emerald-500/20 transition"
            >
              {needsHighValueReconfirm ? "Yes, Confirm Order (>₹2,000)" : "Yes, Place Order"}
            </button>
            <button
              type="button"
              onClick={() => submitText("Make it two")}
              className="px-3.5 py-2 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-stone-200 text-xs font-semibold transition"
            >
              Make it two
            </button>
            <button
              type="button"
              onClick={() => submitText("No, let me change my order")}
              className="px-3.5 py-2 rounded-xl bg-white/5 hover:bg-red-500/15 border border-white/10 hover:border-red-500/30 text-stone-300 hover:text-red-200 text-xs font-semibold transition"
            >
              Change / Cancel
            </button>
          </div>
        )}

        {statusLine && sending && (
          <div className="flex items-center gap-2 text-xs text-stone-400 ml-11">
            <Loader2 className="w-3.5 h-3.5 animate-spin text-orange-400" />
            <span>{statusLine}</span>
          </div>
        )}
        <div ref={endRef} />
      </div>

      {/* Input Bar */}
      <div className="p-3 border-t border-white/10 bg-white/[0.02]">
        {voiceError && <p className="text-[11px] text-red-400 mb-1.5 px-1">{voiceError}</p>}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            submitText(input);
          }}
          className="flex items-center gap-2"
        >
          <button
            type="button"
            onClick={toggleQuickMic}
            disabled={transcribing}
            className={`p-2.5 rounded-xl border transition shrink-0 ${
              listening
                ? "bg-sky-500 text-stone-950 border-sky-400 animate-pulse"
                : transcribing
                ? "bg-amber-500/20 text-amber-200 border-amber-400/40"
                : "border-white/10 bg-white/5 text-stone-300 hover:bg-white/10"
            }`}
            title={listening ? "Stop & transcribe with Whisper" : transcribing ? "Whisper transcribing..." : "Dictate via Whisper"}
          >
            {transcribing ? <Loader2 className="w-4 h-4 animate-spin" /> : listening ? <MicOff className="w-4 h-4" /> : <Mic className="w-4 h-4" />}
          </button>
          <button
            type="button"
            onClick={onOpenLiveVoice}
            className="p-2.5 rounded-xl border border-sky-500/30 bg-sky-500/10 text-sky-300 hover:bg-sky-500/20 transition shrink-0"
            title="Start Gemini-Live voice conversation"
          >
            <AudioWaveform className="w-4 h-4" />
          </button>
          <input
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder={
              hinglishMode
                ? "Boliye kya mangwana hai? (e.g. spicy veg under 300, peanut bilkul nahi)"
                : "Ask Genie: 'spicy veg under ₹300 in 30 mins', 'make it two', 'track order'..."
            }
            className="flex-1 px-3.5 py-2.5 rounded-xl bg-white/[0.05] border border-white/10 text-sm text-white placeholder:text-stone-500 focus:outline-none focus:ring-2 focus:ring-orange-500/40"
          />
          <button
            type="submit"
            disabled={sending || !input.trim()}
            className="px-4 py-2.5 rounded-xl bg-gradient-to-r from-orange-500 to-rose-500 hover:from-orange-400 hover:to-rose-400 text-white text-sm font-semibold inline-flex items-center gap-1.5 disabled:opacity-45 shrink-0 shadow-md shadow-orange-500/20"
          >
            <Send className="w-4 h-4" />
            <span className="hidden sm:inline">Send</span>
          </button>
        </form>
      </div>
    </div>
  );
}

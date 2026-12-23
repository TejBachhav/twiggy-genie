import { useEffect, useRef, useState } from "react";
import { AlertTriangle, Check, Globe2, Mic, MicOff, Pause, Sparkles, Volume2, Wrench, X } from "lucide-react";
import { api } from "../api";
import { extractSuggestedDishes } from "../suggestions";
import {
  speakWithHumanVoice,
  startWhisperRecorder,
  stopHumanVoice,
  type VoicePersona,
  type WhisperRecorderHandle,
} from "../voice";
import type { CartState, ToolCallTrace } from "../types";
import { SuggestedItemsPopup } from "./SuggestedItemsPopup";

export type LiveVoicePhase = "idle" | "listening" | "thinking" | "speaking";

interface GeminiLiveOverlayProps {
  open: boolean;
  userBudget: number;
  hinglishMode: boolean;
  onToggleHinglish: () => void;
  cart: CartState | null;
  onCartChanged: (cart: CartState) => void;
  activeTools: ToolCallTrace[];
  latestReply: string;
  isProcessingTurn: boolean;
  hasPendingPreview: boolean;
  needsHighValueReconfirm: boolean;
  onSendTurn: (text: string) => Promise<{ reply: string; voiceSummary?: string; voiceTtsText?: string }>;
  onClose: () => void;
}

function condenseForCaption(raw: string): string {
  const cleaned = (raw || "")
    .replace(/\*\*([^*]+)\*\*/g, "$1")
    .replace(/\*([^*]+)\*/g, "$1")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/\([RD]\d{3,4}\)/g, "")
    .replace(/\s+/g, " ")
    .trim();
  if (!cleaned) return "Listening — tell me what you feel like eating.";
  if (cleaned.length <= 135) return cleaned;
  const sentences = cleaned.split(/(?<=[.!?])\s+/).filter(Boolean);
  if (sentences.length >= 2 && sentences[sentences.length - 1].includes("?")) {
    const picked = `${sentences[0].replace(/^Here (?:are|is) [^:]+:\s*/i, "")} ${sentences[sentences.length - 1]}`.trim();
    if (picked.length <= 155) return picked;
  }
  return cleaned.slice(0, 132).trimEnd() + "...";
}

const PERSONAS: Array<{ id: VoicePersona; label: string }> = [
  { id: "Zephyr", label: "Zephyr · Natural" },
  { id: "Aoede", label: "Aoede · Warm" },
  { id: "Puck", label: "Puck · Friendly" },
  { id: "Charon", label: "Charon · Calm" },
];

export function GeminiLiveOverlay({
  open,
  userBudget,
  hinglishMode,
  onToggleHinglish,
  cart,
  onCartChanged,
  activeTools,
  latestReply,
  isProcessingTurn,
  hasPendingPreview,
  needsHighValueReconfirm,
  onSendTurn,
  onClose,
}: GeminiLiveOverlayProps) {
  const [phase, setPhase] = useState<LiveVoicePhase>("idle");
  const [persona, setPersona] = useState<VoicePersona>("Zephyr");
  const [autoListen, setAutoListen] = useState(true);
  const [liveTranscript, setLiveTranscript] = useState("");
  const [captionText, setCaptionText] = useState("Tell me what you're craving, or try Hinglish!");
  const [micError, setMicError] = useState<string | null>(null);
  const [busyDishId, setBusyDishId] = useState<string | null>(null);
  const [suggestError, setSuggestError] = useState<string | null>(null);
  const [transcribing, setTranscribing] = useState(false);

  const canvasRef = useRef<HTMLCanvasElement>(null);
  const whisperHandleRef = useRef<WhisperRecorderHandle | null>(null);
  const micAnalyserRef = useRef<AnalyserNode | null>(null);
  const ttsAnalyserRef = useRef<AnalyserNode | null>(null);
  const phaseRef = useRef<LiveVoicePhase>("idle");
  const autoListenRef = useRef(autoListen);
  const hinglishRef = useRef(hinglishMode);
  const onSendTurnRef = useRef(onSendTurn);
  const mountedRef = useRef(true);

  useEffect(() => {
    phaseRef.current = phase;
  }, [phase]);

  useEffect(() => {
    autoListenRef.current = autoListen;
  }, [autoListen]);

  useEffect(() => {
    hinglishRef.current = hinglishMode;
  }, [hinglishMode]);

  useEffect(() => {
    onSendTurnRef.current = onSendTurn;
  }, [onSendTurn]);

  const stopMicHardware = () => {
    if (whisperHandleRef.current) {
      whisperHandleRef.current.stop("discard");
      whisperHandleRef.current = null;
    }
    micAnalyserRef.current = null;
    setTranscribing(false);
  };

  const cleanupAll = () => {
    stopMicHardware();
    stopHumanVoice();
    ttsAnalyserRef.current = null;
    setPhase("idle");
  };

  const runTurnAndSpeak = async (spokenText: string) => {
    const clean = spokenText.trim();
    if (!clean) return;
    stopMicHardware();
    setLiveTranscript(clean);
    setPhase("thinking");
    setCaptionText(clean);

    try {
      const useHinglish = hinglishRef.current;
      const turn = await onSendTurnRef.current(clean);
      if (!mountedRef.current || !open) return;
      const speechInput = (turn.voiceSummary || turn.reply || "").trim();
      setCaptionText(turn.voiceSummary || condenseForCaption(turn.reply));
      setLiveTranscript("");
      await speakWithHumanVoice(speechInput, {
        voice: persona,
        hinglish: useHinglish,
        ttsText: turn.voiceTtsText,
        userPrompt: clean,
        skipSummarize: Boolean(turn.voiceSummary),
        onSpokenText: (spoken) => {
          if (mountedRef.current && spoken) setCaptionText(spoken);
        },
        onAnalyserReady: (analyser) => {
          ttsAnalyserRef.current = analyser;
        },
        onStart: () => {
          if (mountedRef.current) setPhase("speaking");
        },
        onEnd: () => {
          ttsAnalyserRef.current = null;
          if (!mountedRef.current) return;
          if (autoListenRef.current) {
            startListening();
          } else {
            setPhase("idle");
          }
        },
      });
    } catch (err) {
      setMicError(err instanceof Error ? err.message : "Voice turn failed");
      setPhase("idle");
    }
  };

  const startListening = async () => {
    if (!open) return;
    stopHumanVoice();
    stopMicHardware();
    setMicError(null);
    setLiveTranscript("");
    setTranscribing(false);

    try {
      setPhase("listening");
      const handle = await startWhisperRecorder({
        hinglish: hinglishMode,
        autoStopOnSilence: true,
        silenceMs: 850,
        noSpeechTimeoutMs: 9000,
        onAnalyserReady: (analyser) => {
          micAnalyserRef.current = analyser;
        },
        onTranscribing: () => {
          if (!mountedRef.current) return;
          micAnalyserRef.current = null;
          setTranscribing(true);
          setPhase("thinking");
        },
        onTranscript: (text) => {
          whisperHandleRef.current = null;
          setTranscribing(false);
          if (mountedRef.current && open) {
            runTurnAndSpeak(text);
          }
        },
        onCancel: (reason) => {
          whisperHandleRef.current = null;
          micAnalyserRef.current = null;
          setTranscribing(false);
          if (mountedRef.current) {
            if (reason) setMicError(reason);
            setPhase("idle");
          }
        },
        onError: (msg) => {
          whisperHandleRef.current = null;
          micAnalyserRef.current = null;
          setTranscribing(false);
          if (mountedRef.current) {
            setMicError(msg);
            setPhase("idle");
          }
        },
      });
      whisperHandleRef.current = handle;
    } catch (err) {
      setMicError(err instanceof Error ? err.message : "Microphone permission denied.");
      setPhase("idle");
    }
  };

  useEffect(() => {
    mountedRef.current = true;
    if (open) {
      setCaptionText(condenseForCaption(latestReply));
      startListening();
    } else {
      cleanupAll();
    }
    return () => {
      mountedRef.current = false;
      cleanupAll();
    };
  }, [open]);

  // 60fps Gemini-Live style fluid harmonic sphere animation
  useEffect(() => {
    if (!open) return;
    let rafId = 0;
    const freqBuf = new Uint8Array(128);
    let smoothEnergy = 0.08;

    const renderFrame = (timeMs: number) => {
      const canvas = canvasRef.current;
      if (canvas) {
        const ctx = canvas.getContext("2d");
        if (ctx) {
          const w = canvas.width;
          const h = canvas.height;
          const cx = w / 2;
          const cy = h / 2;
          const t = timeMs * 0.0018;
          const currentPhase = phaseRef.current;

          let rawLevel = 0;
          const analyser =
            currentPhase === "speaking"
              ? ttsAnalyserRef.current
              : currentPhase === "listening"
              ? micAnalyserRef.current
              : null;

          if (analyser) {
            analyser.getByteFrequencyData(freqBuf);
            let sum = 0;
            const len = Math.min(48, freqBuf.length);
            for (let i = 0; i < len; i++) sum += freqBuf[i];
            rawLevel = sum / (len * 255);
          } else if (currentPhase === "thinking") {
            rawLevel = 0.25 + 0.12 * Math.sin(t * 3.5);
          } else if (currentPhase === "listening") {
            rawLevel = 0.16 + 0.08 * Math.sin(t * 2.4);
          } else if (currentPhase === "speaking") {
            rawLevel = 0.35 + 0.15 * Math.sin(t * 5);
          } else {
            rawLevel = 0.05;
          }

          smoothEnergy += (rawLevel - smoothEnergy) * 0.18;
          ctx.clearRect(0, 0, w, h);

          // Color palette per phase (Gemini Live aesthetic)
          let c1 = "rgba(249, 115, 22, 0.85)";
          let c2 = "rgba(251, 146, 60, 0.45)";
          let c3 = "rgba(168, 85, 247, 0.25)";
          if (currentPhase === "listening") {
            c1 = "rgba(56, 189, 248, 0.9)";
            c2 = "rgba(99, 102, 241, 0.55)";
            c3 = "rgba(14, 165, 233, 0.3)";
          } else if (currentPhase === "thinking") {
            c1 = "rgba(168, 85, 247, 0.9)";
            c2 = "rgba(249, 115, 22, 0.55)";
            c3 = "rgba(59, 130, 246, 0.35)";
          } else if (currentPhase === "speaking") {
            c1 = "rgba(251, 146, 60, 0.95)";
            c2 = "rgba(244, 63, 94, 0.55)";
            c3 = "rgba(250, 204, 21, 0.35)";
          }

          // Outer ambient halo
          const haloRadius = 115 + smoothEnergy * 85;
          const halo = ctx.createRadialGradient(cx, cy, 24, cx, cy, haloRadius);
          halo.addColorStop(0, c1);
          halo.addColorStop(0.45, c2);
          halo.addColorStop(0.75, c3);
          halo.addColorStop(1, "rgba(0,0,0,0)");
          ctx.fillStyle = halo;
          ctx.beginPath();
          ctx.arc(cx, cy, haloRadius, 0, Math.PI * 2);
          ctx.fill();

          // Concentric reactive wave rings
          const ringCount = 3;
          for (let rIdx = 0; rIdx < ringCount; rIdx++) {
            const baseR = 68 + rIdx * 20 + smoothEnergy * (22 + rIdx * 10);
            ctx.beginPath();
            const steps = 96;
            for (let i = 0; i <= steps; i++) {
              const angle = (i / steps) * Math.PI * 2;
              const freqIdx = (i * 2 + rIdx * 7) % 48;
              const bandBoost = analyser ? (freqBuf[freqIdx] / 255) * 18 : 0;
              const wave =
                Math.sin(angle * (3 + rIdx) + t * (1.8 + rIdx * 0.4)) * (5 + smoothEnergy * 14) +
                Math.cos(angle * (5 - rIdx) - t * 2.2) * (3 + smoothEnergy * 10) +
                bandBoost;
              const rr = baseR + wave;
              const x = cx + Math.cos(angle) * rr;
              const y = cy + Math.sin(angle) * rr;
              if (i === 0) ctx.moveTo(x, y);
              else ctx.lineTo(x, y);
            }
            ctx.closePath();
            ctx.strokeStyle = rIdx === 0 ? c1 : rIdx === 1 ? c2 : c3;
            ctx.lineWidth = rIdx === 0 ? 2.5 : 1.5;
            ctx.stroke();
          }

          // Inner liquid orb core
          const coreR = 54 + smoothEnergy * 18;
          ctx.beginPath();
          for (let i = 0; i <= 72; i++) {
            const a = (i / 72) * Math.PI * 2;
            const morph =
              Math.sin(a * 3 + t * 2.3) * (4 + smoothEnergy * 8) +
              Math.cos(a * 4 - t * 1.9) * (3 + smoothEnergy * 6);
            const rr = coreR + morph;
            const x = cx + Math.cos(a) * rr;
            const y = cy + Math.sin(a) * rr;
            if (i === 0) ctx.moveTo(x, y);
            else ctx.lineTo(x, y);
          }
          ctx.closePath();
          const coreGrad = ctx.createRadialGradient(cx - 16, cy - 18, 6, cx, cy, coreR + 14);
          coreGrad.addColorStop(0, "rgba(255, 255, 255, 0.92)");
          coreGrad.addColorStop(0.35, c1);
          coreGrad.addColorStop(1, c2);
          ctx.fillStyle = coreGrad;
          ctx.fill();
        }
      }
      rafId = requestAnimationFrame(renderFrame);
    };

    rafId = requestAnimationFrame(renderFrame);
    return () => cancelAnimationFrame(rafId);
  }, [open]);

  if (!open) return null;

  const handleOrbTap = () => {
    if (phase === "speaking") {
      stopHumanVoice();
      startListening();
    } else if (phase === "listening") {
      if (whisperHandleRef.current) {
        whisperHandleRef.current.stop("send");
        whisperHandleRef.current = null;
      } else {
        setPhase("idle");
      }
    } else if (phase === "idle" && !transcribing) {
      startListening();
    }
  };

  const statusLabel = transcribing
    ? "Whisper is transcribing..."
    : phase === "listening"
    ? hinglishMode
      ? "Listening via Whisper (Hinglish) — tap orb to send"
      : "Listening via Whisper — tap orb to send"
    : phase === "thinking" || isProcessingTurn
    ? "Genie is checking kitchens..."
    : phase === "speaking"
    ? "Genie is speaking (tap orb to interrupt)"
    : "Tap orb to speak";

  const suggestedDishes = extractSuggestedDishes(activeTools, latestReply, cart, userBudget, 6);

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

  return (
    <div className="fixed inset-0 z-50 bg-[#070606]/95 backdrop-blur-2xl flex flex-col justify-between p-4 sm:p-6 text-stone-100 overflow-y-auto">
      {/* Top Bar */}
      <div className="max-w-4xl w-full mx-auto flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <div className="w-8 h-8 rounded-xl bg-gradient-to-br from-orange-500 to-rose-500 flex items-center justify-center shadow-lg shadow-orange-500/25">
            <Sparkles className="w-4 h-4 text-white" />
          </div>
          <div>
            <p className="text-sm font-bold tracking-tight text-white">Genie Live Voice</p>
            <p className="text-[11px] text-stone-400">Natural human voice · Person-to-person food ordering</p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            value={persona}
            onChange={(e) => setPersona(e.target.value as VoicePersona)}
            className="px-3 py-1.5 rounded-full bg-white/5 border border-white/10 text-xs text-stone-200 focus:outline-none"
          >
            {PERSONAS.map((p) => (
              <option key={p.id} value={p.id} className="bg-stone-900">
                {p.label}
              </option>
            ))}
          </select>

          <button
            type="button"
            onClick={onToggleHinglish}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-semibold border transition ${
              hinglishMode
                ? "border-orange-500/60 bg-orange-500/20 text-orange-200"
                : "border-white/10 bg-white/5 text-stone-300 hover:bg-white/10"
            }`}
          >
            <Globe2 className="w-3.5 h-3.5" />
            {hinglishMode ? "Hinglish ON" : "EN-IN"}
          </button>

          <button
            type="button"
            onClick={() => setAutoListen((v) => !v)}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-semibold border transition ${
              autoListen
                ? "border-emerald-500/50 bg-emerald-500/15 text-emerald-200"
                : "border-white/10 bg-white/5 text-stone-400"
            }`}
          >
            {autoListen ? "Auto-listen ON" : "Auto-listen OFF"}
          </button>

          <button
            type="button"
            onClick={() => {
              cleanupAll();
              onClose();
            }}
            className="p-2 rounded-full bg-white/10 hover:bg-white/20 text-stone-200 transition"
            title="Return to chat"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Center Interactive Harmonic Orb */}
      <div className="flex-1 flex flex-col items-center justify-center max-w-4xl w-full mx-auto text-center space-y-4 my-2">
        <button
          type="button"
          onClick={handleOrbTap}
          className="relative group focus:outline-none cursor-pointer"
          aria-label={statusLabel}
        >
          <canvas
            ref={canvasRef}
            width={340}
            height={340}
            className="w-[200px] h-[200px] sm:w-[250px] sm:h-[250px] transition-transform duration-300 group-hover:scale-[1.03] group-active:scale-95"
          />
          <span className="sr-only">{statusLabel}</span>
        </button>

        <div className="space-y-1.5">
          <p className="text-xs font-semibold uppercase tracking-[0.2em] text-stone-400">{statusLabel}</p>

          {activeTools.length > 0 && (phase === "thinking" || isProcessingTurn) && (
            <div className="flex flex-wrap justify-center gap-1.5">
              {activeTools.slice(-3).map((tc) => (
                <span
                  key={tc.id}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-white/5 border border-white/10 text-[11px] font-mono text-orange-300"
                >
                  <Wrench className="w-3 h-3" />
                  {tc.tool}
                </span>
              ))}
            </div>
          )}

          {liveTranscript ? (
            <p className="text-lg sm:text-xl font-medium text-sky-200 max-w-xl mx-auto leading-snug">
              “{liveTranscript}”
            </p>
          ) : (
            <p className="text-base sm:text-lg font-medium text-stone-100 max-w-xl mx-auto leading-snug line-clamp-3">
              {captionText}
            </p>
          )}

          {micError && <p className="text-xs text-red-400">{micError}</p>}
        </div>

        {/* Dynamic Pop-up for Suggested Items with Over-Budget Highlights */}
        {!isProcessingTurn && suggestedDishes.length > 0 && (
          <SuggestedItemsPopup
            key={suggestedDishes.map((e) => e.dish.id).join(",")}
            variant="popup"
            entries={suggestedDishes}
            userBudget={userBudget}
            busyDishId={busyDishId}
            errorMsg={suggestError}
            onMutateDish={handleMutateSuggestedDish}
          />
        )}

        {/* Floating Live Cart / Over-Budget / Confirmation Pill inside Voice Mode */}
        {cart && !cart.empty && (
          <div
            className={`w-full max-w-md p-3.5 rounded-2xl border backdrop-blur-md text-left space-y-2.5 transition ${
              cart.exceeds_user_budget
                ? "bg-gradient-to-br from-rose-500/15 via-amber-500/10 to-stone-950/90 border-amber-400/70 shadow-lg shadow-amber-500/15"
                : "bg-white/5 border-white/10"
            }`}
          >
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="flex items-center gap-2">
                <span className="font-semibold text-white">{cart.restaurant?.name}</span>
                {cart.exceeds_user_budget && (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-rose-500/25 border border-amber-400/50 text-amber-200 text-[10px] font-bold">
                    <AlertTriangle className="w-2.5 h-2.5 text-amber-300" />
                    Over Budget (+₹{cart.total_amount - userBudget})
                  </span>
                )}
              </div>
              <span className={`font-bold ${cart.exceeds_user_budget ? "text-amber-300" : "text-orange-300"}`}>
                ₹{cart.total_amount} · ~{cart.eta_minutes}m
              </span>
            </div>
            <p className="text-xs text-stone-300 truncate">
              {cart.items.map((i) => `${i.quantity}× ${i.name}`).join(", ")}
            </p>
            {userBudget > 0 && (
              <div className="space-y-1">
                <div className="h-1.5 rounded-full bg-white/10 overflow-hidden">
                  <div
                    className={`h-full rounded-full transition-all duration-300 ${
                      cart.exceeds_user_budget ? "bg-gradient-to-r from-amber-400 to-rose-500" : "bg-emerald-400"
                    }`}
                    style={{ width: `${Math.min(100, Math.round((cart.total_amount / userBudget) * 100))}%` }}
                  />
                </div>
                {cart.exceeds_user_budget && phase !== "thinking" && (
                  <div className="flex items-center justify-between gap-2 text-[10.5px] text-amber-200/90 pt-0.5">
                    <span>
                      ₹{cart.total_amount} / ₹{userBudget} budget
                    </span>
                    <button
                      type="button"
                      onClick={() => runTurnAndSpeak(`Trim or swap my cart so it fits under ₹${userBudget}`)}
                      className="px-2 py-0.5 rounded-md bg-amber-500/25 hover:bg-amber-500/40 border border-amber-400/50 text-amber-100 font-semibold transition"
                    >
                      Fit under ₹{userBudget}
                    </button>
                  </div>
                )}
              </div>
            )}
            {hasPendingPreview && phase !== "thinking" && (
              <div className="flex gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => runTurnAndSpeak("Yes, confirm and place the order")}
                  className="flex-1 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-600 text-stone-950 font-bold text-xs inline-flex items-center justify-center gap-1.5"
                >
                  <Check className="w-3.5 h-3.5" />
                  {needsHighValueReconfirm ? "Confirm >₹2,000" : "Yes, Place Order"}
                </button>
                <button
                  type="button"
                  onClick={() => runTurnAndSpeak("Make it two")}
                  className="px-3 py-2 rounded-xl bg-white/10 hover:bg-white/15 text-xs font-semibold text-stone-200"
                >
                  Make it two
                </button>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Bottom Controls */}
      <div className="max-w-md w-full mx-auto flex items-center justify-center gap-4">
        <button
          type="button"
          onClick={() => {
            if (phase === "listening") {
              stopMicHardware();
              setPhase("idle");
            } else {
              startListening();
            }
          }}
          className={`w-14 h-14 rounded-full flex items-center justify-center transition shadow-xl ${
            phase === "listening"
              ? "bg-sky-500 text-stone-950 shadow-sky-500/30"
              : "bg-white/10 hover:bg-white/20 text-white"
          }`}
          title={phase === "listening" ? "Pause mic" : "Start speaking"}
        >
          {phase === "listening" ? <Mic className="w-6 h-6" /> : <MicOff className="w-6 h-6" />}
        </button>

        {phase === "speaking" && (
          <button
            type="button"
            onClick={() => {
              stopHumanVoice();
              setPhase("idle");
            }}
            className="w-12 h-12 rounded-full bg-orange-500/20 border border-orange-400/40 text-orange-200 flex items-center justify-center hover:bg-orange-500/30"
            title="Stop speaking"
          >
            <Pause className="w-5 h-5" />
          </button>
        )}

        <button
          type="button"
          onClick={() => {
            cleanupAll();
            onClose();
          }}
          className="px-5 py-3 rounded-full bg-white/10 hover:bg-white/15 text-xs font-semibold text-stone-200 inline-flex items-center gap-2"
        >
          <Volume2 className="w-4 h-4 text-orange-400" />
          Back to Chat
        </button>
      </div>
    </div>
  );
}

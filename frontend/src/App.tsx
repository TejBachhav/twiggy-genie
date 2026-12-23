import { useCallback, useEffect, useState } from "react";
import { ChefHat, LogOut, Settings2, Terminal, Users } from "lucide-react";
import { api, getStoredToken, setStoredToken, streamChatMessage, subscribeOrderStream } from "./api";
import { AuthScreen } from "./components/AuthScreen";
import { ChatPane } from "./components/ChatPane";
import { CursorAura } from "./components/CursorAura";
import { GeminiLiveOverlay } from "./components/GeminiLiveOverlay";
import { GroupOrderPage } from "./components/GroupOrderPage";
import { LiveCartPanel } from "./components/LiveCartPanel";
import { McpModal } from "./components/McpModal";
import { ProfileModal } from "./components/ProfileModal";
import { speakWithHumanVoice, stopHumanVoice } from "./voice";
import type {
  CartState,
  ChatMessage,
  ChatSessionSummary,
  OrderRecord,
  PreferenceMemory,
  ToolCallTrace,
  UserProfile,
} from "./types";

function parseGroupRoute(): string | null {
  const m = window.location.pathname.match(/^\/group\/([A-Za-z0-9-]+)$/);
  return m ? m[1] : null;
}

export function App() {
  const [token, setToken] = useState<string | null>(() => getStoredToken());
  const [user, setUser] = useState<UserProfile | null>(null);
  const [preferences, setPreferences] = useState<PreferenceMemory | null>(null);
  const [cart, setCart] = useState<CartState | null>(null);
  const [orders, setOrders] = useState<OrderRecord[]>([]);
  const [sessions, setSessions] = useState<ChatSessionSummary[]>([]);
  const [activeSessionId, setActiveSessionId] = useState<string | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [sending, setSending] = useState(false);
  const [statusLine, setStatusLine] = useState<string | null>(null);
  const [showProfileModal, setShowProfileModal] = useState(false);
  const [showMcpModal, setShowMcpModal] = useState(false);
  const [speakEnabled, setSpeakEnabled] = useState(false);
  const [hinglishMode, setHinglishMode] = useState(false);
  const [liveVoiceOpen, setLiveVoiceOpen] = useState(false);
  const [groupRoute, setGroupRoute] = useState<string | null>(() => parseGroupRoute());
  const [booting, setBooting] = useState(Boolean(getStoredToken()));

  const refreshCoreState = useCallback(async () => {
    try {
      const [me, c, o, s] = await Promise.all([
        api.getMe(),
        api.getCart(),
        api.getOrders(),
        api.listChatSessions(),
      ]);
      setUser(me.user);
      setPreferences(me.preferences);
      setCart(c);
      setOrders(o.orders || []);
      setSessions(s.sessions || []);
    } catch {
      setStoredToken(null);
      setToken(null);
      setUser(null);
    } finally {
      setBooting(false);
    }
  }, []);

  useEffect(() => {
    if (token) {
      refreshCoreState();
    } else {
      setBooting(false);
    }
  }, [token, refreshCoreState]);

  useEffect(() => {
    if (!token || !user) return;
    const unsub = subscribeOrderStream(
      token,
      (snapshot) => setOrders(snapshot),
      (updatedOrder) => {
        setOrders((prev) => {
          const exists = prev.some((o) => o.order_id === updatedOrder.order_id);
          if (!exists) return [updatedOrder, ...prev];
          return prev.map((o) => (o.order_id === updatedOrder.order_id ? updatedOrder : o));
        });
      },
    );
    return unsub;
  }, [token, user?.id]);

  const handleAuthenticated = (newToken: string, profile: UserProfile) => {
    setStoredToken(newToken);
    setToken(newToken);
    setUser(profile);
    setMessages([]);
    setActiveSessionId(null);
  };

  const handleLogout = () => {
    stopHumanVoice();
    setStoredToken(null);
    setToken(null);
    setUser(null);
    setCart(null);
    setOrders([]);
    setMessages([]);
    setActiveSessionId(null);
    setLiveVoiceOpen(false);
  };

  const handleSelectSession = async (sessionId: string) => {
    try {
      const res = await api.getChatSession(sessionId);
      setActiveSessionId(res.id);
      setMessages(res.messages);
    } catch {
      // ignore
    }
  };

  const handleNewSession = () => {
    stopHumanVoice();
    setActiveSessionId(null);
    setMessages([]);
  };

  const handleSendMessage = async (
    text: string,
    opts?: { languageHint?: string; fromVoice?: boolean; skipAutoSpeak?: boolean; voiceMode?: boolean },
  ): Promise<{ reply: string; voiceSummary?: string; voiceTtsText?: string }> => {
    const userMsg: ChatMessage = {
      id: `u-${Date.now()}`,
      role: "user",
      content: text,
      tool_calls: [],
    };
    const assistantId = `a-${Date.now()}`;
    const placeholder: ChatMessage = {
      id: assistantId,
      role: "assistant",
      content: "",
      tool_calls: [],
      streaming: true,
    };
    setMessages((prev) => [...prev, userMsg, placeholder]);
    setSending(true);
    setStatusLine("Connecting to Twiggy Genie...");
    let finalReply = "";
    let finalVoiceSummary: string | undefined;
    let finalVoiceTtsText: string | undefined;
    let spokenStartedForTurn = false;

    try {
      await streamChatMessage(
        {
          message: text,
          session_id: activeSessionId,
          language_hint: opts?.languageHint || (hinglishMode ? "hinglish" : undefined),
          voice_mode: Boolean(opts?.voiceMode || speakEnabled || opts?.fromVoice),
        },
        {
          onStatus: (d) => {
            if (d.session_id) setActiveSessionId(d.session_id);
            setStatusLine(d.text);
          },
          onToolStart: (d) => {
            setStatusLine(`Calling ${d.tool}...`);
            const running: ToolCallTrace = { id: d.id, tool: d.tool, args: d.args, status: "running" };
            setMessages((prev) =>
              prev.map((m) => (m.id === assistantId ? { ...m, tool_calls: [...m.tool_calls, running] } : m)),
            );
          },
          onToolResult: (d) => {
            setMessages((prev) =>
              prev.map((m) =>
                m.id === assistantId
                  ? {
                      ...m,
                      tool_calls: m.tool_calls.map((tc) =>
                        tc.id === d.id
                          ? {
                              ...tc,
                              result: d.result,
                              error: d.error,
                              duration_ms: d.duration_ms,
                              status: d.error ? "error" : "done",
                            }
                          : tc,
                      ),
                    }
                  : m,
              ),
            );
          },
          onCartUpdated: (updatedCart) => {
            setCart(updatedCart);
          },
          onVoiceRecap: (recap) => {
            finalVoiceSummary = recap.voice_summary || undefined;
            finalVoiceTtsText = recap.voice_tts_text || undefined;
            if (!opts?.skipAutoSpeak && (speakEnabled || opts?.fromVoice) && finalVoiceSummary) {
              spokenStartedForTurn = true;
              speakWithHumanVoice(finalVoiceSummary, {
                voice: "Zephyr",
                hinglish: hinglishMode,
                ttsText: finalVoiceTtsText,
                userPrompt: text,
                skipSummarize: true,
              });
            }
          },
          onToken: (delta) => {
            setMessages((prev) =>
              prev.map((m) => (m.id === assistantId ? { ...m, content: m.content + delta } : m)),
            );
          },
          onDone: (payload) => {
            finalReply = payload.reply;
            finalVoiceSummary = payload.voice_summary || undefined;
            finalVoiceTtsText = payload.voice_tts_text || undefined;
            setActiveSessionId(payload.session_id);
            setCart(payload.cart);
            setMessages((prev) =>
              prev.map((m) =>
                m.id === assistantId
                  ? {
                      ...m,
                      content: payload.reply,
                      streaming: false,
                      metrics: payload.metrics,
                    }
                  : m,
              ),
            );
            api.listChatSessions().then((s) => setSessions(s.sessions || [])).catch(() => {});
            api.getOrders().then((o) => setOrders(o.orders || [])).catch(() => {});
            if (!spokenStartedForTurn && !opts?.skipAutoSpeak && (speakEnabled || opts?.fromVoice)) {
              speakWithHumanVoice(finalVoiceSummary || payload.reply, {
                voice: "Zephyr",
                hinglish: hinglishMode,
                ttsText: finalVoiceTtsText,
                userPrompt: text,
                skipSummarize: Boolean(finalVoiceSummary),
              });
            }
          },
          onError: (errMsg) => {
            finalReply = `Error: ${errMsg}`;
            setMessages((prev) =>
              prev.map((m) =>
                m.id === assistantId ? { ...m, content: finalReply, streaming: false } : m,
              ),
            );
          },
        },
      );
    } catch (err) {
      finalReply = err instanceof Error ? err.message : "Failed to stream response";
      setMessages((prev) =>
        prev.map((m) =>
          m.id === assistantId ? { ...m, content: finalReply, streaming: false } : m,
        ),
      );
    } finally {
      setSending(false);
      setStatusLine(null);
    }
    return { reply: finalReply, voiceSummary: finalVoiceSummary, voiceTtsText: finalVoiceTtsText };
  };

  const handleCreateGroupOrder = async () => {
    try {
      const grp = await api.createGroupOrder(`${user?.name.split(" ")[0] || "Squad"}'s Group Order`);
      window.history.pushState({}, "", grp.share_path);
      setGroupRoute(grp.group_id);
    } catch {
      // ignore
    }
  };

  const handleCancelOrder = async (orderId: string) => {
    try {
      const updated = await api.cancelOrder(orderId);
      setOrders((prev) => prev.map((o) => (o.order_id === updated.order_id ? updated : o)));
    } catch {
      // ignore
    }
  };

  if (groupRoute) {
    return (
      <GroupOrderPage
        groupId={groupRoute}
        currentUserId={user?.id}
        onImportedToCart={() => {
          refreshCoreState();
          window.history.pushState({}, "", "/");
          setGroupRoute(null);
        }}
        onBackHome={() => {
          window.history.pushState({}, "", "/");
          setGroupRoute(null);
        }}
      />
    );
  }

  if (booting) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[#090807] text-stone-400 text-sm">
        Loading Twiggy Genie...
      </div>
    );
  }

  if (!token || !user) {
    return <AuthScreen onAuthenticated={handleAuthenticated} />;
  }

  const lastAssistant = [...messages].reverse().find((m) => m.role === "assistant");
  const hasPendingPreview = Boolean(
    lastAssistant &&
      !lastAssistant.streaming &&
      lastAssistant.tool_calls.some((t) => t.tool === "preview_order" && !t.error) &&
      !lastAssistant.tool_calls.some((t) => t.tool === "place_order" && !t.error),
  );
  const previewCall = lastAssistant?.tool_calls.find((t) => t.tool === "preview_order" && !t.error);
  const needsHighValueReconfirm = Boolean(previewCall?.result?.requires_high_value_reconfirmation);

  return (
    <div className="relative h-screen flex flex-col bg-[#090807] text-stone-100 overflow-hidden">
      <CursorAura />

      {/* Header */}
      <header className="relative z-10 glass-panel border-b border-white/10 px-4 py-2.5 flex flex-wrap items-center justify-between gap-3 shrink-0">
        <div className="flex items-center gap-3">
          <div className="w-9 h-9 rounded-xl bg-gradient-to-br from-orange-500 to-rose-500 text-white flex items-center justify-center shadow-lg shadow-orange-500/25">
            <ChefHat className="w-5 h-5" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h1 className="text-base font-bold text-white tracking-tight">Twiggy Genie</h1>
              <span className="px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-300 text-[10px] font-bold border border-emerald-500/30">
                MCP Streamable HTTP
              </span>
            </div>
            <p className="text-[11px] text-stone-400">
              {user.city} · {user.address}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setShowProfileModal(true)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white/[0.05] hover:bg-white/[0.1] border border-white/10 text-xs font-medium text-stone-200 transition"
          >
            <Settings2 className="w-3.5 h-3.5 text-orange-400" />
            <span className="capitalize">{user.diet}</span>
            {user.allergens.length > 0 && <span className="text-red-300">· No {user.allergens.join(", ")}</span>}
            <span className="text-stone-400">· ₹{user.budget}</span>
          </button>

          <button
            type="button"
            onClick={handleCreateGroupOrder}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-orange-500/15 hover:bg-orange-500/25 text-orange-200 text-xs font-semibold border border-orange-500/30 transition"
          >
            <Users className="w-3.5 h-3.5" />
            Group Order Link
          </button>

          <button
            type="button"
            onClick={() => setShowMcpModal(true)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white/10 hover:bg-white/15 border border-white/15 text-white text-xs font-semibold transition"
          >
            <Terminal className="w-3.5 h-3.5 text-sky-300" />
            MCP Connect
          </button>

          <button
            type="button"
            onClick={handleLogout}
            className="p-2 rounded-xl text-stone-400 hover:text-red-300 hover:bg-red-500/10 transition"
            title="Sign out"
          >
            <LogOut className="w-4 h-4" />
          </button>
        </div>
      </header>

      {/* Main Workspace */}
      <main className="relative z-10 flex-1 min-h-0 p-3 md:p-4 grid lg:grid-cols-12 gap-4 max-w-[1460px] w-full mx-auto">
        <div className="lg:col-span-7 xl:col-span-8 min-h-0 h-full">
          <ChatPane
            user={user}
            cart={cart}
            preferences={preferences}
            sessions={sessions}
            activeSessionId={activeSessionId}
            messages={messages}
            activeOrders={orders}
            sending={sending}
            statusLine={statusLine}
            hinglishMode={hinglishMode}
            onToggleHinglish={() => setHinglishMode((v) => !v)}
            onSelectSession={handleSelectSession}
            onNewSession={handleNewSession}
            onSendMessage={handleSendMessage}
            onCartChanged={setCart}
            onCancelOrder={handleCancelOrder}
            speakEnabled={speakEnabled}
            onToggleSpeak={() => {
              if (speakEnabled) stopHumanVoice();
              setSpeakEnabled((v) => !v);
            }}
            onOpenLiveVoice={() => {
              stopHumanVoice();
              setLiveVoiceOpen(true);
            }}
          />
        </div>
        <div className="lg:col-span-5 xl:col-span-4 min-h-0 h-full">
          <LiveCartPanel
            user={user}
            cart={cart}
            orders={orders}
            onCartChanged={setCart}
            onOrderPlaced={(ord) => setOrders((prev) => [ord, ...prev.filter((x) => x.order_id !== ord.order_id)])}
            onAskGenie={(prompt) => handleSendMessage(prompt)}
          />
        </div>
      </main>

      <GeminiLiveOverlay
        open={liveVoiceOpen}
        userBudget={user.budget}
        hinglishMode={hinglishMode}
        onToggleHinglish={() => setHinglishMode((v) => !v)}
        cart={cart}
        onCartChanged={setCart}
        activeTools={lastAssistant?.tool_calls || []}
        latestReply={lastAssistant?.content || ""}
        isProcessingTurn={sending}
        hasPendingPreview={hasPendingPreview}
        needsHighValueReconfirm={needsHighValueReconfirm}
        onSendTurn={(spoken) =>
          handleSendMessage(spoken, {
            languageHint: hinglishMode ? "hinglish" : undefined,
            fromVoice: true,
            skipAutoSpeak: true,
            voiceMode: true,
          })
        }
        onClose={() => setLiveVoiceOpen(false)}
      />

      {showProfileModal && (
        <ProfileModal user={user} onClose={() => setShowProfileModal(false)} onSaved={setUser} />
      )}
      {showMcpModal && <McpModal token={token} onClose={() => setShowMcpModal(false)} />}
    </div>
  );
}

export default App;

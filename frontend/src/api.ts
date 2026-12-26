import type {
  CartState,
  ChatMessage,
  ChatSessionSummary,
  GroupOrder,
  OrderPreview,
  OrderRecord,
  PreferenceMemory,
  Restaurant,
  Dish,
  UserProfile,
} from "./types";

const TOKEN_KEY = "twiggy_genie_token";

export const API_BASE_URL = (import.meta.env.VITE_API_BASE_URL || "").trim().replace(/\/+$/, "");

export function apiUrl(path: string): string {
  if (!path.startsWith("/")) return path;
  return API_BASE_URL ? `${API_BASE_URL}${path}` : path;
}

export function getStoredToken(): string | null {
  return localStorage.getItem(TOKEN_KEY);
}

export function setStoredToken(token: string | null): void {
  if (token) {
    localStorage.setItem(TOKEN_KEY, token);
  } else {
    localStorage.removeItem(TOKEN_KEY);
  }
}

async function apiFetch<T>(path: string, init: RequestInit = {}, useAuth = true): Promise<T> {
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    ...(init.headers as Record<string, string> | undefined),
  };
  if (useAuth) {
    const token = getStoredToken();
    if (token) {
      headers.Authorization = `Bearer ${token}`;
    }
  }
  const resp = await fetch(apiUrl(path), { ...init, headers });
  if (!resp.ok) {
    let errMsg = `HTTP ${resp.status}`;
    try {
      const data = await resp.json();
      if (typeof data.detail === "string") errMsg = data.detail;
      else if (data.detail?.message) errMsg = data.detail.message;
      else if (data.message) errMsg = data.message;
    } catch {
      // ignore json parse failure
    }
    throw new Error(errMsg);
  }
  return resp.json() as Promise<T>;
}

export const api = {
  signup: (payload: {
    email: string;
    password: string;
    name: string;
    city: string;
    address: string;
    diet: string;
    allergens: string[];
    budget: number;
  }) => apiFetch<{ token: string; user: UserProfile }>("/api/auth/signup", { method: "POST", body: JSON.stringify(payload) }, false),

  login: (payload: { email: string; password: string }) =>
    apiFetch<{ token: string; user: UserProfile }>("/api/auth/login", { method: "POST", body: JSON.stringify(payload) }, false),

  createDemoToken: (payload: { diet: string; allergens: string[]; city: string; budget: number; address?: string; name?: string }) =>
    apiFetch<{ token: string; user_id: string; profile: UserProfile }>(
      "/api/eval/token",
      { method: "POST", body: JSON.stringify(payload) },
      false,
    ),

  getMe: () => apiFetch<{ user: UserProfile; preferences: PreferenceMemory }>("/api/auth/me"),

  updateProfile: (payload: Partial<UserProfile>) =>
    apiFetch<{ user: UserProfile }>("/api/profile", { method: "PUT", body: JSON.stringify(payload) }),

  getMcpToken: () => apiFetch<{ token: string; token_type: string; mcp_endpoint: string }>("/api/auth/mcp-token", { method: "POST" }),

  searchRestaurants: (params: Record<string, string | number | boolean | undefined>) => {
    const qs = new URLSearchParams();
    for (const [k, v] of Object.entries(params)) {
      if (v !== undefined && v !== "") qs.set(k, String(v));
    }
    return apiFetch<{ total_matches: number; restaurants: Restaurant[] }>(`/api/restaurants?${qs.toString()}`);
  },

  getMenu: (restaurantId: string) =>
    apiFetch<{ restaurant: Restaurant; dishes: Dish[] }>(`/api/restaurants/${encodeURIComponent(restaurantId)}/menu`),

  getCart: () => apiFetch<CartState>("/api/cart"),

  mutateCart: (dish_id: string, quantity: number, mode: "add" | "set" | "remove" = "add", clear_existing = false) =>
    apiFetch<CartState>("/api/cart/items", {
      method: "POST",
      body: JSON.stringify({ dish_id, quantity, mode, clear_existing }),
    }),

  clearCart: () => apiFetch<CartState>("/api/cart", { method: "DELETE" }),

  previewOrder: () => apiFetch<OrderPreview>("/api/orders/preview", { method: "POST" }),

  placeOrder: (confirmation_id: string, confirm_high_value = false, notes = "") =>
    apiFetch<OrderRecord>("/api/orders", {
      method: "POST",
      body: JSON.stringify({ confirmation_id, confirm_high_value, notes }),
    }),

  getOrders: () => apiFetch<{ latest_order?: OrderRecord; orders: OrderRecord[] }>("/api/orders"),

  cancelOrder: (orderId: string) => apiFetch<OrderRecord>(`/api/orders/${encodeURIComponent(orderId)}/cancel`, { method: "POST" }),

  listChatSessions: () => apiFetch<{ sessions: ChatSessionSummary[] }>("/api/chat/sessions"),

  getChatSession: (sessionId: string) =>
    apiFetch<{ id: string; title: string; messages: ChatMessage[] }>(`/api/chat/sessions/${encodeURIComponent(sessionId)}`),

  createGroupOrder: (title: string, restaurant_id?: string) =>
    apiFetch<GroupOrder>("/api/group-orders", {
      method: "POST",
      body: JSON.stringify({ title, restaurant_id: restaurant_id || null }),
    }),

  getGroupOrder: (groupId: string) => apiFetch<GroupOrder>(`/api/group-orders/${encodeURIComponent(groupId)}`, {}, false),

  getGroupCatalog: (groupId: string) =>
    apiFetch<{
      group_id: string;
      city: string;
      locked_restaurant_id: string | null;
      restaurants: Array<{ id: string; name: string; cuisine: string; rating: number; dishes: Dish[] }>;
    }>(`/api/group-orders/${encodeURIComponent(groupId)}/catalog`, {}, false),

  addGroupItem: (groupId: string, payload: { participant_name: string; dish_id: string; quantity: number; notes?: string }) =>
    apiFetch<GroupOrder>(
      `/api/group-orders/${encodeURIComponent(groupId)}/items`,
      { method: "POST", body: JSON.stringify(payload) },
      false,
    ),

  removeGroupItem: (groupId: string, itemId: string) =>
    apiFetch<GroupOrder>(`/api/group-orders/${encodeURIComponent(groupId)}/items/${encodeURIComponent(itemId)}`, { method: "DELETE" }, false),

  checkoutGroupToCart: (groupId: string) =>
    apiFetch<{
      group_id: string;
      added_items: Array<{ participant_name: string; dish_id: string; quantity: number }>;
      skipped_for_host_safety: Array<{ participant_name: string; dish_name: string; reasons: string[] }>;
      cart: CartState;
    }>(`/api/group-orders/${encodeURIComponent(groupId)}/checkout-to-cart`, { method: "POST" }),
};

export interface StreamCallbacks {
  onStatus?: (data: { session_id?: string; text: string }) => void;
  onToolStart?: (data: { id: string; tool: string; args: Record<string, unknown> }) => void;
  onToolResult?: (data: {
    id: string;
    tool: string;
    args: Record<string, unknown>;
    result: Record<string, unknown>;
    error?: string | null;
    duration_ms: number;
  }) => void;
  onCartUpdated?: (cart: CartState) => void;
  onVoiceRecap?: (data: { voice_summary: string; voice_tts_text: string }) => void;
  onToken?: (delta: string) => void;
  onDone?: (payload: {
    session_id: string;
    reply: string;
    voice_summary?: string;
    voice_tts_text?: string;
    tool_calls: any[];
    cart: CartState;
    metrics: { tool_call_count: number; latency_ms: number; estimated_cost_usd: number; model: string };
  }) => void;
  onError?: (err: string) => void;
}

export async function streamChatMessage(
  payload: { message: string; session_id?: string | null; language_hint?: string | null; voice_mode?: boolean },
  callbacks: StreamCallbacks,
): Promise<void> {
  const token = getStoredToken();
  const resp = await fetch(apiUrl("/api/chat/stream"), {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify(payload),
  });
  if (!resp.ok || !resp.body) {
    throw new Error(`Stream request failed (${resp.status})`);
  }

  const reader = resp.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let currentEvent = "message";

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split("\n");
    buffer = lines.pop() || "";

    for (const rawLine of lines) {
      const line = rawLine.trimEnd();
      if (line.startsWith("event:")) {
        currentEvent = line.slice(6).trim();
      } else if (line.startsWith("data:")) {
        const rawData = line.slice(5).trim();
        if (!rawData) continue;
        try {
          const data = JSON.parse(rawData);
          if (currentEvent === "status") callbacks.onStatus?.(data);
          else if (currentEvent === "tool_start") callbacks.onToolStart?.(data);
          else if (currentEvent === "tool_result") callbacks.onToolResult?.(data);
          else if (currentEvent === "cart_updated") callbacks.onCartUpdated?.(data);
          else if (currentEvent === "voice_recap") callbacks.onVoiceRecap?.(data);
          else if (currentEvent === "token") callbacks.onToken?.(data.delta || "");
          else if (currentEvent === "done") callbacks.onDone?.(data);
          else if (currentEvent === "error") callbacks.onError?.(data.message || "Error");
        } catch {
          // ignore malformed SSE chunk
        }
      } else if (line === "") {
        currentEvent = "message";
      }
    }
  }
}

export function subscribeOrderStream(
  token: string,
  onSnapshot: (orders: OrderRecord[]) => void,
  onOrderUpdate: (order: OrderRecord) => void,
): () => void {
  const es = new EventSource(apiUrl(`/api/orders/stream?token=${encodeURIComponent(token)}`));
  es.addEventListener("snapshot", (evt) => {
    try {
      const parsed = JSON.parse((evt as MessageEvent).data);
      onSnapshot(parsed.orders || (parsed.latest_order ? [parsed.latest_order] : []));
    } catch {
      // ignore
    }
  });
  es.addEventListener("order_status", (evt) => {
    try {
      const parsed = JSON.parse((evt as MessageEvent).data);
      if (parsed.order) onOrderUpdate(parsed.order);
    } catch {
      // ignore
    }
  });
  return () => es.close();
}

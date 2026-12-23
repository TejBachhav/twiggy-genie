export interface UserProfile {
  id: string;
  email: string;
  name: string;
  city: string;
  address: string;
  lat: number;
  lng: number;
  diet: "veg" | "jain" | "eggetarian" | "nonveg";
  allergens: string[];
  budget: number;
  is_eval_user?: boolean;
}

export interface PreferenceMemory {
  has_history: boolean;
  total_orders?: number;
  favorite_restaurants: Array<{ restaurant_id: string; name: string; orders: number }>;
  frequent_dishes: Array<{ dish_id: string; name: string; restaurant_name: string; count: number }>;
  recent_orders: Array<{
    order_id: string;
    restaurant_id: string;
    restaurant_name: string;
    status: string;
    total_amount: number;
    items: string[];
  }>;
}

export interface Dish {
  id: string;
  restaurant_id: string;
  name: string;
  veg_type: "veg" | "egg" | "nonveg";
  jain_friendly: boolean;
  spice_level: number;
  allergens: string[];
  price: number;
  prep_minutes: number;
  estimated_eta_minutes: number;
  rating: number;
  safe_for_user: boolean;
  blocked_reasons: string[];
}

export interface Restaurant {
  id: string;
  name: string;
  city: string;
  cuisine: string;
  description: string;
  rating: number;
  open_hours: string;
  is_open: boolean;
  price_band: number;
  travel_minutes: number;
  estimated_eta_minutes: number;
  merchant_notice?: string;
  starting_price?: number;
  matching_dishes_count?: number;
  sample_safe_dishes?: Dish[];
}

export interface CartItem {
  dish_id: string;
  name: string;
  veg_type: string;
  jain_friendly: boolean;
  spice_level: number;
  allergens: string[];
  unit_price: number;
  quantity: number;
  line_total: number;
  prep_minutes: number;
}

export interface CartState {
  empty: boolean;
  restaurant: Restaurant | null;
  items: CartItem[];
  subtotal: number;
  delivery_fee: number;
  total_amount: number;
  eta_minutes: number;
  user_budget: number;
  exceeds_user_budget: boolean;
  exceeds_2000_threshold: boolean;
  delivery_address: string;
  budget_warning?: string;
}

export interface OrderPreview {
  confirmation_id: string;
  expires_at: string;
  expires_in_seconds: number;
  restaurant: Restaurant;
  items: CartItem[];
  subtotal: number;
  delivery_fee: number;
  total_amount: number;
  eta_minutes: number;
  delivery_address: string;
  user_budget: number;
  exceeds_user_budget: boolean;
  requires_high_value_reconfirmation: boolean;
  warnings: string[];
  next_step: string;
}

export interface OrderRecord {
  order_id: string;
  restaurant_id: string;
  restaurant_name: string;
  status: "PLACED" | "ACCEPTED" | "PREPARING" | "OUT_FOR_DELIVERY" | "DELIVERED" | "CANCELLED";
  items: CartItem[];
  total_amount: number;
  delivery_address: string;
  eta_minutes: number;
  notes: string;
  status_history: Array<{ status: string; timestamp: string }>;
  created_at?: string;
  updated_at?: string;
}

export interface ToolCallTrace {
  id: string;
  tool: string;
  args: Record<string, unknown>;
  result?: Record<string, unknown>;
  error?: string | null;
  duration_ms?: number;
  status?: "running" | "done" | "error";
}

export interface ChatMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
  tool_calls: ToolCallTrace[];
  created_at?: string;
  streaming?: boolean;
  metrics?: {
    tool_call_count: number;
    latency_ms: number;
    estimated_cost_usd: number;
    model: string;
  };
}

export interface ChatSessionSummary {
  id: string;
  title: string;
  updated_at?: string;
}

export interface GroupOrder {
  group_id: string;
  title: string;
  city: string;
  status: string;
  host_user_id: string;
  restaurant: { id: string; name: string; cuisine: string; is_open: boolean; rating: number } | null;
  items: Array<{
    id: string;
    participant_name: string;
    dish_id: string;
    dish_name: string;
    veg_type: string;
    jain_friendly: boolean;
    allergens: string[];
    unit_price: number;
    quantity: number;
    line_total: number;
    notes: string;
  }>;
  participant_totals: Record<string, number>;
  total_amount: number;
  order_id?: string | null;
  share_path: string;
}

import { useEffect, useState } from "react";
import { ChefHat, Flame, ShieldCheck, Sparkles, Utensils, Waves } from "lucide-react";
import { api } from "../api";
import type { UserProfile } from "../types";
import { CursorAura } from "./CursorAura";
import { Tilt3DCard } from "./Tilt3DCard";

const CITIES = ["Bengaluru", "Mumbai", "Delhi", "Hyderabad", "Chennai", "Pune"];
const DIETS = [
  { id: "veg", label: "Vegetarian" },
  { id: "jain", label: "Jain" },
  { id: "eggetarian", label: "Eggetarian" },
  { id: "nonveg", label: "Non-Veg" },
];
const ALLERGENS = ["peanut", "dairy", "shellfish", "soy", "egg", "gluten", "tree_nut"];

interface AuthScreenProps {
  onAuthenticated: (token: string, user: UserProfile) => void;
}

export function AuthScreen({ onAuthenticated }: AuthScreenProps) {
  const [mode, setMode] = useState<"login" | "signup">("signup");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("twiggy123");
  const [name, setName] = useState("Aarav");
  const [city, setCity] = useState("Bengaluru");
  const [address, setAddress] = useState("Indiranagar 100ft Road, Bengaluru");
  const [diet, setDiet] = useState<"veg" | "jain" | "eggetarian" | "nonveg">("veg");
  const [allergens, setAllergens] = useState<string[]>(["peanut"]);
  const [budget, setBudget] = useState(500);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [parallax, setParallax] = useState({ x: 0, y: 0 });

  useEffect(() => {
    const onMove = (e: PointerEvent) => {
      const nx = (e.clientX / Math.max(1, window.innerWidth) - 0.5) * 20;
      const ny = (e.clientY / Math.max(1, window.innerHeight) - 0.5) * 20;
      setParallax({ x: nx, y: ny });
    };
    window.addEventListener("pointermove", onMove, { passive: true });
    return () => window.removeEventListener("pointermove", onMove);
  }, []);

  const toggleAllergen = (a: string) => {
    setAllergens((prev) => (prev.includes(a) ? prev.filter((x) => x !== a) : [...prev, a]));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      if (mode === "login") {
        const res = await api.login({ email, password });
        onAuthenticated(res.token, res.user);
      } else {
        const res = await api.signup({ email, password, name, city, address, diet, allergens, budget });
        onAuthenticated(res.token, res.user);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Authentication failed");
    } finally {
      setLoading(false);
    }
  };

  const launchDemo = async (preset: {
    name: string;
    city: string;
    address: string;
    diet: "veg" | "jain" | "eggetarian" | "nonveg";
    allergens: string[];
    budget: number;
  }) => {
    setError(null);
    setLoading(true);
    try {
      const res = await api.createDemoToken(preset);
      onAuthenticated(res.token, res.profile);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not create demo session");
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="relative min-h-screen bg-[#090807] text-stone-100 flex items-center justify-center p-4 md:p-8 overflow-hidden">
      <CursorAura />

      {/* 3D Floating Parallax Badges */}
      <div
        aria-hidden="true"
        className="pointer-events-none hidden lg:block fixed top-14 left-12 z-0 transition-transform duration-300 ease-out"
        style={{ transform: `translate3d(${-parallax.x * 0.9}px, ${-parallax.y * 0.9}px, 0)` }}
      >
        <div className="animate-float-slow px-3.5 py-2 rounded-2xl bg-white/[0.04] border border-white/10 backdrop-blur-md text-xs text-stone-300 flex items-center gap-2 shadow-2xl">
          <Flame className="w-4 h-4 text-orange-400" />
          <span>3,000 Dishes · 6 Cities</span>
        </div>
      </div>

      <div
        aria-hidden="true"
        className="pointer-events-none hidden lg:block fixed bottom-16 right-14 z-0 transition-transform duration-300 ease-out"
        style={{ transform: `translate3d(${parallax.x * 1.1}px, ${parallax.y * 1.1}px, 0)` }}
      >
        <div className="animate-float-delayed px-3.5 py-2 rounded-2xl bg-white/[0.04] border border-white/10 backdrop-blur-md text-xs text-emerald-300 flex items-center gap-2 shadow-2xl">
          <Waves className="w-4 h-4 text-sky-400" />
          <span>Gemini Live Human Voice</span>
        </div>
      </div>

      <div className="relative z-10 max-w-6xl w-full grid md:grid-cols-12 gap-6 items-stretch">
        {/* Left Hero Showcase with 3D Tilt */}
        <Tilt3DCard
          maxTilt={4}
          glareOpacity={0.1}
          className="md:col-span-5 rounded-3xl glass-panel border border-white/10 p-8 flex flex-col justify-between shadow-2xl"
        >
          <div>
            <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-orange-500/15 border border-orange-500/30 text-orange-300 text-xs font-semibold mb-6">
              <Sparkles className="w-3.5 h-3.5" />
              MCP Streamable HTTP · v2.4
            </div>

            <div className="flex items-center gap-3.5 mb-4">
              <div className="w-12 h-12 rounded-2xl bg-gradient-to-br from-orange-500 to-rose-500 flex items-center justify-center text-white shadow-lg shadow-orange-500/30">
                <ChefHat className="w-6 h-6" />
              </div>
              <div>
                <h1 className="text-2xl font-extrabold tracking-tight text-white">Twiggy Genie</h1>
                <p className="text-xs text-stone-400">6 Cities · 120 Kitchens · 3,000 Dishes</p>
              </div>
            </div>

            <p className="text-sm text-stone-300 leading-relaxed mt-4">
              Order with natural conversation, Hinglish, or person-to-person Gemini voice — backed by the exact same authenticated MCP tools you can plug into Claude Desktop or Cursor.
            </p>

            <div className="mt-6 space-y-3 text-xs text-stone-300">
              <div className="flex items-start gap-2.5 p-2.5 rounded-xl bg-white/[0.03] border border-white/5">
                <ShieldCheck className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
                <span>Code-enforced diet, allergen, closed-kitchen, ₹2,000 re-confirm & prompt-injection guardrails.</span>
              </div>
              <div className="flex items-start gap-2.5 p-2.5 rounded-xl bg-white/[0.03] border border-white/5">
                <Utensils className="w-4 h-4 text-orange-400 shrink-0 mt-0.5" />
                <span>Live SSE order status simulator, human neural TTS voice, and shareable group baskets.</span>
              </div>
            </div>
          </div>

          <div className="pt-6 border-t border-white/10 mt-8">
            <p className="text-[11px] uppercase tracking-wider text-stone-400 font-semibold mb-3">
              1-Click Instant Profiles
            </p>
            <div className="space-y-2">
              {[
                {
                  label: "Bengaluru · Veg · Peanut-free",
                  preset: {
                    name: "Bengaluru Veg (No Peanuts)",
                    city: "Bengaluru",
                    address: "Indiranagar, Bengaluru",
                    diet: "veg" as const,
                    allergens: ["peanut"],
                    budget: 500,
                  },
                },
                {
                  label: "Mumbai · Jain · ₹500 budget",
                  preset: {
                    name: "Mumbai Jain Explorer",
                    city: "Mumbai",
                    address: "Bandra West, Mumbai",
                    diet: "jain" as const,
                    allergens: [],
                    budget: 500,
                  },
                },
                {
                  label: "Chennai · Non-Veg · Shellfish-free",
                  preset: {
                    name: "Chennai Non-Veg (No Shellfish)",
                    city: "Chennai",
                    address: "Adyar, Chennai",
                    diet: "nonveg" as const,
                    allergens: ["shellfish"],
                    budget: 600,
                  },
                },
              ].map((item) => (
                <button
                  key={item.label}
                  type="button"
                  disabled={loading}
                  onClick={() => launchDemo(item.preset)}
                  className="w-full text-left px-3.5 py-2.5 rounded-xl bg-white/[0.04] hover:bg-orange-500/15 border border-white/10 hover:border-orange-500/40 transition text-xs flex justify-between items-center group"
                >
                  <span className="text-stone-200">{item.label}</span>
                  <span className="text-orange-400 font-semibold group-hover:translate-x-0.5 transition-transform">
                    Launch →
                  </span>
                </button>
              ))}
            </div>
          </div>
        </Tilt3DCard>

        {/* Right Form Card with Subtle 3D Hover */}
        <Tilt3DCard
          maxTilt={2.5}
          glareOpacity={0.07}
          className="md:col-span-7 rounded-3xl glass-panel border border-white/10 p-8 shadow-2xl"
        >
          <div className="flex gap-1.5 p-1 bg-white/5 border border-white/10 rounded-xl w-fit mb-6">
            <button
              type="button"
              onClick={() => setMode("signup")}
              className={`px-4 py-1.5 rounded-lg text-sm font-semibold transition ${
                mode === "signup"
                  ? "bg-gradient-to-r from-orange-500 to-orange-600 text-white shadow"
                  : "text-stone-400 hover:text-stone-200"
              }`}
            >
              Create Account
            </button>
            <button
              type="button"
              onClick={() => setMode("login")}
              className={`px-4 py-1.5 rounded-lg text-sm font-semibold transition ${
                mode === "login"
                  ? "bg-gradient-to-r from-orange-500 to-orange-600 text-white shadow"
                  : "text-stone-400 hover:text-stone-200"
              }`}
            >
              Sign In
            </button>
          </div>

          {error && (
            <div className="mb-4 px-3.5 py-2.5 rounded-xl bg-red-500/15 border border-red-500/30 text-red-200 text-sm">
              {error}
            </div>
          )}

          <form onSubmit={handleSubmit} className="space-y-4">
            <div className="grid sm:grid-cols-2 gap-3.5">
              <div>
                <label className="block text-xs font-medium text-stone-400 mb-1.5">Email</label>
                <input
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="foodie@twiggy.in"
                  className="w-full px-3.5 py-2.5 rounded-xl bg-white/[0.04] border border-white/10 text-sm text-white placeholder:text-stone-500 focus:outline-none focus:ring-2 focus:ring-orange-500/50"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-stone-400 mb-1.5">Password</label>
                <input
                  type="password"
                  required
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className="w-full px-3.5 py-2.5 rounded-xl bg-white/[0.04] border border-white/10 text-sm text-white focus:outline-none focus:ring-2 focus:ring-orange-500/50"
                />
              </div>
            </div>

            {mode === "signup" && (
              <>
                <div className="grid sm:grid-cols-2 gap-3.5">
                  <div>
                    <label className="block text-xs font-medium text-stone-400 mb-1.5">Name</label>
                    <input
                      type="text"
                      required
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                      className="w-full px-3.5 py-2.5 rounded-xl bg-white/[0.04] border border-white/10 text-sm text-white focus:outline-none focus:ring-2 focus:ring-orange-500/50"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-stone-400 mb-1.5">City</label>
                    <select
                      value={city}
                      onChange={(e) => {
                        setCity(e.target.value);
                        setAddress(`Central ${e.target.value}`);
                      }}
                      className="w-full px-3.5 py-2.5 rounded-xl bg-stone-900 border border-white/10 text-sm text-white focus:outline-none focus:ring-2 focus:ring-orange-500/50"
                    >
                      {CITIES.map((c) => (
                        <option key={c} value={c}>
                          {c}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <div className="grid sm:grid-cols-3 gap-3.5">
                  <div className="sm:col-span-2">
                    <label className="block text-xs font-medium text-stone-400 mb-1.5">Delivery Address</label>
                    <input
                      type="text"
                      required
                      value={address}
                      onChange={(e) => setAddress(e.target.value)}
                      className="w-full px-3.5 py-2.5 rounded-xl bg-white/[0.04] border border-white/10 text-sm text-white focus:outline-none focus:ring-2 focus:ring-orange-500/50"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-stone-400 mb-1.5">Default Budget (₹)</label>
                    <input
                      type="number"
                      min={100}
                      max={10000}
                      value={budget}
                      onChange={(e) => setBudget(Number(e.target.value) || 500)}
                      className="w-full px-3.5 py-2.5 rounded-xl bg-white/[0.04] border border-white/10 text-sm text-white focus:outline-none focus:ring-2 focus:ring-orange-500/50"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-medium text-stone-400 mb-2">Dietary Preference</label>
                  <div className="grid grid-cols-4 gap-2">
                    {DIETS.map((d) => (
                      <button
                        key={d.id}
                        type="button"
                        onClick={() => setDiet(d.id as any)}
                        className={`px-2.5 py-2 rounded-xl text-xs font-semibold border transition ${
                          diet === d.id
                            ? "border-orange-500 bg-orange-500/20 text-orange-200 shadow-sm"
                            : "border-white/10 bg-white/[0.03] text-stone-400 hover:text-stone-200 hover:bg-white/[0.06]"
                        }`}
                      >
                        {d.label}
                      </button>
                    ))}
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-medium text-stone-400 mb-2">
                    Allergens (hard-blocked in code)
                  </label>
                  <div className="flex flex-wrap gap-1.5">
                    {ALLERGENS.map((a) => {
                      const active = allergens.includes(a);
                      return (
                        <button
                          key={a}
                          type="button"
                          onClick={() => toggleAllergen(a)}
                          className={`px-3 py-1 rounded-full text-xs font-medium border transition ${
                            active
                              ? "border-red-500/60 bg-red-500/20 text-red-200"
                              : "border-white/10 bg-white/[0.03] text-stone-400 hover:text-stone-200"
                          }`}
                        >
                          {active ? `No ${a}` : a}
                        </button>
                      );
                    })}
                  </div>
                </div>
              </>
            )}

            <button
              type="submit"
              disabled={loading}
              className="w-full py-3 rounded-xl bg-gradient-to-r from-orange-500 to-rose-500 hover:from-orange-400 hover:to-rose-400 text-white font-bold text-sm shadow-lg shadow-orange-500/25 transition disabled:opacity-60"
            >
              {loading ? "Starting session..." : mode === "signup" ? "Create Profile & Open Genie" : "Sign In"}
            </button>
          </form>
        </Tilt3DCard>
      </div>
    </div>
  );
}

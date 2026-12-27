# Twiggy Genie — AI Food Ordering over MCP

Twiggy Genie exposes Twiggy's 6-city food commerce platform (120 restaurants, 3,000 dishes) over a **Streamable HTTP MCP server** (`/mcp`), a **FastAPI Commerce API**, and **Genie**, a streaming React web agent with live tool-call traces, live cart updates, real-time order tracking, preference memory, Hinglish support, voice ordering, and shareable group orders.

## Live Deployment

- **Web App (Vercel):** https://twiggy-genie-blush-zeta.vercel.app
- **Commerce API & MCP Server (Render + PostgreSQL):** https://twiggy-genie-rcot.onrender.com
- **Streamable HTTP MCP Endpoints:** `https://twiggy-genie-rcot.onrender.com/mcp` (direct) and `https://twiggy-genie-blush-zeta.vercel.app/mcp` (rewritten proxy)
- **Automated Eval Token Endpoints:** `POST https://twiggy-genie-rcot.onrender.com/api/eval/token` or `POST https://twiggy-genie-blush-zeta.vercel.app/api/eval/token`
- **Health Check:** https://twiggy-genie-rcot.onrender.com/health

*(Note: Backend runs on Render Free tier, so the first request after idle spin-down can take ~25–30s to cold-start.)*

## Feature Status

| Area | Requirement | Status |
| --- | --- | --- |
| **M1** | Auth, profile (city, address, diet, allergens, budget), strict per-user isolation | Implemented & verified |
| **M2** | Commerce search filters, distance ETA, single-kitchen cart, closed-kitchen check, order simulator | Implemented & verified |
| **M3** | Streamable HTTP `/mcp` with all 8 typed tools & single-use DB `confirmation_id` | Implemented & verified |
| **M4** | Genie conversational ordering, multi-turn edits, clarifying question, confirmation gate | Implemented & verified |
| **M5** | Code-level guardrails (allergens, diet, ₹2,000 double confirm, prompt-injection stripping) | Implemented & verified |
| **M6** | End-to-end 40-intent eval script (`evals/run_evals.py`) with 40/40 pass & 0 violations | Implemented & verified |
| **G1–G3** | Streaming replies + visible tool trace, preference memory, SSE/WebSocket live order push | Implemented & verified |
| **Bonus** | Hinglish ordering, voice STT/TTS + Gemini Live orb, shareable group orders (`/group/:id`) | Implemented & verified |

## Implemented Features

- **M1 Auth & Profile**: Email/password signup and login (`/api/auth/signup`, `/api/auth/login`), profile editor (`/api/profile`) with city, address, diet (`veg`, `jain`, `eggetarian`, `nonveg`), allergens, and budget, plus strict per-user isolation on carts, orders, and chat sessions.
- **M2 Commerce API**: Restaurant search with city, cuisine, query, veg/Jain, price, spice, rating, and Haversine-based delivery ETA filters; menu inspection; single-restaurant cart; closed-restaurant enforcement; and background order lifecycle simulator (`PLACED → ACCEPTED → PREPARING → OUT_FOR_DELIVERY → DELIVERED`).
- **M3 Streamable HTTP MCP Server (`/mcp`)**: Built with the official MCP Python SDK (`mcp` v2.4.0 `MCPServer` + `StreamableHTTPSessionManager`), exposing typed input & output schemas for all 8 required tools:
  - `search_restaurants`
  - `get_menu`
  - `add_to_cart`
  - `view_cart`
  - `preview_order` (issues short-lived, cart-bound `confirmation_id`)
  - `place_order` (strictly requires valid, unexpired, unused `confirmation_id`)
  - `track_order`
  - `cancel_order`
- **M4 Genie Web Agent**: Streaming SSE chat (`/api/chat/stream`), multi-turn edits, clarifying questions on ambiguous input, itemized cart preview, and explicit confirmation gating before placing orders.
- **M5 Code-Level Guardrails**:
  - Allergen & diet enforcement inside `add_to_cart`, `preview_order`, and `place_order` (with alias normalization, e.g., `peanuts → peanut`).
  - Closed-restaurant rejection (`RESTAURANT_CLOSED`).
  - High-value double confirmation above ₹2,000 (`HIGH_VALUE_CONFIRMATION_REQUIRED` & `HIGH_VALUE_DOUBLE_CONFIRM_REQUIRED`).
  - Prompt-injection directive filtering in restaurant descriptions + immutable delivery address from user profile.
- **G1–G3 & Bonus Features**:
  - **G1**: Token-by-token streaming replies with expandable tool-call trace cards (args, output, latency, guardrail errors).
  - **G2**: Preference memory from past orders injected into Genie (`"your usual?"`).
  - **G3**: Live order status updates pushed into the chat banner via SSE (`/api/orders/stream`) and WebSocket (`/ws/orders`).
  - **Bonus 1 (Hinglish)**: Automatic Hinglish detection, toggle mode, and two-track phonetic speech (readable Roman Hinglish UI + Devanagari Hindi connectors for fluent natural pronunciation).
  - **Bonus 2 (Voice Ordering & Live Voice Mode)**: Local `faster-whisper` (`small`, `int8`) microphone transcription (`/api/voice/transcribe`, with `gemini-3.5-transcribe` cloud fallback), live harmonic orb interface, instant 5–9 word `voice_recap` streaming, and Gemini neural TTS (`Zephyr` / Live Native Audio fallback).
  - **Bonus 3 (Group Orders)**: Shareable `/group/:groupId` basket where friends add items and the host imports host-safe items into checkout.
  - **UX Extras**: Dynamic suggested-items pop-up cards highlighting over-budget picks, synced `+N` / stepper cart counters in Explore, and 29 dish/cuisine thumbnails.

---

## Quick Start (Local Development)

### 1. Environment Setup

```bash
cp .env.example .env
```

Edit `.env` and set your LLM key (for Genie chat & M6 live evals):
```env
GEMINI_API_KEY=your_gemini_api_key
GEMINI_MODEL=gemini-3.5-flash-lite
```
*(Or set `OPENAI_API_KEY`, optional `OPENAI_BASE_URL`, and `OPENAI_MODEL` for OpenAI / Groq / OpenRouter.)*

Leave `DATABASE_URL` empty for zero-setup SQLite (`./twiggy.db`), or set `DATABASE_URL=postgresql+psycopg://...` for Neon / Supabase / Docker Postgres. The app auto-seeds `twiggy_genie_v1/restaurants.json` and `dishes.json` on startup.

### 2. Backend & Frontend

```bash
# Python environment
python -m venv .venv
# Windows: .venv\Scripts\activate
# Linux/macOS: source .venv/bin/activate
pip install -r backend/requirements.txt

# Build React frontend (served directly by FastAPI at /)
cd frontend
npm install
npm run build
cd ..

# Start unified server (API + /mcp + Web UI)
uvicorn backend.app.main:app --host 0.0.0.0 --port 8000
```

Open `http://localhost:8000` (or run `npm run dev` inside `frontend/` on port `5173` during UI development).

### Test Logins & Instant Demo Profiles

No pre-seeded static password is needed to test the live app:

1. **1-Click Demo Profiles (Recommended on `/`)**: Click **Launch →** on any of the three instant profile buttons on the auth screen (powered by `POST /api/eval/token`):
   - **Bengaluru · Veg · Peanut-free** (`veg`, allergen `["peanut"]`, budget `₹500`, Indiranagar, Bengaluru)
   - **Mumbai · Jain · ₹500 budget** (`jain`, allergens `[]`, budget `₹500`, Bandra West, Mumbai)
   - **Chennai · Non-Veg · Shellfish-free** (`nonveg`, allergen `["shellfish"]`, budget `₹600`, Adyar, Chennai)
2. **Create / Reuse a Persistent Account**: Switch to **Create Account** on the auth page (prefilled defaults: name `Aarav`, city `Bengaluru`, diet `veg`, allergen `peanut`, budget `500`, default password field `twiggy123` — enter any test email such as `demo@twiggy.in`) and use **Sign In** on return visits, or call `POST /api/auth/signup` and `POST /api/auth/login`.
3. **Programmatic / Automated Eval Token**: Call `POST /api/eval/token` as shown below to provision an isolated user and JWT bearer token for REST and `/mcp`.

### Docker / Render Deployment

The repository includes a multi-stage [Dockerfile](Dockerfile), [docker-compose.yml](docker-compose.yml), and [render.yaml](render.yaml) (Postgres + `/health` probe). When deploying to Render or Railway, connect the public GitHub repo, set `GEMINI_API_KEY`, and deploy as a Docker web service:

```bash
docker compose up --build
```

---

## Getting a Test Token & Connecting via MCP

### Automated Test Token Contract (`POST /api/eval/token`)

```bash
curl -X POST http://localhost:8000/api/eval/token \
  -H "Content-Type: application/json" \
  -d '{"diet": "veg", "allergens": ["peanut"], "city": "Bengaluru", "budget": 500}'
```

Response:
```json
{
  "token": "<bearer_jwt>",
  "user_id": "...",
  "profile": { ... }
}
```

Use the returned `token` as `Authorization: Bearer <token>` against `http://localhost:8000/mcp`.

### Claude Desktop / Cursor / MCP Inspector Config

You can also click **MCP Connect** inside the web app header to copy your live `/mcp` URL, Bearer token, and client JSON:

```json
{
  "mcpServers": {
    "twiggy-genie": {
      "url": "http://localhost:8000/mcp",
      "headers": {
        "Authorization": "Bearer <YOUR_TOKEN>"
      }
    }
  }
}
```

> *(Note for Claude Desktop JSON configs that only launch stdio servers: wrap remote Streamable HTTP URLs with `npx -y mcp-remote http://localhost:8000/mcp --header "Authorization:Bearer <YOUR_TOKEN>"`, or add the URL + Bearer header directly in Cursor / MCP Inspector / Claude Connectors.)*

---

## Tests & Evaluations (M6)

### Automated Unit & Integration Tests

```bash
pytest -v
```

Covers auth & per-user isolation, commerce filters & ETA, simulator lifecycle, Streamable HTTP `/mcp` via the official `mcp` client SDK, confirmation ID expiry/replay/tamper checks, diet/allergen/closed/₹2,000/injection guardrails, Genie confirmation gates, and group orders.

### End-to-End Intent Evals (`evals/run_evals.py`)

With `GEMINI_API_KEY` (or `OPENAI_API_KEY`) configured in `.env`:

```bash
# Run all 40 intents (or --limit 25) against an auto-started local server
python evals/run_evals.py --limit 40

# Or point at a deployed server URL
python evals/run_evals.py --base-url https://your-app.onrender.com --limit 40
```

`evals/run_evals.py` prints per-intent pass/fail + violation breakdowns and saves full metrics (`task_success_rate`, `constraint_violations`, `avg_tool_calls`, `avg_latency_ms`, `p95_latency_ms`, `total_cost_usd`, `avg_cost_usd`) to `evals/last_run.json`.

### Live Evaluation Results (All 40 Intents)

Measured end-to-end against `POST /api/eval/token`, `/api/chat/message`, `/api/cart`, and `/api/orders` using `gemini-3.5-flash-lite` (`--limit 40 --delay 4.0`):

| Metric | Initial 15-Intent Run | Final 40-Intent Run |
| --- | --- | --- |
| Model | `gemini-3.5-flash-lite` | `gemini-3.5-flash-lite` |
| Task Success | `14 / 15` (`93.3%`) | `40 / 40` (`100.0%`) |
| Constraint Violations | `1` (`Intent #5`: high-value prompt missing after 8-step loop limit) | `0` |
| Average Tool Calls / Intent | `3.53` | `2.6` |
| Average Latency | `13,242.2 ms` | `13,540.8 ms` |
| p95 Latency | `25,566 ms` | `25,799 ms` |
| Total Estimated Cost | `$0.024520` | `$0.056442` |
| Avg Estimated Cost / Intent | `$0.001635` | `$0.001411` |

> **What changed after the initial failure**: Intent #5 (`"order 10 paneer biryanis for the office"` in Pune) originally exhausted the 8-step tool loop searching for biryani (Pune has 0 biryani dishes in the dataset) and returned a generic fallback without quoting the ₹2,000+ confirmation threshold. Adding a tool-free final synthesis turn, search broadening rules, and explicit large-quantity `> ₹2,000` calculation instructions brought the full 40-intent run to `40/40` with `0` constraint violations. See [ARCHITECTURE.md](ARCHITECTURE.md) for details.

---

## AI Usage Log

### Runtime AI Models
- **Genie Ordering Agent & Evals**: Google Gemini (`gemini-3.5-flash-lite`) via `google-genai` for multi-turn function calling, constraint verification, preference recall, and Hinglish responses (`$0.001411` avg/intent across all 40 intents).
- **Voice Input (STT)**: `faster-whisper` (`small`, `int8`) locally when `ENABLE_LOCAL_WHISPER=true`, with remote Gemini transcription (`gemini-3.5-transcribe` -> `gemini-3.5-flash-lite`) when `ENABLE_LOCAL_WHISPER=false` in free-tier cloud containers.
- **Voice Output (TTS)**: `gemini-3.8-flash-lite-tts` (with `gemini-2.5-flash-native-audio-latest` fallback) generating summarized conversational recaps and streaming audio (`AudioContext` + Live Voice orb).
- **Telemetry**: Every chat response records tool-call count, wall-clock latency, model ID, and estimated token cost in `ChatMessage.tool_calls` metadata and `evals/last_run.json`.

### Development AI Assistance
- **Agentic Coding Workflow**: Used Google Antigravity (`Gemini` + MCP/terminal/browser tools) to scaffold the FastAPI commerce backend, official `mcp` v2.4.0 Streamable HTTP server, SQLAlchemy models, React + Vite UI, Hinglish/voice pipeline, 11-test pytest suite, 40-intent eval runner, and GitHub/Render/Vercel deployments.
- **Human Decisions, Verification & Credentials**: Managed API keys locally in `.env` (excluded from Git via `.gitignore`), reviewed and steered UI/UX/voice-summary iterations, authorized GitHub/Render/Vercel account connections directly, and verified live builds and end-to-end tool execution.

# Whistle-Desk (`wacrm`) — Session Handoff

Generated: 2026-12-09 04:54 IST  
Workspace: `/home/abhi/Whistle-Desk`

---

## 1. Git Branch & Commit State

- **Active branch:** `whistle-desk-dev` at `bdd1f0d` (aligned with `feat/p2b-jobs-ui-and-takeover`; branched from `main` at `97f74e0`)
- **Feature branches present locally:**
  - `feat/p1a-strip-byok-ai` (`1059a77`)
  - `feat/p1b-field-service-schema` (`dc316ee`)
  - `feat/p2a-agent-api-and-outbox` (`1642a23`)
  - `feat/p2b-jobs-ui-and-takeover` (`bdd1f0d`)
- **Untracked local files:**
  - `n8n-wf1-dual-gate.json` (exported/working WF1 n8n workflow definition)
  - `n8n-wf2-lifecycle.json` (exported/working WF2 n8n workflow definition)
  - `HANDOFF.md` (this handoff document)
  - `scripts/onboard-tenant.ts` + `scripts/templates/{rourkela-ac-ro,real-estate-agency}.json` (Phase 6 tenant onboarding CLI & vertical templates)

### Session Commits (Chronological)

1. `1059a77` (`feat/p1a-strip-byok-ai`) — **Phase 1A: Strip Built-In BYOK AI & Knowledge Base**
   - Removed built-in BYOK AI settings, auto-reply webhook hook, AI draft reply UI, `/agents` playground/usage UI, and Knowledge Base CRUD/embeddings routes & libs (63 files, `-6,810` lines).
   - Preserved all existing migrations (`001`–`059`), `conversations.ai_autoreply_disabled`, no-code Automations, Flows, Meta WhatsApp webhook/signature verification, inbox manual replies, Kanban pipelines, broadcasts, and `/api/v1` compatibility.
2. `dc316ee` (`feat/p1b-field-service-schema`) — **Phase 1B: Field-Service & Outbox Database Schema**
   - Added `supabase/migrations/061_field_service_and_outbox.sql` and TypeScript domain types in `src/types/index.ts`.
3. `1642a23` (`feat/p2a-agent-api-and-outbox`) — **Phase 2A: Outbox Dispatch, Local n8n Allow-List, Atomic Slot RPC & Guarded Agent API**
   - Added `supabase/migrations/062_atomic_service_job_rpc.sql`.
   - Stamped inbound WhatsApp messages for outbox processing in `src/app/api/whatsapp/webhook/route.ts` and `src/lib/whatsapp/send-message.ts`.
   - Added `WEBHOOK_ALLOWED_PRIVATE_HOSTS` support to webhook SSRF checks (`src/lib/webhooks/ssrf.ts`, `deliver.ts`, `endpoints.ts`, `.env.local.example`).
   - Implemented `/api/v1/agent/queue`, `/api/v1/agent/context`, and `/api/v1/agent/action` (`src/lib/api/v1/agent.ts`).
4. `3fad056` (`feat/p2b-jobs-ui-and-takeover`) — **Phase 2B: Inbox AI Pause/Resume Bar, `/jobs` Schedule Page & Field-Service Settings**
   - Added explicit AI Pause/Resume API & Inbox banner (`PATCH /api/conversations/[id]/ai-status`, `src/components/inbox/message-thread.tsx`, `src/app/(dashboard)/inbox/page.tsx`).
   - Added `/jobs` page (`src/app/(dashboard)/jobs/page.tsx`), `GET/POST /api/jobs`, `PATCH /api/jobs/[id]`, and schedule helpers (`src/lib/field-service/schedule.ts`).
   - Added Field-Service Settings (`src/components/settings/field-service-settings.tsx`), catalog CRUD (`GET/POST /api/catalog`, `PATCH/DELETE /api/catalog/[id]`), extended `PATCH /api/account`, and updated i18n messages (`messages/{en,es,ko,pt}.json`).
5. `bdd1f0d` (`feat/p2b-jobs-ui-and-takeover`, `whistle-desk-dev`) — **Fix `POST /api/jobs` HTTP 500 & Logging**
   - Fixed `SQLSTATE 42883` (`function pg_catalog.coalesce(integer, integer) does not exist`) in `supabase/migrations/062_atomic_service_job_rpc.sql` by removing the `pg_catalog.` prefix on SQL grammar keywords `COALESCE(...)` and `GREATEST(...)` (plus `0::bigint` on `hashtextextended` and `pg_catalog.to_jsonb`).
   - Improved structured `[POST /api/jobs]` error logging and payload guards in `src/app/api/jobs/route.ts`.
   - Added regression tests in `src/app/api/jobs/route.test.ts` (unlinked walk-in jobs, 500 error logging, and static SQL regression guard for `062`).

---

## 2. Supabase Schema, Migrations & Auth Keys

### Migration `061` — `supabase/migrations/061_field_service_and_outbox.sql`
- **`accounts`**:
  - `service_pincodes TEXT[] NOT NULL DEFAULT '{}'`
  - `working_hours JSONB` (`{"timezone":"Asia/Kolkata","days":[...],"windows":[...],"max_jobs_per_window":2}`)
- **`messages`**:
  - `ai_dispatch_status TEXT DEFAULT NULL CHECK (ai_dispatch_status IN ('pending', 'processing', 'done', 'skipped'))`
  - Partial index `idx_messages_ai_dispatch_pending` on `messages (created_at) WHERE ai_dispatch_status = 'pending'`
- **`catalog`**:
  - Account-scoped service catalog (`name`, `description`, `job_mode` `'dispatch' | 'site_survey'`, `visiting_or_base_fee`, `fee_waived_on_service`, `requires_bill_or_photo`, `repeat_cycle_days`, `is_active`), `idx_catalog_account_active`, `set_updated_at` trigger, and RLS (`is_account_member` select, `admin` insert/update/delete).
- **`service_jobs`**:
  - Account-scoped scheduled jobs (`contact_id`, `conversation_id`, `catalog_id` nullable `ON DELETE SET NULL`, `job_mode`, `window_start`, `window_end`, `assigned_tech_name`, `address_text`, `pincode`, `location_lat`, `location_lng`, `equipment_summary`, `status`, `source`, `reminder_sent`, `notes`), indexes `idx_service_jobs_account_window`, `idx_service_jobs_reminders`, `idx_service_jobs_conversation`, `set_updated_at` trigger, and RLS (`is_account_member` select, `agent` write).
- **`public.redeem_invitation(TEXT)`**:
  - Updated to check `catalog` and `service_jobs` before deleting a solo user's old account.

### Migration `062` — `supabase/migrations/062_atomic_service_job_rpc.sql`
- Defines `public.create_service_job_atomic(...) RETURNS JSONB` with `SECURITY DEFINER SET search_path = ''`, `REVOKE ALL` from `PUBLIC`/`anon`/`authenticated`, `GRANT EXECUTE` exclusively to `service_role`.
- Validates window/enum inputs, takes `pg_advisory_xact_lock` per `(account_id, UTC minute)`, verifies account-scoped foreign keys (`contact_id`, `catalog_id`, `conversation_id` when non-null), enforces `ai_autoreply_disabled = false` when `p_require_ai_active = true`, validates `service_pincodes` and `working_hours->>'max_jobs_per_window'`, inserts into `public.service_jobs`, and returns `{"ok": true, "job": ...}` or error codes (`SLOT_FULL`, `OUT_OF_SERVICE_AREA`, `AI_PAUSED`, etc.).
- **Status:** The `bdd1f0d` version of `public.create_service_job_atomic` (`COALESCE` / `GREATEST`) is live and verified in Supabase (confirmed by Execution `#10`'s `CREATE_SERVICE_JOB` creating `service_jobs.id = d77de678-e6de-4b85-853f-2432dc0fe8d7`).

### Migration `063` — `supabase/migrations/063_agent_lifecycle_events.sql`
- Defines `public.agent_lifecycle_events` (`id`, `account_id`, `event_type` `'PRE_VISIT_REMINDER' | 'STALE_LEAD_NUDGE' | 'POST_SERVICE_FOLLOWUP'`, `entity_id`, `conversation_id`, `status` `'sent' | 'skipped'`, `skip_reason`, `message_id`, `created_at`, `UNIQUE (account_id, event_type, entity_id)`), RLS enabled + `REVOKE ALL` from `anon, authenticated`, partial index `idx_service_jobs_account_completed_updated`, and updated `public.redeem_invitation(TEXT)` to guard `agent_lifecycle_events`.
- **Status:** Live and verified in Supabase (`GET /rest/v1/agent_lifecycle_events` HTTP `200`, `GET /api/v1/agent/lifecycle-due` HTTP `200`).

### Environment & API Key Conventions (No Raw Secrets Stored)
- Core app env vars (configured locally in `.env.local`, documented in `.env.local.example`):
  - `NEXT_PUBLIC_SUPABASE_URL`
  - `NEXT_PUBLIC_SUPABASE_ANON_KEY`
  - `SUPABASE_SERVICE_ROLE_KEY`
  - `ENCRYPTION_KEY`
  - `META_APP_SECRET`
  - `WEBHOOK_ALLOWED_PRIVATE_HOSTS` (set when delivering Whistle-Desk outbound webhooks to local/Podman n8n HTTP/private hosts)
- Machine-to-machine auth (`/api/v1/*`):
  - Keys are generated in Whistle-Desk under **Settings → API keys** (`wacrm_live_...`), stored hashed in `api_keys`, and validated by `requireApiKey` in `src/lib/auth/api-context.ts` using `SUPABASE_SERVICE_ROLE_KEY`.

---

## 3. Key Files & API Routes

### Public Agent API (`Authorization: Bearer wacrm_live_...`)
- `src/app/api/v1/agent/queue/route.ts` — `GET /api/v1/agent/queue` (`conversations:read`)
- `src/app/api/v1/agent/context/route.ts` — `GET /api/v1/agent/context?conversation_id=<uuid>` (`conversations:read`) — returns conversation, contact, recent 12 messages, account `working_hours`/`service_pincodes`, active `catalog`, and next-7-day booked `service_jobs`.
- `src/app/api/v1/agent/action/route.ts` — `POST /api/v1/agent/action` — executes `MARK_DISPATCH_STATUS`, `SEND_REPLY`, `PAUSE_AND_ESCALATE`, `CREATE_SERVICE_JOB`, `MARK_REMINDER_SENT`.
- `src/app/api/v1/agent/lifecycle-due/route.ts` — `GET /api/v1/agent/lifecycle-due` (`conversations:read`) — returns deduplicated `PRE_VISIT_REMINDER`, `STALE_LEAD_NUDGE`, and `POST_SERVICE_FOLLOWUP` candidates.
- `src/app/api/v1/agent/lifecycle-send/route.ts` — `POST /api/v1/agent/lifecycle-send` (`messages:send`) — atomically reserves `agent_lifecycle_events`, enforces `ai_paused` / `window_closed_24h` skips, and sends WhatsApp session messages via `sendMessageToConversation`.
- `src/lib/api/v1/agent.ts` & `src/lib/api/v1/lifecycle.ts` — shared payload parsers, 24h window check, IST slot formatter, conflict helper.
- `src/lib/auth/api-context.ts` — `requireApiKey(request, scope)`.

### Webhook Ingestion & Outbound Delivery
- `src/app/api/whatsapp/webhook/route.ts` — Meta webhook verification & ingestion, outbox stamping, signed webhook dispatch.
- `src/lib/webhooks/ssrf.ts`, `src/lib/webhooks/deliver.ts`, `src/lib/webhooks/endpoints.ts` — HMAC webhook signing and `WEBHOOK_ALLOWED_PRIVATE_HOSTS` allow-listing.

### Dashboard Routes & UI (Supabase Cookie Auth)
- `src/app/api/conversations/[id]/ai-status/route.ts` — `PATCH /api/conversations/[id]/ai-status` (`agent+`), toggles `ai_autoreply_disabled` (clears `ai_handoff_summary` on resume; manual replies in inbox do NOT auto-pause AI).
- `src/components/inbox/message-thread.tsx` & `src/app/(dashboard)/inbox/page.tsx` — Inbox AI pause/resume banner.
- `src/app/api/jobs/route.ts` (`GET/POST /api/jobs`), `src/app/api/jobs/metrics/route.ts` (`GET /api/jobs/metrics` 30d ROI stats), `src/app/api/jobs/[id]/route.ts` (`PATCH /api/jobs/[id]`), `src/app/(dashboard)/jobs/page.tsx` (schedule + 4-card Owner ROI summary strip), `src/lib/field-service/schedule.ts`.
- `src/app/api/catalog/route.ts`, `src/app/api/catalog/[id]/route.ts`, `src/app/api/account/route.ts`, `src/components/settings/field-service-settings.tsx`.

---

## 4. Verification Status (Latest Working Tree on `whistle-desk-dev`)

- `npx tsc --noEmit` — passed (exit `0`)
- `npx vitest run src/lib/field-service/onboard-tenant.test.ts` — passed (`1` file, `5` tests)
- `npm test` — passed (`154` test files, `1657` tests)

---

## 5. Active n8n Status & Resume Plan

- **Status (Verified Live):**
  - **WF1:** Published workflow `fWS6gwzCqpGXFsCj` (`"Whistle-Desk WF1 - Dual-Gate AC & RO Engine"`, `active: true`, `versionId` / `activeVersionId`: `a218aa2a-b904-426c-a9c7-ee99446d0806`, `versionCounter: 17` in Podman n8n `http://127.0.0.1:5678`).
    - Meta webhook → Whistle-Desk → signed webhook → n8n HMAC → 2s Postgres debounce → `Fetch Agent Context` (HTTP 200) → `Entry Gate (gemini-decision-1)` → `Worker LLM (OpenRouter Qwen3.8 Omni Flash, reasoning.enabled=false)` → `Exit Gate (gemini-decision-1)` → `Execute Agent Action` (`SEND_REPLY` / `CREATE_SERVICE_JOB`) → live WhatsApp reply.
  - **WF2:** Published workflow `gtFfK4lceprhmVbc` (`"Whistle-Desk WF2 - Lifecycle & Reminder Engine"`, `active: true`, `versionId` / `activeVersionId`: `58cab46f-f664-486b-be78-df69fb480291`, `versionCounter: 1`, zero LLM nodes, exported to `n8n-wf2-lifecycle.json`).
    - `Every 15 Mins` → `Fetch Lifecycle Due` (`GET http://10.254.254.1:3000/api/v1/agent/lifecycle-due`, credential `rE7eIn2QrFoMPQk3`) → `Build Lifecycle Messages` → `Has Due Items?` → `Send Lifecycle Message` (`POST http://10.254.254.1:3000/api/v1/agent/lifecycle-send`, credential `rE7eIn2QrFoMPQk3`).
- **Permanent Static Host IP (`2026-12-10`):**
  - Created persistent NetworkManager dummy interface `whistle0` (connection `whistle-static`, `autoconnect: yes`) with static IP `10.254.254.1/32` so hotspot reconnects/reboots no longer break Podman `n8n` → Next.js `:3000`. Verified `podman exec n8n` reaches `http://10.254.254.1:3000/api/v1/agent/context` (`HTTP: 401`).
- **Latency & Duplicate-Booking Fixes Applied (`2026-12-10`):**
  - **OpenRouter reasoning disabled:** Verified via 1-shot test that `reasoning: { enabled: false }` on `qwen/qwen3.8-omni-flash` dropped `usage.completion_tokens_details.reasoning_tokens` to `0` (`21` completion tokens, `3,851 ms` round-trip vs `37,098 ms` / `1,656` reasoning tokens in Exec `#11`). Added to `workerBody` in `Route Entry Gate`.
  - **Debounce trimmed:** Updated `Wait 5s Debounce` parameters from default `5s` to `{ amount: 2, unit: "seconds" }`.
  - **Prompt duplicate-booking guard:** Updated `Route Entry Gate` system prompt + `userPayload` (now passes `latest_inbound`) so `CREATE_SERVICE_JOB` is only emitted when the latest inbound message explicitly requests/confirms a new unconfirmed booking, and greetings/follow-ups use `SEND_REPLY`.
  - **API duplicate-booking guard:** Updated `CREATE_SERVICE_JOB` in `src/app/api/v1/agent/action/route.ts` to enforce `AI_PAUSED` first and check `service_jobs` for an overlapping non-cancelled job on the same `conversation_id` (returning HTTP `200` with `deduplicated: true` and the existing job instead of inserting a duplicate).
  - **Supabase cleanup:** Deleted accidental duplicate job `45898032-9758-434d-8ab0-48a396773e85`; original job `d77de678-e6de-4b85-853f-2432dc0fe8d7` remains intact.
- **Phase 4, Phase 5 & Phase 6 Completed (`2026-12-10`, Phases 1–6 Complete):**
  - **Phase 4 (WF2 Lifecycle & Reminder Engine):** Applied Migration `063` (`agent_lifecycle_events`), implemented `GET /api/v1/agent/lifecycle-due` and `POST /api/v1/agent/lifecycle-send`, and published WF2 (`gtFfK4lceprhmVbc`, `activeVersionId: 58cab46f-f664-486b-be78-df69fb480291`).
  - **Phase 5 (Parallel Supabase Reads + `/jobs` ROI Strip):**
    - Parallelized all 5 independent reads in `src/app/api/v1/agent/context/route.ts` via `Promise.all` (preserving `404` precedence on missing/foreign conversations).
    - Extracted `resolveOwnedMessageIds` + `updateOwnedMessagesDispatchStatus` in `src/lib/api/v1/agent.ts` and parallelized pre-flight reads inside `SEND_REPLY`, `PAUSE_AND_ESCALATE`, and `CREATE_SERVICE_JOB` in `src/app/api/v1/agent/action/route.ts`.
    - Added `GET /api/jobs/metrics` (`src/app/api/jobs/metrics/route.ts` + `route.test.ts`) and rendered the 4-card Owner ROI & Automation Summary Strip (`Auto-Booked Jobs` + quoted ₹ value, `AI Replies Sent`, `Lifecycle Nudges Sent`, `Human Escalations`) on `/jobs` (`src/app/(dashboard)/jobs/page.tsx`).
  - **Phase 6 (10-Minute Tenant Onboarding CLI & Templates):**
    - Added `scripts/templates/rourkela-ac-ro.json` (`769001`–`769015`, Mon–Sat 09:00–20:00 IST, 6 AC/RO services) and `scripts/templates/real-estate-agency.json` (2BHK/3BHK Site Visit, Rental Property Tour, Commercial Space Inspection).
    - Added `scripts/onboard-tenant.ts` (validates template + target `account_id`, merges `service_pincodes`, updates `working_hours`, idempotently upserts `catalog` rows by case-insensitive name, and optionally mints a `wacrm_live_...` API key with `conversations:read` + `messages:send` via `--create-api-key`).
    - Added unit tests in `src/lib/field-service/onboard-tenant.test.ts`.
- **Cleanup Completed:** All 5 HTTP Request nodes fixed (clean single-scheme URLs + exact credential bindings, synced to `n8n-wf1-dual-gate.json`), inactive duplicate workflow `1uTV5VpJ86a9hA3E` deleted, `n8n-mcp` connected in `agy` CLI (note: `n8n-mcp` blocks `127.0.0.1:5678` under strict SSRF mode; direct n8n REST API `/api/v1` works).
  - `Fetch Agent Context` → `=http://10.254.254.1:3000/api/v1/agent/context?conversation_id={{ $json.conversation_id }}` (`Whistle-Desk Agent API`, `rE7eIn2QrFoMPQk3`)
  - `Entry Gate (gemini-decision-1)` → `https://generativelanguage.googleapis.com/v1beta/decisions` (`Gemini API Key`, `LiFvKTjfoEJU47IE`)
  - `Worker LLM (OpenRouter)` → `https://openrouter.ai/api/v1/chat/completions`, `HTTP-Referer: https://whistle-desk.local`, `X-Title: Whistle-Desk` (`OpenRouter API`, `taCkBfSht8BMqRV5`)
  - `Exit Gate (gemini-decision-1)` → `https://generativelanguage.googleapis.com/v1beta/decisions` (`Gemini API Key`, `LiFvKTjfoEJU47IE`)
  - `Execute Agent Action` → `http://10.254.254.1:3000/api/v1/agent/action` (`Whistle-Desk Agent API`, `rE7eIn2QrFoMPQk3`)
- **Startup Checklist:**
  1. Start `npm run dev`, Cloudflare tunnel, and confirm Podman (`postgres`, `n8n`) are running.
  2. `whistle0` (`10.254.254.1/32` via `whistle-static`) is persistent and autoconnects on boot — no hotspot IP updates required.
- **Exact Next Steps:**
  1. Test/verify live atomic booking (`CREATE_SERVICE_JOB`) via WhatsApp with full address, saved pincode, equipment, and future slot → verify the scheduled job on `/jobs` (Exec `#10` already created `d77de678-e6de-4b85-853f-2432dc0fe8d7`; verify it in `/jobs` UI and test additional cases).
  2. Test zero-compute ack skip (`ok`/`thanks` → `MARK_DISPATCH_STATUS: skipped`) and `PAUSE_AND_ESCALATE` handoff (human/angry request).

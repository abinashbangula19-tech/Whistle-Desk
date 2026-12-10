# Whistle-Desk

AI-first WhatsApp CRM, booking coordinator, and field-service dispatch desk built for local Indian AC & Water Purifier (RO) service shops.

Whistle-Desk connects customers on WhatsApp directly to your shop's service catalog, serviceable pincodes, and arrival slots—handling Hinglish/English booking inquiries via a guarded dual-gate n8n agent while keeping human owners one tap away from takeover and technician dispatch.

---

## Tech Stack

- **Web App & API:** Next.js 16, React 19, TypeScript, Tailwind CSS v4
- **Database, Auth & Realtime:** Supabase (Postgres, RLS, Auth, Realtime, Storage)
- **Messaging:** Official Meta WhatsApp Cloud API (`GET`/`POST` webhooks, session messages, media, interactive buttons/lists, templates)
- **AI & Lifecycle Orchestration:** Self-hosted n8n (`n8n-wf1-dual-gate.json` + `n8n-wf2-lifecycle.json`), Gemini Decision Gates, and OpenRouter (`xiaomi/mimo-v2.6-flash-mopd`)

---

## Implemented Modules

- **Obsidian & Zinc Design System ([DESIGN.md](./DESIGN.md)):** High-contrast monochrome light-first UI (`#FAFAFA` canvas, `#FFFFFF` elevated cards, `#18181B` primary ink, `#09090B` dark companion) with semantic Emerald / Amber / Rose status indicators and `tabular-nums` alignment across prices, counts, pincodes, and timestamps.
- **Mobile-Ready Shared Inbox (`/inbox`):** Single-pane master-detail flow on `< md` screens with a `100dvh`-safe sticky composer, crisp slate skeletons, live **AI Active / AI Paused** status badges on conversation rows and chat headers, and an instant optimistic takeover toggle with rollback on failure.
- **Schedule, Dispatch & Owner ROI Board (`/jobs`):**
  - **4-Card 30-Day Owner ROI Strip:** Auto-Booked Jobs (+ quoted `₹` value), AI Replies Sent, Lifecycle Nudges Sent, and Human Escalations.
  - **Responsive Dispatch Board:** Thumb-friendly mobile job cards and full desktop table with IST arrival windows, catalog `₹` fees, optimistic status pills (`scheduled`, `en_route`, `completed`, `cancelled`), inline technician assignment, and one-tap **Call (`tel:`)** & **WhatsApp (`wa.me`)** buttons.
  - **Atomic Guardrails:** Server-side duplicate-booking prevention, slot-capacity enforcement, and serviceable pincode verification via `create_service_job_atomic`.
- **Dual-Gate AI Agent Workflow ([n8n-wf1-dual-gate.json](./n8n-wf1-dual-gate.json)):**
  - HMAC-SHA256 webhook verification (`X-Wacrm-Signature`), 2-second Postgres debounce, and context hydration via `GET /api/v1/agent/context`.
  - Gemini Decision Entry Gate + OpenRouter worker (`xiaomi/mimo-v2.6-flash-mopd`) + conditional Exit Gate (`Needs Exit Gate?` runs Gemini safety/hallucination checks on `CREATE_SERVICE_JOB` and `PAUSE_AND_ESCALATE`, bypassing the extra hop for plain `SEND_REPLY`) + guarded execution via `POST /api/v1/agent/action`.
- **Zero-LLM Lifecycle Engine ([n8n-wf2-lifecycle.json](./n8n-wf2-lifecycle.json)):** Scheduled 15-minute runner for `PRE_VISIT_REMINDER`, `STALE_LEAD_NUDGE`, and `POST_SERVICE_FOLLOWUP` using idempotent `GET /api/v1/agent/lifecycle-due` and `POST /api/v1/agent/lifecycle-send`.
- **10-Minute Tenant Onboarding CLI ([scripts/onboard-tenant.ts](./scripts/onboard-tenant.ts)):** Idempotently configures shop working hours, serviceable pincodes, and service catalog items—and optionally mints a scoped `conversations:read` / `messages:send` API key—from templates ([scripts/templates/rourkela-ac-ro.json](./scripts/templates/rourkela-ac-ro.json), [scripts/templates/real-estate-agency.json](./scripts/templates/real-estate-agency.json)).
- **Core CRM & Multi-User Workspace:** Dashboard overview, Contacts, Pipelines, Broadcasts, Notifications, and role-based access control (`owner`, `admin`, `agent`, `viewer`) in Settings.

---

## Quick Start

### 1. Configure Environment & Database

```bash
cp .env.local.example .env.local
```

Fill in your Supabase (`NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`), Meta WhatsApp Cloud API, and webhook encryption variables inside `.env.local`, and apply the SQL migrations in `supabase/migrations/` to your Supabase project.

### 2. Install, Build & Run

```bash
npm install
npm run build && npm run start
```

For local development with hot reload:

```bash
npm run dev
```

### 3. Onboard a Shop Tenant

Seed working hours, pincodes, catalog items, and mint an API key for n8n in one command:

```bash
npx tsx scripts/onboard-tenant.ts \
  --account-id <ACCOUNT_UUID> \
  --config scripts/templates/rourkela-ac-ro.json \
  --create-api-key
```

### 4. Import n8n Workflows

1. Import [n8n-wf1-dual-gate.json](./n8n-wf1-dual-gate.json) (and optionally [n8n-wf2-lifecycle.json](./n8n-wf2-lifecycle.json)) into your self-hosted n8n instance.
2. Replace `REPLACE_WITH_WEBHOOK_SECRET` in the `Compute HMAC` node with your outbound webhook secret, and bind your n8n credentials (Whistle-Desk Bearer API key, OpenRouter API key, Gemini API key, and Postgres connection).
3. Publish and activate the workflow(s).

### 5. Verify Typecheck & Tests

```bash
npm run typecheck
npm test
```

---

## License & Attribution

Licensed under the [MIT License](./LICENSE).

Whistle-Desk is a fork of [ArnasDon/wacrm](https://github.com/ArnasDon/wacrm), customized for AI-assisted WhatsApp customer support and field-service dispatch.

# Whistle-Desk — Session Handoff (Dec 13, 2026)

Workspace: `/home/abhi/Whistle-Desk`

---

## 1. Current Snapshot & Verification Baseline

- **Branch:** `feat/real-estate-v2` (branched off `whistle-desk-dev` at `73b3717`; prior AC/RO pilot tagged `v1.1-ac-ro-pilot`)
- **Latest Commit:** `243c578` (`feat(real-estate): add direct media uploads, Google Maps resolver, and mobile responsive UI`)
- **Recent Commits (`git log -n 5`):**
  - `243c578` — `feat(real-estate): add direct media uploads, Google Maps resolver, and mobile responsive UI`
  - `ad2b164` — `feat(real-estate): add OpenUI Copilot, WF1 real estate pivot, and WhatsApp media/location dispatch`
  - `b18ddb7` — `feat(ui): rebuild Whistle-Desk in Atelier editorial theme with /properties and Site Visits desk`
  - `2c03e04` — `feat(real-estate): add migration 064, property/visit API fields, and Rourkela v2 seed`
  - `73b3717` (`whistle-desk-dev`) — `docs: add v1.1-ac-ro-pilot session handoff checkpoint`
- **Verification Baseline:**
  - `npm run lint` — `0` errors
  - `npx tsc --noEmit` — `0` errors (exit `0`)
  - `npm test` — `163` test files / `1,701` tests passing (including 4-locale i18n parity and middleware route protection checks)
- **Local Boot Instructions:**
  1. **App Server (port `3000`):** Run `npm run build && npm run start` (uses `.env.local` for Supabase, Meta WhatsApp Cloud API config, and `OPENROUTER_API_KEY` for the Broker Copilot).
  2. **n8n Engine (`http://127.0.0.1:5678`):** Start local n8n; workflow `fWS6gwzCqpGXFsCj` is active and points to the local webhook/action endpoints.
  3. **Tunnel / Network Note:** Expose port `3000` over HTTPS when testing live Meta WhatsApp webhooks. If campus Wi-Fi blocks tunnel traffic or upstream webhook/OpenRouter requests, switch to a mobile hotspot.

---

## 2. What Was Built & Verified Live

- **Database & Storage:**
  - [064_real_estate_columns.sql](./supabase/migrations/064_real_estate_columns.sql) adds 8 nullable property columns on `public.catalog` (`bhk`, `budget_inr`, `locality`, `listing_type`, `property_type`, `area_sqft`, `thumbnail_url`, `rera_id`) plus `visit_status` and `lead_temperature` on `public.service_jobs`.
  - [065_property_media_location.sql](./supabase/migrations/065_property_media_location.sql) adds `video_url`, `google_maps_url`, `location_lat`, and `location_lng` on `public.catalog`.
  - Seeded 6 Rourkela listings and 15 serviceable pincodes (`769001`–`769015`) from [rourkela-real-estate-v2.json](./scripts/templates/rourkela-real-estate-v2.json) into account `80e67342-2091-46f8-833d-a1ab67183953`.
  - Created public Supabase Storage bucket `property-media` hosting a Meta-compliant H.264/AAC walkthrough MP4 (`walkthroughs/rourkela-property-walkthrough.mp4`).

- **Atelier UI & Mobile Overhaul:**
  - Replaced the dark SaaS look with the light-first **Atelier Alabaster** Architectural Editorial theme in [DESIGN.md](./DESIGN.md), [src/lib/themes.ts](./src/lib/themes.ts) (`DEFAULT_THEME = "atelier"`, `STORAGE_KEY = "wacrm.theme.v3"`, `#F7F5F0` canvas, `#14453D` forest emerald, `#B4652D` terracotta highlight), [src/app/globals.css](./src/app/globals.css), and [src/app/layout.tsx](./src/app/layout.tsx) (`Instrument_Serif` + `tabular-nums`).
  - Built photo-led inventory gallery at [src/app/(dashboard)/properties/page.tsx](./src/app/(dashboard)/properties/page.tsx) (protected in [src/middleware.ts](./src/middleware.ts)) and redesigned the `/jobs` Site Visits desk at [src/app/(dashboard)/jobs/page.tsx](./src/app/(dashboard)/jobs/page.tsx) with an Editorial Ledger Strip, single interactive `visit_status` dropdown, `lead_temperature` badge, and inline `assigned_broker` input.
  - Applied `360px–430px` mobile responsive fixes across [src/components/layout/header.tsx](./src/components/layout/header.tsx), [src/components/layout/sidebar.tsx](./src/components/layout/sidebar.tsx), [src/app/(dashboard)/inbox/page.tsx](./src/app/(dashboard)/inbox/page.tsx), [src/components/inbox/message-thread.tsx](./src/components/inbox/message-thread.tsx), [src/components/inbox/message-composer.tsx](./src/components/inbox/message-composer.tsx) (single-row WhatsApp-style composer with far-right Send button and safe-area padding), full-width mobile `SheetContent` drawers, `/jobs`, and `/properties`, with strict 4-locale parity across `messages/{en,es,pt,ko}.json`.

- **Broker-Friendly Listing Intake:**
  - Direct upload endpoint [src/app/api/properties/upload/route.ts](./src/app/api/properties/upload/route.ts) (`admin+`): validates MIME type, magic bytes, and Meta size caps (`5 MB` image / `16 MB` MP4), storing assets in `property-media/<account_id>/<kind>/<uuid>.<ext>`.
  - SSRF-safe Google Maps link resolver [src/app/api/properties/resolve-map/route.ts](./src/app/api/properties/resolve-map/route.ts): extracts `location_lat`/`location_lng` from full Google Maps URLs and allowlisted short links (`maps.app.goo.gl`, `goo.gl/maps`).
  - Wired into the Add/Edit Property slide-over drawer in [src/app/(dashboard)/properties/page.tsx](./src/app/(dashboard)/properties/page.tsx) with progress bars, previews, and a `Location pinned` status pill.

- **OpenUI Broker Copilot:**
  - Powered by `@openuidev/react-lang@1.3.0` and `zod@4.3.6`, exposed via [src/components/real-estate/broker-copilot-drawer.tsx](./src/components/real-estate/broker-copilot-drawer.tsx) and strictly isolated to the dashboard slide-over drawer.
  - Backed by [src/app/api/copilot/openui/route.ts](./src/app/api/copilot/openui/route.ts) (authenticated, `account_id`-scoped live context, `xiaomi/mimo-v2.6-flash-mopd` via `OPENROUTER_API_KEY`) and 5 Atelier components (`PropertyMatchCard`, `LeadScorecard`, `BudgetComparisonTable`, `SiteVisitProposal`, `FollowUpDraftCard` + `CopilotSection`) in [src/lib/openui/real-estate-library.tsx](./src/lib/openui/real-estate-library.tsx).

- **Live n8n WF1 & WhatsApp Media/Location Dispatch:**
  - Live n8n workflow `fWS6gwzCqpGXFsCj` (`"Whistle-Desk WF1 - Dual-Gate Real Estate Engine"`, `active: true`, `versionCounter: 24`, `activeVersionId: cda2c247-9bf5-4bd8-8334-079b5a9adb7c`; sanitized backup in [n8n-wf1-dual-gate.json](./n8n-wf1-dual-gate.json)) preserves the 2s debounce wait, `xiaomi/mimo-v2.6-flash-mopd`, and `Needs Exit Gate?` bypass on plain `SEND_REPLY`.
  - Catalog-verified `image`, `video`, and `location` pin `attachments` dispatched through [src/lib/whatsapp/send-message.ts](./src/lib/whatsapp/send-message.ts) and [src/app/api/v1/agent/action/route.ts](./src/app/api/v1/agent/action/route.ts) were verified end-to-end on WhatsApp.

---

## 3. Explicit Decisions & Scope Guardrails

- Client-side WhatsApp interactive buttons/list menus (Option A) are intentionally skipped for now.
- Legacy templates [scripts/templates/rourkela-ac-ro.json](./scripts/templates/rourkela-ac-ro.json) and [scripts/templates/real-estate-agency.json](./scripts/templates/real-estate-agency.json) remain untouched; existing `NODE_ENV === 'test'` bypasses on 60s in-memory caches stay intact so tests remain deterministic.
- Keep property media on Supabase Storage (`property-media`) for MVP; defer Cloudflare R2 migration until scaling past 1 GB.
- Never commit `.env*` files or any raw API keys, webhook signing secrets, or auth tokens—always sanitize and regex-scan exported workflows and docs before committing.

---

## 4. Next Session Starting Point

1. Do a quick `375px` mobile visual check on `/inbox`, `/jobs`, and `/properties` (including the Add/Edit Property and Broker Copilot drawers) against the production build on port `3000`.
2. Record the 1–2 minute Real Estate product demo video showing live WhatsApp qualification + property image/video/location dispatch + site visit booking → `/jobs`, `/properties`, and Broker Copilot.
3. Start pilot outreach to 5–20-person Rourkela real estate agencies.

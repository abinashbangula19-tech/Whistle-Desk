# Whistle-Desk — Checkpoint Handoff (Dec 11, 2026)

Workspace: `/home/abhi/Whistle-Desk`

---

## 1. Repo & Release State

- **GitHub Repository:** `abinashbangula19-tech/Whistle-Desk` (default branch switched to `whistle-desk-dev`)
- **Latest Pushed Tag:** `v1.1-ac-ro-pilot` (`a09d8a5`)
- **Verification Baseline:** `npx tsc --noEmit` (exit `0`), `npm test` (155 test files, 1,663 tests passing)
- **Recent Commits (`git log -n 5`):**
  - `bdd1f78` (`HEAD -> whistle-desk-dev`, `origin/whistle-desk-dev`) — `docs: update README for Whistle-Desk`
  - `a09d8a5` (`tag: v1.1-ac-ro-pilot`, `origin/main`, `main`) — `chore(n8n): export updated WF1 (2s debounce, mimo-v2.6, exit-gate bypass)`
  - `e15a5f3` — `perf(whatsapp): parallelize webhook/action IO and add 60s TTL caches`
  - `faa7f7f` — `feat(ui): rebrand to Whistle-Desk, Obsidian & Zinc theme, and mobile UX`
  - `24cea58` (`tag: v1.0-ac-ro-pilot`) — `feat: complete dual-gate WhatsApp AI operations engine (phases 1-6)`

---

## 2. Completed Milestones

- **UI & Rebrand:**
  - Rolled out the **Obsidian & Zinc** modern SaaS design system across [DESIGN.md](./DESIGN.md), [src/lib/themes.ts](./src/lib/themes.ts) (`DEFAULT_THEME = "obsidian"`, `STORAGE_KEY = "wacrm.theme.v2"`), [src/app/globals.css](./src/app/globals.css), [src/app/layout.tsx](./src/app/layout.tsx), [src/components/brand/whistle-mark.tsx](./src/components/brand/whistle-mark.tsx), [src/app/icon.tsx](./src/app/icon.tsx), [src/components/layout/sidebar.tsx](./src/components/layout/sidebar.tsx), and [src/components/layout/header.tsx](./src/components/layout/header.tsx).
  - Upgraded mobile UX on `/inbox` (responsive `< md` master-detail, `100dvh` sticky composer, optimistic AI pause/resume toggle, skeleton loaders) and `/jobs` (2x2 ROI strip, mobile job cards, optimistic status pills, one-tap Call & WhatsApp actions).
  - Removed `CampaignsCard` from rendered [src/app/(dashboard)/dashboard/page.tsx](./src/app/(dashboard)/dashboard/page.tsx) JSX while preserving underlying API routes, DB tables, and locale keys.

- **Latency Optimization (~20s → ~13s E2E on live WhatsApp):**
  - Parallelized independent DB & Meta API I/O (`Promise.all`) across [src/app/api/whatsapp/webhook/route.ts](./src/app/api/whatsapp/webhook/route.ts), [src/lib/whatsapp/send-message.ts](./src/lib/whatsapp/send-message.ts), and [src/app/api/v1/agent/action/route.ts](./src/app/api/v1/agent/action/route.ts), adding `[perf:wa-inbound]` and `[perf:agent-action]` timing logs.
  - Added 60-second in-memory TTL caches (all bypassed when `NODE_ENV === 'test'`) in:
    - [src/lib/auth/api-context.ts](./src/lib/auth/api-context.ts) — caches active API key lookup by hash alongside non-blocking fire-and-forget `touchLastUsed`.
    - [src/app/api/whatsapp/webhook/route.ts](./src/app/api/whatsapp/webhook/route.ts) — `whatsappConfigCache` keyed by `phone_number_id`.
    - [src/lib/webhooks/deliver.ts](./src/lib/webhooks/deliver.ts) — `endpointsCache` keyed by `accountId:event` with failure eviction.

- **Live n8n WF1 (`fWS6gwzCqpGXFsCj`):**
  - Active and published (`versionCounter: 22`, `activeVersionId: 3190fad2-37fc-4394-9a9c-1f122c5cf2ae`, `nodeCount: 19`).
  - Wait debounce set to `2s`; Worker LLM set to `xiaomi/mimo-v2.6-flash-mopd` (`timeout: 25000`, `retryOnFail: true`, `maxTries: 2`).
  - Added `Needs Exit Gate?` IF node after `Parse Worker & Prep Exit Gate` to skip `Exit Gate (gemini-decision-1)` on plain `SEND_REPLY` turns while keeping it on `CREATE_SERVICE_JOB` and `PAUSE_AND_ESCALATE`.
  - Secret-scrubbed export committed to [n8n-wf1-dual-gate.json](./n8n-wf1-dual-gate.json).

- **Tenant Seeding & Live Verification:**
  - Seeded account `80e67342-2091-46f8-833d-a1ab67183953` using [scripts/templates/rourkela-ac-ro.json](./scripts/templates/rourkela-ac-ro.json) (16 Rourkela pincodes + 6 AC/RO catalog items) and verified live end-to-end WhatsApp booking on `/jobs`.

---

## 3. Tried & Rejected (Do Not Revert To)

- `qwen/qwen3.8-omni-flash` — slow ~5.3s Alibaba upstream route.
- `meta/muse-ember-1.1:free` — OpenRouter HTTP 400 (`Reasoning is mandatory for this endpoint and cannot be disabled`).
- `nvidia/nemotron-3.5-super-vl` — transient TLS socket aborts (`Error: aborted`).

---

## 4. Constraints / Do Not Break

- Keep the `NODE_ENV === 'test'` bypass intact on all 60-second in-memory caches so unit tests remain deterministic.
- Never commit `.env*` files or real `whsec_*`, `wacrm_live_*`, `sk-or-*`, or `AIza*` keys—always sanitize and regex-scan before committing exports like [n8n-wf1-dual-gate.json](./n8n-wf1-dual-gate.json).

---

## 5. Immediate Next Steps

1. Clear the leftover upstream homepage URL on GitHub (`gh repo edit abinashbangula19-tech/Whistle-Desk --homepage ""`; [README.md](./README.md) is already rewritten and committed at `bdd1f78`).
2. Record and publish the 75–90s product demo video showing live WhatsApp booking → `/jobs` + mobile Inbox takeover.
3. Finalize Rourkela AC/RO pilot pricing and begin shop outreach.

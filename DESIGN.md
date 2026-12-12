# Whistle-Desk — Atelier Architectural Editorial Design System

## 1. Design Philosophy
Whistle-Desk is an Indian Real Estate WhatsApp AI CRM, photo-led Property Inventory desk, and Site Visits console. The light-first **Atelier** Architectural Editorial system pairs warm alabaster paper surfaces, hairline architectural rules, and restrained serif display headings with deep forest emerald and terracotta accents—giving property photography, Indian currency figures, and high-intent buyer leads clear editorial hierarchy without neon glows or heavy gradients.

---

## 2. Color Palette & Surface Hierarchy

### Light Mode (Default — `html[data-mode="light"]`)
| Token | Hex | Role |
|---|---|---|
| `--background` | `#F7F5F0` | Warm alabaster app canvas behind ledger strips, property cards, and tables |
| `--card` / `--popover` | `#FFFFFF` | Crisp elevated surfaces with `1px` hairline `#E4DFD5` border |
| `--sidebar` | `#F2EFE9` | Calm warm-stone left navigation rail separated by `--sidebar-border` (`#E4DFD5`) |
| `--card-2` / `--muted` | `#EFECE6` | Recessed wells, photo placeholders, and subtle hover surfaces |
| `--border` / `--input` | `#E4DFD5` | Hairline `1px` architectural dividers |
| `--foreground` | `#161513` | Warm charcoal primary ink for headings and operational values |
| `--muted-foreground` | `#6B665E` | Muted stone ink for micro-labels, metadata, and timestamps |

### Brand Accent & Warm Highlight (`html[data-theme="atelier"]` — Default)
| Token | Hex | Role |
|---|---|---|
| `--primary` | `#14453D` | Deep forest emerald for primary actions, confirmed states, and `BUY` badges |
| `--primary-hover` | `#0F352F` | Deepened forest emerald on hover |
| `--primary-foreground` | `#FFFFFF` | High-contrast white ink on primary controls |
| `--primary-soft` / `--primary-soft-2` | `#EAF1EE` / `#D4E4DD` | Tinted emerald badges and active selection wells |
| `--terracotta` | `#B4652D` | Warm terracotta highlight for **Hot** leads, shortlisted visits, and `RENT` tags |
| `--terracotta-soft` | `#F9EFE7` | Subtle warm tint behind terracotta status pills |

### Optional Dark Mode & Obsidian Theme (`html[data-mode="dark"]` / `data-theme="obsidian"`)
- `"obsidian"` remains available as an optional monochrome/dark companion theme (`html[data-theme="obsidian"]` paired with `html[data-mode="dark"]`, `#09090B` canvas / `#111113` cards / `#27272A` borders).
- `"atelier"` dark mode pairs `#09090B` surfaces with `#4EA898` emerald and `#D98A54` terracotta.

---

## 3. Typography, Numerics & Editorial Patterns
- **Display Serif (`--font-display`):** `Instrument_Serif` (weight `400`, loaded via `next/font/google`) for page titles, ledger KPI figures, and hero ₹ pricing.
- **UI Sans (`--font-sans`):** `Inter`, antialiased, clean tracking for tables, forms, drawers, and WhatsApp transcripts.
- **Numeric alignment:** Apply `tabular-nums` to all `₹` prices (`₹68.5 L`, `₹1.45 Cr`, `₹18,000/mo`), `sq.ft.` carpet areas, pincodes, and visit arrival windows.
- **Editorial Ledger Strip:** Single full-width hairline-bordered `4`-column horizontal strip (`divide-x border-border`) with uppercase micro-labels (`tracking-[0.12em]`) and serif figures—zero corner icon boxes.
- **Photo-Led Cards & Rows:** `16:10` architectural cover photos on `/properties` and `4:3` rounded thumbnails on `/jobs` with graceful `Building2` architectural fallback.

---

## 4. Compatibility & Guardrails
- Keep `color-scheme` synchronized (`light` / `dark`) and `accent-color: var(--primary)` on `html`.
- Default theme preference is stored under `wacrm.theme.v3` (`atelier`) so existing browsers upgrade cleanly from `v2`; mode stays under `wacrm.mode` (`light`).
- **UI-only branding rule:** Never rename internal DB tables (`catalog`, `service_jobs`), API paths (`/api/jobs`, `/api/catalog`), webhook headers (`X-Wacrm-Signature`), or the `wacrm_live_` API key prefix.

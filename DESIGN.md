# Whistle-Desk — Obsidian & Zinc Design System

## 1. Design Philosophy
Whistle-Desk is an operational WhatsApp inbox, AI booking coordinator, and field-service dispatch console for local service teams. The **Obsidian & Zinc** modern SaaS system keeps all structural chrome crisp, monochrome, and distraction-free so customer threads, booking slots, and semantic statuses stand out immediately.

---

## 2. Color Palette & Surface Hierarchy

### Light Mode (Default — `html[data-mode="light"]`)
| Token | Hex | Role |
|---|---|---|
| `--background` | `#FAFAFA` | Subtle off-white app canvas behind cards and tables |
| `--card` / `--popover` | `#FFFFFF` | Elevated cards with hairline `#E4E4E7` border and `shadow-[0_1px_2px_rgba(0,0,0,0.04)]` |
| `--sidebar` | `#F4F4F5` | Crisp zinc left navigation rail separated by `--sidebar-border` (`#E4E4E7`) |
| `--card-2` / `--muted` | `#F4F4F5` | Recessed input wells and subtle hover surfaces |
| `--border` / `--input` | `#E4E4E7` | Hairline 1px structural dividers |
| `--foreground` | `#09090B` | Primary obsidian ink for headings and operational values |
| `--muted-foreground` | `#71717A` | Secondary labels, timestamps, and metadata |

### Primary Actions & Active Navigation (`html[data-theme="obsidian"]`)
| Token | Hex | Role |
|---|---|---|
| `--primary` | `#18181B` | Primary obsidian buttons and high-emphasis actions |
| `--primary-hover` | `#27272A` | Primary button hover fill |
| `--primary-foreground` | `#FFFFFF` | High-contrast white ink on obsidian controls |
| `--primary-soft` / `--primary-soft-2` | `#F4F4F5` / `#E4E4E7` | Neutral pill containers and selected borders |
| Active Sidebar Item | `#FFFFFF` + hairline shadow | Elevated crisp card pill (`text-[#09090B]`) on the `#F4F4F5` rail |

### Dark Mode Companion (`html[data-mode="dark"]`)
| Token | Hex | Role |
|---|---|---|
| `--background` / `--sidebar` | `#09090B` | Deep obsidian canvas |
| `--card` / `--popover` | `#111113` | Elevated dark surfaces with hairline `#27272A` borders |
| `--muted` / `--secondary` | `#18181B` | Dark recessed wells & hover surfaces |
| `--border` / `--input` | `#27272A` | Subtle dark structural dividers |
| `--primary` (dark obsidian) | `#FAFAFA` | Crisp light action buttons (`#09090B` text, `#E4E4E7` hover) |

### Semantic Status Discipline
All chrome stays strictly neutral; color is reserved for high-signal semantic status badges and dots paired with text labels or icons (WCAG 1.4.1):
- **Active / Completed (Emerald):** `#10B981` (`--status-active` / `--status-good`), paired with `#047857` / `dark:text-emerald-400` badges
- **Scheduled / Pending (Amber):** `#F59E0B` (`--status-pending` / `--status-warning`), paired with `#B45309` / `dark:text-amber-400` badges
- **AI Paused / Escalated (Rose):** `#F43F5E` (`--status-escalated` / `--status-critical`), paired with `#BE123C` / `dark:text-rose-400` badges

---

## 3. Typography, Radii & Elevation
- **Font family:** `Inter` (`--font-sans`), antialiased, `tracking-tight` on headings, titles, and KPI figures.
- **Numeric alignment:** Apply `tabular-nums` to KPI numbers, quoted `₹` amounts, unread counts, arrival windows, pincodes, and message timestamps.
- **Radii & Elevation:** Crisp `rounded-lg` buttons/nav pills, `rounded-xl` cards with hairline `1px` `--border` and light-mode `shadow-[0_1px_2px_rgba(0,0,0,0.04)]` (`dark:shadow-none`).

---

## 4. Brand Mark & Shell Layout
- **Brand Mark (`WhistleMark`):** Sharp `#18181B` rounded badge housing a crisp white geometric whistle SVG with a `#10B981` emerald live-accent dot ([whistle-mark.tsx](file:///home/abhi/Whistle-Desk/src/components/brand/whistle-mark.tsx) and [icon.tsx](file:///home/abhi/Whistle-Desk/src/app/icon.tsx)).
- **Desktop Shell (`lg+`):** Fixed `240px` (`w-60`) `#F4F4F5` sidebar (or `#09090B` in dark mode), `56px` (`h-14`) header bar, and scrollable `#FAFAFA` canvas.
- **Mobile Shell (`< lg`):** Sticky top bar with `40×40` (`h-10 w-10`) menu button, `100dvh` height handling, and slide-over navigation drawer.

---

## 5. Compatibility & Guardrails
- Keep `color-scheme` synchronized (`light` / `dark`) and `accent-color: var(--primary)` on `html`.
- Default theme preference is stored under `wacrm.theme.v2` (`obsidian`) so existing browsers upgrade cleanly; mode stays under `wacrm.mode` (`light`).
- **UI-only branding rule:** Never rename internal DB tables, env vars, webhook headers (`X-Wacrm-Signature`), or the `wacrm_live_` API key prefix.

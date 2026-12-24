# DESIGN.md — jayptl.me (Engineer Notebook)

Canonical design contract for `jayptl.me` on `dj/features`. All pages, components, and the live `/design-system` visual showcase (`pages/design-system.html`) follow these tokens and rules.

> Internal repository contract: excluded from `dist/` via `scripts/build.js`.

---

## 1. Visual identity and theme separation

- **Aesthetic**: Engineer Notebook — calm, handmade, drafting-desk clarity with doodle annotations and real-data HUD accents.
- **Strict theme separation**: Two committed color ramps, one per theme, never mixed across themes.
  - **Light theme**: Skeuomorphic / porcelain clay surfaces on the **blue** ramp.
  - **Dark theme**: Liquid glass surfaces on the **turquoise** ramp (the repository's single permitted glass-card exception).
- **No invented colors or fonts**: Reuse the documented ramps, neutral scale, and self-hosted Engineer Notebook fonts. Every color ships light and dark values together.

---

## 2. Color tokens

### 2.1 Light blue ramp (`css/base/variables.css`)

| Token | Hex | Usage |
| --- | --- | --- |
| `--primary-50` | `#e3f2fd` | Soft tint wash (`--theme-accent-soft`) |
| `--primary-100` | `#bbdefb` | Light highlight (`--theme-primary-light`) |
| `--primary-200` | `#90caf9` | Secondary tint |
| `--primary-300` | `#64b5f6` | Mid-light accent |
| `--primary-400` | `#42a5f5` | Gradient end / glow |
| `--primary-500` | `#2196f3` | Core blue (`--theme-icon`, `--hud-bracket`, RGB `33, 150, 243`) |
| `--primary-600` | `#1976d2` | WCAG AA blue (`--theme-icon-hover`, RGB `25, 118, 210`) |
| `--primary-700` | `#1976d2` | WCAG AA deepened stop |
| `--primary-800` | `#1565c0` | Light primary text/CTA (`--theme-primary`, `--theme-accent`, `--hud-label`, `--sf-accent`) |
| `--primary-900` | `#0d47a1` | Hover / active blue (`--theme-primary-hover`, `--theme-primary-active`) |

### 2.2 Dark turquoise ramp and dark remap (`css/base/variables.css`)

| Token | Hex | Usage |
| --- | --- | --- |
| `--accent-50` | `#e0f7f9` | Ultra light tint |
| `--accent-100` | `#b3edf2` | Very light |
| `--accent-200` | `#80e2ea` | Active accent (`--theme-primary-active`) |
| `--accent-300` | `#4dd6e2` | High-contrast dark accent (`--hud-label`, `--sf-accent`, `--theme-primary-hover`) |
| `--accent-400` | `#26c9d8` | Core dark primary (`--theme-primary`, `--theme-icon`, `--hud-bracket`, RGB `38, 201, 216`) |
| `--accent-500` | `#00b8cc` | Base turquoise (RGB `0, 184, 204`) |
| `--accent-600` | `#009fb3` | Strong turquoise (RGB `0, 159, 179`) |
| `--accent-700` | `#008190` | Emphasis turquoise |
| `--accent-800` | `#00616b` | Deep turquoise (`--theme-primary-light`) |
| `--accent-900` | `#003c42` | Darkest turquoise |

**Dark-mode primary remap** (`@media (prefers-color-scheme: dark)` / `html[data-theme="dark"]` in `css/base/variables.css`):
- `--primary-50`: `rgba(38, 201, 216, 0.07)`
- `--primary-100`: `rgba(38, 201, 216, 0.13)`
- `--primary-200`: `rgba(38, 201, 216, 0.22)`
- `--primary-300` through `--primary-900` remap directly to `var(--accent-300)` through `var(--accent-900)`.
- `--primary-300-rgb` through `--primary-600-rgb` remap to `var(--accent-*-rgb)`.
- Dark handwriting ink (`--ink-hand`) resolves to `#b3f4f8` (luminous mint chalk, **17.2:1** against pure black; measure actual composited backgrounds).

### 2.3 Neutral and semantic status scales (`css/base/variables.css`)

- **Base**: `--white: #ffffff`, `--black: #000000`
- **Muted neutral scale**: `--neutral-50: #f8f9fa`, `--neutral-100: #f1f3f5`, `--neutral-200: #e9ecef`, `--neutral-300: #dee2e6`, `--neutral-400: #ced4da`, `--neutral-500: #adb5bd`, `--neutral-600: #868e96`, `--neutral-700: #495057`, `--neutral-800: #343a40`, `--neutral-900: #212529`
- **Status anchors**: `--success: #14b8a6` (`--success-700: #0f766e`, `--success-400: #2dd4bf`), `--warning: #f59e0b`, `--error: #f43f5e` (`--danger-600: #e11d48`), `--info: #8b5cf6`

### 2.4 Semantic `--theme-*` tokens (`css/base/theme.css`)

| Token | Light (`:root`, `html[data-theme="light"]`) | Dark (`html[data-theme="dark"]`, dark media) |
| --- | --- | --- |
| `--theme-bg` | `var(--white)` (`#ffffff`) | `var(--black)` (`#000000`) |
| `--theme-bg-secondary` | `var(--neutral-50)` | `var(--neutral-900)` |
| `--theme-bg-elevated` | `var(--white)` | `var(--neutral-800)` |
| `--theme-surface` | `var(--white)` | `var(--neutral-900)` |
| `--theme-surface-secondary` | `var(--neutral-100)` | `var(--neutral-800)` |
| `--theme-text` | `var(--neutral-900)` | `var(--neutral-100)` |
| `--theme-text-secondary` | `var(--neutral-700)` | `var(--neutral-300)` |
| `--theme-text-tertiary` | `#595959` | `var(--neutral-400)` |
| `--theme-text-muted` | `#595959` | `#a3a3a3` |
| `--theme-primary` | `var(--primary-800)` (`#1565c0`) | `var(--accent-400)` (`#26c9d8`) |
| `--theme-border` | `var(--neutral-200)` | `var(--neutral-700)` |
| `--theme-border-strong` | `var(--neutral-300)` | `var(--neutral-600)` |
| `--theme-surface-bg` | `var(--skeu-bg)` (`#f0f2f5`) | `var(--glass-bg)` (`rgba(20, 20, 30, 0.6)`) |
| `--theme-surface-border` | `1px solid var(--skeu-border)` | `1px solid var(--glass-border)` |
| `--theme-surface-blur` | `0px` | `var(--glass-blur)` (`16px`) |
| `--ink-hand` | `var(--neutral-700)` (`#495057`) | `#b3f4f8` (17.2:1 against black) |
| `--doodle-line` | `rgba(var(--primary-500-rgb), 0.55)` | `rgba(var(--accent-400-rgb), 0.85)` |
| `--marker-band` | `rgba(var(--primary-500-rgb), 0.16)` | `rgba(var(--accent-500-rgb), 0.24)` |
| `--hud-label` | `var(--primary-800)` | `var(--accent-300)` |
| `--hud-readout` | `var(--neutral-800)` | `#e6fbfc` |
| `--hud-bracket` | `var(--primary-500)` | `var(--accent-400)` |
| `--paper-grid-line` | `rgba(var(--primary-500-rgb), 0.07)` | `rgba(var(--accent-500-rgb), 0.05)` |
| `--paper-grid-major` | `rgba(var(--primary-500-rgb), 0.1)` | `rgba(var(--accent-500-rgb), 0.08)` |

### 2.5 Shared `--sf-*` surface tokens (`css/components/surface.css`)

Components read `var(--sf-*)` instead of duplicating light/dark selectors.

| Token | Light (porcelain clay, blue ramp) | Dark (liquid glass, turquoise ramp) |
| --- | --- | --- |
| `--sf-panel` | `rgba(250, 252, 255, 0.97)` | `rgba(10, 16, 24, 0.94)` |
| `--sf-panel-blur` | `blur(18px)` | `blur(24px) saturate(160%)` |
| `--sf-border` | `rgba(33, 150, 243, 0.22)` | `rgba(0, 184, 204, 0.28)` |
| `--sf-pill` | `rgba(244, 248, 252, 0.94)` | `linear-gradient(135deg, rgba(14, 22, 33, 0.78), rgba(8, 13, 20, 0.88))` |
| `--sf-row-hover` | `rgba(33, 150, 243, 0.10)` | `rgba(0, 184, 204, 0.12)` |
| `--sf-row-active` | `rgba(33, 150, 243, 0.16)` | `rgba(0, 184, 204, 0.18)` |
| `--sf-text` | `var(--neutral-900)` | `var(--neutral-100)` |
| `--sf-text-dim` | `var(--theme-text-muted)` | `var(--neutral-400)` |
| `--sf-accent` | `var(--primary-800)` | `var(--accent-300)` |
| `--sf-accent-ink` | `var(--white)` | `var(--white)` |
| `--sf-accent-rgb` | `var(--primary-500-rgb)` | `var(--accent-500-rgb)` |
| `--sf-scrim` | `rgba(15, 30, 50, 0.28)` | `rgba(2, 6, 10, 0.55)` |
| `--sf-glow` | `0 0 0 transparent` | `0 0 16px rgba(0, 184, 204, 0.32)` |
| `--sf-fog` | `rgba(244, 248, 252, 0.55)` | `rgba(8, 13, 20, 0.45)` |
| `--sf-ok` | `var(--success-700)` | `var(--success-400)` |
| `--sf-bad` | `var(--danger-600, #dc2626)` | `#ff8a80` |
| `--sf-shot-filter` | `none` | `brightness(0.86) saturate(0.94)` |
| `--sf-bezel` | `#0b1119` | `#05080d` |

---

## 3. Typography (`css/base/fonts.css`, `css/base/variables.css`)

All fonts are self-hosted latin `.woff2` subsets via `css/base/fonts-local.css` (zero external font requests).

| Role | Token | Family | Rules |
| --- | --- | --- | --- |
| Display | `--font-display` | `Space Grotesk` | Headings, section titles, case-study heroes; weights 500/600/700; tight tracking |
| Body | `--font-body` / `--font-sans` | `IBM Plex Sans` | Reading copy; 65ch line cap; 16px–18px floor |
| Hand | `--font-hand` | `Architects Daughter` | Annotations only (captions, margin notes, stickers); never body text; 16px minimum |
| HUD / Mono | `--font-mono` | `IBM Plex Mono` | Numbers, tabular readouts (`font-variant-numeric: tabular-nums`), micro-labels (`+0.12em` uppercase), FIG captions |
| Hero reveal | `--font-audiowide` | `Audiowide` | Locked homepage `.hero-audiowide` reveal exception only |

---

## 4. Layout and component governance

### 4.1 8pt spacing grid (`css/base/variables.css`)

All margins, gaps, and padding use defined `--space-*` tokens stepping on 8px increments (`--space-0` through `--space-32`):

- **Primary 8pt stops**: `--space-0` (`0`), `--space-2` (`0.5rem` / `8px`), `--space-4` (`1rem` / `16px`), `--space-6` (`1.5rem` / `24px`), `--space-8` (`2rem` / `32px`), `--space-10` (`2.5rem` / `40px`), `--space-12` (`3rem` / `48px`), `--space-16` (`4rem` / `64px`), `--space-20` (`5rem` / `80px`), `--space-24` (`6rem` / `96px`), `--space-32` (`8rem` / `128px`).
- **Fine optical half-steps**: `--space-1` (`4px`), `--space-3` (`12px`), `--space-5` (`20px`) for tight component internals only.
- **Forbidden**: Off-grid pixel literals (`6px`, `10px`, `14px`, `18px`) and undefined tokens (such as `--space-14`).

### 4.2 Hairline borders and small radii

- **Borders**: Hairline `1px` solid borders (`--theme-border`, `--sf-border`, `--theme-surface-border`).
- **Small radii**: Use the defined radius tokens (`--rounded-xs` `1px`, `--rounded-sm` `2px`, `--rounded` `4px`, `--rounded-md` `6px`, `--rounded-lg` `8px`, `--rounded-xl` `12px`, `--rounded-2xl` `16px`).
- **Card exception**: `.sf-card` (`css/components/surface.css:L140`) explicitly uses `border-radius: 20px` with a `1px solid var(--sf-border)` hairline border for primary content cards.

### 4.3 CTA-only `.pill-btn` pills (`css/components/buttons.css`)

- Pill shapes (`border-radius: 999px` / `--rounded-full`) are reserved for call-to-action buttons (`.pill-btn` with `--filled`, `--outline`, `--quiet` variants) and compact status chips.
- Responsive `.pill-btn` heights: `48px` on phone (`< 600px`), `44px` on tablet (`>= 600px`), `40px` on laptop and wide (`>= 1024px`).
- The legacy `.btn` family is retired and must not appear in HTML or CSS.

### 4.4 Four screen tiers (`tests/ui-system.test.mjs`)

Only these four screen tiers and their six exact pixel edges may appear in width `@media` queries:

| Tier | Range | Allowed media edges |
| --- | --- | --- |
| Phone | `< 600px` | `max-width: 599.98px` |
| Tablet | `600px – 1023px` | `min-width: 600px`, `max-width: 1023.98px` |
| Laptop | `1024px – 1439px` | `min-width: 1024px`, `max-width: 1439.98px` |
| Wide | `1440px+` | `min-width: 1440px` |

Canonical edge set: `599.98`, `600`, `1023.98`, `1024`, `1439.98`, `1440`.

### 4.5 Contrast floor (WCAG AA)

- **Minimum contrast target**: **4.5:1** for normal text in both themes. Measure actual foreground/background pairs, including transparency; token checks alone do not prove WCAG conformance.
- **Dark ink reference**: `--ink-hand: #b3f4f8` computes to **17.2:1** against `#000000`; verify glass composites separately (`css/base/theme.css`).
- **Muted text tokens**: `--theme-text-muted` / `--theme-text-tertiary` use `#595959` in light mode and `#a3a3a3` / `var(--neutral-400)` in dark mode. Verify >= 4.5:1 against the actual background.

### 4.6 Icons and doodle marks

- **UI icons**: Hand-drawn inline SVGs on a `24x24` `viewBox`, `fill="none"`, `stroke-width="1.5"`, `stroke-linecap="round"`, `stroke-linejoin="round"`, `stroke="currentColor"`. No external icon libraries.
- **Doodle sprite**: Hand-drawn annotations live in `assets/doodle-sprite.svg` and inherit `currentColor`.

### 4.7 Motion and reduced-motion static fallbacks

- **Ambient budget**: At most one gentle idle loop per viewport (`.sticker--idle`, `.corner-frame--focal`). Nothing flashes faster than 3Hz (WCAG 2.3.1). Zero LCP tax.
- **Reduced motion**: `@media (prefers-reduced-motion: reduce)` collapses animation/transition durations and paints static fallbacks — doodles render fully drawn, sweeps and idle loops freeze, and type never animates in.
- **Deck navigation**: `overlap-deck` replaces the retired `scroll-stack` component on the homepage (`tests/overlap-deck.test.mjs`).

### 4.8 Copy and retired patterns

- **Copy**: Declarative, plain language. No puns, no exclamation marks in product copy, no emoji. Numbers render in monospace (`--font-mono`).
- **Retired**: Gradient text washes, full-page CRT flicker, carousel auto-rotation, emoji, `.btn` classes, and `scroll-stack` references in documentation.

# Easier Translate: Design System (`DESIGN.md`)

## 1. Visual Direction
**Cartographic Observatory meets GM3 Expressive**: a dark mineral-slate drafting studio designed around photography and Japanese typography.

- **Map-and-legend spatial grammar**: The captured Japanese photo is the map (with numbered coordinate pins `01`, `02`, `03` and an amber spotlight vignette); the translation sheet and live tutor stream are the synchronized field guide.
- **Tonal surface hierarchy, not glass mud or box borders**: Separate canvas, docked sheets, study cards, and controls via stepped HCT tonal containers (`--md-sys-color-surface*`). Reserve soft offset shadows strictly for floating layers (popovers, drawers, docks). Never use heavy `backdrop-filter` blur defaults or zero-offset neon glow halos.
- **Monochrome structural discipline + two intentional signals**:
  - Primary cobalt blue (`#8AB4F8` on dark obsidian) drives interactive actions, active focus, and tutor presence.
  - Warm amber/vermilion stamp (`#F6C157`) highlights active Japanese kanji spotlights, romaji readings, and favorites (echoing a traditional goshuin ink stamp).

## 2. Color Tokens (Dark Obsidian-Slate Baseline)

| Role | Token | Value | Usage |
| :--- | :--- | :--- | :--- |
| Canvas | `--md-sys-color-surface` | `#0D1117` | App backdrop and main chat stream |
| Container Low | `--md-sys-color-surface-container-low` | `#121821` | Top bars, input docks, history drawer |
| Container | `--md-sys-color-surface-container` | `#18202B` | Result sheets, study cards, cutout cards |
| Container High | `--md-sys-color-surface-container-high` | `#212B3A` | Popovers, active panels, tonal chips |
| Container Highest | `--md-sys-color-surface-container-highest` | `#2B3749` | Controls inside elevated sheets, hover fills |
| Ink Primary | `--md-sys-color-on-surface` | `#EEF2F6` | Headings, translations, Japanese text (`>= 13:1`) |
| Ink Secondary | `--md-sys-color-on-surface-variant` | `#A7B4C4` | Metadata, hints, secondary labels (`>= 7:1`) |
| Primary | `--md-sys-color-primary` | `#8AB4F8` | Primary CTA, focus rings, active links |
| On Primary | `--md-sys-color-on-primary` | `#072149` | Text/icons on filled primary CTA |
| Primary Container | `--md-sys-color-primary-container` | `#16386B` | Tonal active toggles, user speech bubbles |
| On Primary Container | `--md-sys-color-on-primary-container` | `#D7E6FF` | Text inside primary container |
| Tertiary (Stamp) | `--md-sys-color-tertiary` | `#F6C157` | Kanji spotlight, romaji readings, star active |
| Tertiary Container | `--md-sys-color-tertiary-container` | `#3B2D0F` | Spotlight tags, highlighted kanji chips |
| Outline Variant | `--md-sys-color-outline-variant` | `#283445` | 1px hairline dividers between rows |
| Success | `--md-sys-color-success` | `#5BD68E` | Live connected pip, copied confirmation |
| Error | `--md-sys-color-error` | `#F28B82` | Active mic recording state, disconnect alerts |

## 3. Typography & Craft Floor
- **Display / Editorial Titles**: `Newsreader` (paired with `Noto Serif JP` for spotlighted hero kanji) with `-0.02em` tracking.
- **UI Sans**: `Plus Jakarta Sans` + `Noto Sans JP` for crisp legibility across Portuguese, English, and Japanese.
- **Monospace / Counters**: `JetBrains Mono` with `font-variant-numeric: tabular-nums` for coordinate pins (`01`, `02`), romaji, and zoom indicators.
- **Hard 12px Floor**: No readable text below `12px` (`0.75rem`). All touch inputs stay `>= 16px` (`text-base`) to prevent iOS Safari zoom.
- **Sentence Case**: Never use `ALL CAPS` with wide letter-spacing on labels, headers, or buttons (genuine acronyms like `PT`, `EN` excepted).

## 4. Shape, Motion & Immersion
- **GM3 Radii**: Floating sheets `28px`, cards `20px`, pills `9999px` morphing toward `12px` squircles on active/press, connected button groups (`20px` outer, `6px` inner, `2px` gap).
- **Motion Physics**: Expressive spring curve (`cubic-bezier(0.22, 1, 0.36, 1)`) for sheets, cutouts, and spotlights; crisp standard deceleration (`180ms–240ms ease-out`) for interactive state changes; all spatial motion collapses under `prefers-reduced-motion: reduce`.
- **Immersive Chat Architecture**:
  - Desktop/tablet (`>= 900px`): Map-and-legend split studio (left 44% full-height interactive photo stage + coordinate legend; right 56% live tutor stream + voice dock).
  - Mobile (`< 900px`): Full-bleed dark studio with constant-height `56px` header, interactive docked photo stage with spotlight dimming vignette, live audio-reactive voice presence bar, editorial cutout/study cards, and a tactile voice-first bottom dock.
- **Accessibility**: Native `<button>` controls everywhere, `Escape` closes drawers/popovers, visible `:focus-visible` rings, minimum `40px–44px` primary touch targets, and themed `::selection`.

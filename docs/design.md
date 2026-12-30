---
name: Авторская студия
description: An immersive writing environment for serious authors — from first draft to finished manuscript.
colors:
  sienna-ink: "oklch(0.66 0.16 30)"
  lamplight-amber: "oklch(0.78 0.10 90)"
  ink: "oklch(0.95 0.008 80)"
  ink-secondary: "oklch(0.78 0.012 80)"
  ink-muted: "oklch(0.715 0.012 70)"
  ink-ghost: "oklch(0.625 0.012 60)"
  oak-abyss: "oklch(0.13 0.012 50)"
  oak-void: "oklch(0.165 0.012 50)"
  oak-dark: "oklch(0.205 0.014 50)"
  oak-surface: "oklch(0.245 0.014 50)"
  oak-surface-2: "oklch(0.295 0.012 50)"
  oak-surface-3: "oklch(0.345 0.012 50)"
  oak-border-soft: "oklch(0.28 0.010 50)"
  oak-border: "oklch(0.34 0.012 50)"
  oak-border-strong: "oklch(0.42 0.012 50)"
  input-border: "oklch(0.54 0.014 55)"
  on-accent: "oklch(0.98 0 0)"
  writing-cream: "oklch(0.965 0.014 85)"
  manuscript-ink: "oklch(0.22 0.020 60)"
  manuscript-ink-2: "oklch(0.42 0.020 60)"
  semantic-ok: "oklch(0.72 0.14 145)"
  semantic-warn: "oklch(0.80 0.14 80)"
  semantic-danger: "oklch(0.65 0.18 25)"
  semantic-info: "oklch(0.72 0.10 230)"
typography:
  display:
    fontFamily: "'Source Serif 4 Variable', 'Source Serif 4', Georgia, serif"
    fontSize: "32px"
    fontWeight: 600
    lineHeight: 1.15
    letterSpacing: "-0.012em"
  headline:
    fontFamily: "'Source Serif 4 Variable', 'Source Serif 4', Georgia, serif"
    fontSize: "22px"
    fontWeight: 600
    lineHeight: 1.3
    letterSpacing: "-0.01em"
  title:
    fontFamily: "'Source Serif 4 Variable', 'Source Serif 4', Georgia, serif"
    fontSize: "17px"
    fontWeight: 600
    lineHeight: 1.4
  body:
    fontFamily: "'Source Serif 4 Variable', 'Source Serif 4', Georgia, serif"
    fontSize: "17px"
    fontWeight: 400
    lineHeight: 1.78
    letterSpacing: "0.005em"
  body-ui:
    fontFamily: "'IBM Plex Sans', system-ui, sans-serif"
    fontSize: "13px"
    fontWeight: 400
    lineHeight: 1.5
  label:
    fontFamily: "'IBM Plex Mono', ui-monospace, monospace"
    fontSize: "10.5px"
    fontWeight: 500
    letterSpacing: "0.12em"
rounded:
  sm: "4px"
  control: "6px"
  md: "8px"
  card: "10px"
  lg: "12px"
  xl: "16px"
  pill: "999px"
fontSizes:
  tiny: "9.5px"
  label: "10.5px"
  meta: "11px"
  sm: "12px"
  ui: "13px"
  md: "14px"
  lg: "15px"
  title: "17px"
  xl: "20px"
  headline: "22px"
  display-sm: "28px"
  display: "32px"
spacing:
  xs: "4px"
  sm: "8px"
  md: "12px"
  lg: "16px"
  xl: "20px"
  2xl: "36px"
components:
  button-primary:
    backgroundColor: "oklch(0.46 0.16 30)"
    textColor: "{colors.on-accent}"
    rounded: "{rounded.md}"
    height: "30px"
    padding: "0 12px"
  button-primary-hover:
    backgroundColor: "oklch(0.52 0.16 30)"
    textColor: "{colors.on-accent}"
    rounded: "{rounded.md}"
    height: "30px"
  button-default:
    backgroundColor: "transparent"
    textColor: "{colors.ink}"
    rounded: "{rounded.md}"
    height: "30px"
    padding: "0 12px"
  button-ghost:
    backgroundColor: "transparent"
    textColor: "{colors.ink-secondary}"
    rounded: "{rounded.md}"
    height: "30px"
  input:
    backgroundColor: "{colors.oak-surface}"
    textColor: "{colors.ink}"
    borderColor: "{colors.input-border}"
    rounded: "{rounded.md}"
    height: "44px"
    padding: "0 12px"
  chip:
    backgroundColor: "transparent"
    textColor: "{colors.ink-secondary}"
    rounded: "{rounded.pill}"
    height: "22px"
    padding: "0 8px"
  chip-accent:
    backgroundColor: "oklch(0.66 0.16 30 / 0.16)"
    textColor: "{colors.sienna-ink}"
    rounded: "{rounded.pill}"
    height: "22px"
  toolbar-button:
    backgroundColor: "transparent"
    textColor: "{colors.ink-secondary}"
    rounded: "{rounded.sm}"
    height: "28px"
---

# Design System: Авторская студия

> **Источник правды.** Значения токенов живут в `src/styles/design-system.css` (`:root` и `[data-theme="light"]`); этот документ описывает их смысл и правила. Если значения расходятся — прав CSS, а документ надо поправить в том же PR. Последняя сверка: 2026-12-02 (impeccable audit).

## 1. Overview

**Creative North Star: "The Author's Atelier"**

A craftsman's studio at the edge of midnight — warm oak shelves, the smell of paper, a single lamp cutting the dark. The interface is the room: controlled, quiet, designed around one purpose. The manuscript is the work on the desk. Everything else earns its presence by serving it.

This is not a productivity suite. It is not a content platform, a wiki engine, or a document editor. It is a purpose-built writing environment where the act of authorship is treated as a serious craft. The chrome is subordinate, restrained, nearly invisible. The paper surface is generous, readable, luminous.

The palette lives in two worlds simultaneously: a warm-dark oak shell where tools wait in shadow, and a cream manuscript surface that glows in contrast. These two zones never bleed into each other. The shell stays dark; the page stays bright. Tension between them creates the sense of a focused workspace — a room built for writing.

**Key Characteristics:**
- Warm dark shell (oak-stained, amber-tinted) framing a luminous cream manuscript surface
- Three typefaces in strict jurisdictions: IBM Plex Sans for chrome, Source Serif 4 for the page, IBM Plex Mono for counters and metadata
- One accent colour (Sienna Ink) used with discipline; a second (Lamplight Amber) for progress and warmth signals
- Flat tonal elevation: depth through luminance steps, not box shadows
- Restrained component vocabulary: everything quiet at rest, responsive on interaction

## 2. Colors: The Atelier Palette

Two worlds, no mixing: dark oak for the studio, warm cream for the manuscript.

### Primary

- **Sienna Ink** (`--accent`, `oklch(0.66 0.16 30)` ≈ deep terracotta-burgundy; ≥4.5:1 as text on bg/surface): The single interactive accent. Active chapter numbers in the sidebar, focus rings, primary buttons, selected toolbar states, the active tab underline. Never decorative — Sienna Ink always means "this is the thing that matters right now."

- **Lamplight Amber** (`--accent-2`, `oklch(0.78 0.10 90)` ≈ warm amber-gold): Progress indicators, in-progress status dots, the avatar gradient endpoint. Softer and less demanding than Sienna Ink — it signals warmth and ongoing activity rather than a selected state.

### Neutral: Shell Surfaces

Six tonal steps form the depth system of the dark shell. They share hue 50 (warm amber-brown), with chroma suppressed to 0.010–0.014.

- **Oak Abyss** (`--bg-void`, `oklch(0.13 0.012 50)`): Below the floor. Behind full-screen views and outside the app frame only.
- **Oak Void** (`--bg-deep`, `oklch(0.165 0.012 50)`): The deepest working surface. Sidebar background, status bar, section footers. The room in shadow.
- **Oak Dark** (`--bg`, `oklch(0.205 0.014 50)`): Main application background. The floor of the studio.
- **Oak Surface** (`--surface`, `oklch(0.245 0.014 50)`): Elevated panels, input backgrounds, sidebar hover states.
- **Oak Surface-2** (`--surface-2`, `oklch(0.295 0.012 50)`): Deeper hover backgrounds, active item backgrounds.
- **Oak Surface-3** (`--surface-3`, `oklch(0.345 0.012 50)`): Highest tonal step. Strong hover, focus-area fills.

### Neutral: Ink

Four ink steps for text hierarchy, all with a warm amber tint (hue 70–80) rather than cold grey.

- **Ink** (`--ink`, `oklch(0.95 0.008 80)`): Primary text in the shell. Headlines, body copy, labels.
- **Ink Secondary** (`--ink-2`, `oklch(0.78 0.012 80)`): Supporting text, inactive controls, toolbar buttons at rest.
- **Ink Muted** (`--ink-3`, `oklch(0.715 0.012 70)`): Section headers (uppercase mono), placeholder prompts. ≥4.5:1 on every surface up to `surface-3`.
- **Ink Ghost** (`--ink-4`, `oklch(0.625 0.012 60)`): Metadata, word counts, timestamps. ≥4.5:1 on `bg-deep`/`bg`/`surface`; on `surface-2`/`surface-3` only for large text.

### Borders

- **Border Soft** (`--border-soft`): dividers between regions, card outlines. Separation, not a control boundary.
- **Border** (`--border`): default button stroke, card hover.
- **Border Strong** (`--border-strong`): scrollbar thumb hover, emphasised dividers.
- **Input Border** (`--border-input`, `oklch(0.54 0.014 55)`; light `oklch(0.58 0.014 55)`): the only stroke for text fields, selects and textareas. It holds ≥3:1 against both the field fill and the page (WCAG 1.4.11): a field whose edge cannot be seen cannot be found.

### Neutral: Paper

The manuscript surface and its typography. Kept separate from shell neutrals — they must never mix.

- **Writing Cream** (`oklch(0.965 0.014 85)`): The editor page background. Warm off-white, not pure white. The paper.
- **Manuscript Ink** (`oklch(0.22 0.020 60)`): Primary text on the page. Dark warm charcoal — rich, not black.
- **Manuscript Ink-2** (`oklch(0.42 0.020 60)`): Chapter number prefixes, scene-break punctuation, placeholder text on the page.

### Semantic

Used exclusively in system feedback. Never repurposed as brand or decorative colour.

- **Ok** (`oklch(0.72 0.14 145)`): Saved, synced, published.
- **Warn** (`oklch(0.80 0.14 80)`): Caution states, approaching limits.
- **Danger** (`oklch(0.65 0.18 25)`): Errors, spell-check underlines, destructive actions.
- **Info** (`oklch(0.72 0.10 230)`): Informational callouts, grammar-check underlines.

**Deep semantic surfaces.** Where a semantic hue needs a filled surface with legible text (not just an accent line), use the deep-tint tokens rather than transparency of the base:

- **Error toast** — `--danger-bg` (`oklch(0.28 0.06 25)`) fill, `--danger-border` (`oklch(0.45 0.12 25)`), `--danger-ink` (`oklch(0.92 0.04 25)`) text.
- **Diff text on paper** — `--diff-ins-ink` (`oklch(0.40 0.18 145)`) for insertions, `--diff-del-ink` (`oklch(0.50 0.20 25)`) for deletions; darker than the base Ok/Danger hues so the text stays readable on the light manuscript surface.

### Named Rules

**The Rarity Doctrine.** Sienna Ink occupies ≤10% of any given screen. Active chapter number, focus ring, one button, one tab underline. Its scarcity is the point. The moment it appears everywhere, it appears nowhere.

**The Two-World Rule.** Shell neutrals (Oak family) and manuscript neutrals (Writing Cream, Manuscript Ink) never mix. Do not use `oak-surface` as a background in the editor; do not use `writing-cream` as a panel background in the chrome.

**The Warm Neutral Doctrine.** Every neutral in this system — dark or light — carries a fractional chroma toward hue 50–85 (amber-warm). Pure achromatic greys (`#888`, `oklch(0.5 0 0)`) are forbidden. The warmth is what makes the studio feel like a room, not a UI kit.

## 3. Typography: Three Jurisdictions

**Display / Body Font:** Source Serif 4 (with Georgia, serif)
**UI Font:** IBM Plex Sans (with system-ui, sans-serif)
**Label / Counter Font:** IBM Plex Mono (with ui-monospace, monospace)

**Character:** Each typeface holds its territory absolutely. Source Serif 4 belongs to the manuscript — chapter titles, body prose, headings within the document. IBM Plex Sans handles the studio chrome — toolbars, sidebar, panels, navigation. IBM Plex Mono carries all numeric and categorical metadata — chapter numbers, word counts, timestamps, uppercase labels. The pairing signals: here is the work (serif), here is the tool (sans), here are the measurements (mono).

### Hierarchy

- **Display** (Source Serif 4, 600 weight, 32px, line-height 1.15, tracking −0.012em): Chapter titles on the manuscript page. The most authoritative typographic moment in the product. Used once per chapter view.
- **Headline** (Source Serif 4, 600 weight, 22px, line-height 1.3, tracking −0.01em): H2 headings within the document body. Second hierarchy level inside the manuscript.
- **Title** (Source Serif 4, 600 weight, 17px, line-height 1.4): H3 within the document; headings that name the author's work (book title in export, character name).
- **Body** (Source Serif 4, 400 weight, 17px, line-height 1.78, tracking +0.005em): All prose on the paper surface. The most-read text in the product. Max line length 65–72ch (enforced by the 720px sheet container). Generous leading (1.78) mirrors the rhythm of well-set book typography.
- **Body UI** (IBM Plex Sans, 400 weight, 13px, line-height 1.5): All text in the application shell — sidebar chapter titles, panel copy, button labels, navigation. Dense but readable.
- **Label** (IBM Plex Mono, 500 weight, 10.5px, tracking +0.12em, uppercase): Section headers, category prefixes, metadata labels. The mono anchors these as systematic, not editorial.

### Interface Type Scale

The chrome uses one scale of size tokens (`--fs-*` in `:root`). A literal `px` font size in a component is drift; pick the nearest step. The paper world (`.sheet`, `.tiptap`, book preview, export) keeps its own book typography and is outside this scale.

| Token | Size | Use |
|---|---|---|
| `--fs-tiny` | 9.5px | Count badges, map micro-labels |
| `--fs-label` | 10.5px | Mono uppercase section headers and field labels |
| `--fs-meta` | 11px | Metadata, chips, hints |
| `--fs-sm` | 12px | Secondary UI text, buttons |
| `--fs-ui` | 13px | Default UI text |
| `--fs-md` | 14px | Text inside fields, emphasised rows, dialog messages |
| `--fs-lg` | 15px | Dialog and card titles |
| `--fs-title` | 17px | Section headings |
| `--fs-xl` | 20px | Page headings |
| `--fs-headline` | 22px | Large page headings |
| `--fs-display-sm` | 28px | Display on narrow screens |
| `--fs-display` | 32px | Display |

The landing page (Persuade mode) may use larger display sizes for its hero; they stay local to `.lnd-*` selectors.

### Named Rules

**The Serif Jurisdiction Rule.** Source Serif 4 is the author's voice. It belongs to the manuscript, to names the author wrote (book, chapter and character titles, the character hero block), and to the brand voice on the landing, sign-in and offer pages. It is forbidden in controls: buttons, toolbar, sidebar navigation, section labels, status bar, field labels. The moment a serif appears in a control, the boundary between the work and the tool dissolves.

**The Mono Counter Rule.** Every number that quantifies rather than narrates belongs in IBM Plex Mono: word counts, chapter numbers, timestamps, progress percentages. This is not decoration — it is a typographic signal that the number is a measurement, not prose.

## 4. Elevation

This system is flat by default. Depth is expressed through background luminance (the five Oak surface steps), not box shadows. A component that sits at `oak-surface` against an `oak-dark` background reads as elevated without a single drop shadow.

Box shadows appear only when an element has physically left its containing surface and floats above it. Every shadow is a token; a literal `box-shadow` in a component is drift. The light theme redefines each token with a warm, lighter shadow.

### Shadow Vocabulary

| Token | Use |
|---|---|
| `--shadow-raise` | Small lifted items: map markers, color swatches, preview sheets |
| `--shadow-pop` | Menus, dropdowns, popovers, hover cards, toasts, cookie banner |
| `--shadow-float` | The bubble menu: deep drop shadow plus a 1px inner highlight |
| `--shadow-modal` | Dialogs |
| `--shadow-drawer-left` / `--shadow-drawer-right` | Slide-in side panels |
| `--shadow-sheet-up` | Bottom sheets on mobile |

Hover never adds a shadow or lifts a card: hover is a border or background change.

**Scrim.** Every modal backdrop uses `--scrim` (warm dark at 62%; light theme warm at 42%). No blur behind modals.

**The Glass Rule.** `backdrop-filter` is not part of the vocabulary. The single exception is a control lying on top of an arbitrary user image (the book-card menu button over a cover photo), where blur guarantees legibility on any picture.

**The Caption Scrim Rule.** Text over an author's own cover sits on a scrim that belongs to the caption (`.book-card__caption--image`), not to the picture: it grows with a three-line title, so genre, title and author keep 4.5:1 even on a white cover.

### Named Rules

**The Layer Scale Rule.** Stacking order is a token, never a magic number. Global layers live in `:root` (`design-system.css`): `--z-drawer` 200 (slide-in panels) < `--z-dropdown` 300 (menus, popovers; the invisible click-outside backdrop is `calc(var(--z-dropdown) - 1)`) < `--z-modal` 1000 < `--z-modal-top` 1050 (anything opened on top of a modal: confirmation, checkout) < `--z-toast` 1100 < `--z-popover` 1200 (character hover card, spelling suggestions) < `--z-system` 9000 (cookie banner; `+ 10` for offline and session-expired overlays). The cookie banner stays above the page and drawers, but while a `.dialog` is open it drops to `calc(var(--z-modal) - 1)` so that it never covers the dialog’s own buttons. Local overlaps inside one component (0–50) stay plain numbers.

**The Shadowless Default Rule.** At rest, all surfaces are differentiated by background luminance, not by elevation. Borders (`oak-border-soft`, 1px) mark edges; tonal steps mark hierarchy. A box shadow is a signal that an element has left its context. Use it only for genuinely floating elements.

## 5. Components

### Buttons

The interface does not demand attention. Buttons are quiet instruments.

- **Shape:** Gently rounded edges (8px, `--r-2`). Not sharp, not pill-shaped. Controlled.
- **Primary:** Deepened Sienna Ink fill (`--accent-deep` = `oklch(0.46 0.16 30)`), near-white text (`--on-accent`, `oklch(0.98 0 0)`), 30px height, 12px horizontal padding. The fill is darker than the `--accent` brand tone on purpose — it keeps white text at WCAG AA (light Sienna Ink would drop below the 4.5:1 body threshold). Used for the single most important action on a given surface: Save, Publish, Confirm.
- **Hover:** Primary lightens by one step to `--accent-deep-hover` (`oklch(0.52 0.16 30)`), 120ms transition. No transform, no scale, no shadow.
- **Default (border):** Transparent background, `oak-border` (1px) stroke, `ink` text. The workhorse button for secondary actions: Export, Share, Cancel.
- **Ghost:** Transparent background, no border, `ink-secondary` text. For toolbar-area actions where even a border would be too loud.
- **Disabled:** 50% opacity. No cursor change to pointer. Never misleadingly enabled.
- **Focus ring:** 2px `sienna-ink` outline, 2px offset. Visible, on-brand, never obtrusive.

### Dialogs

Every dialog is built from `src/components/Dialog.tsx`. It owns the scrim, the panel, the entry animation, Escape, the focus trap and the return of focus (also from a control disabled while a request runs: the panel holds focus and gives it back); the caller passes only content, a width and the element to focus first.

- **Panel:** `.dialog` — `--surface` fill, `--border-soft` stroke, `--r-3` (12px) radius, 24px/28px padding (20px under 480px), `--shadow-modal`.
- **Layers:** `layer="modal"` at `--z-modal`; `layer="top"` at `--z-modal-top` for anything opened over another modal (confirmation, checkout).
- **Content classes:** `.dialog__title` (`--fs-lg`, 600), `.dialog__desc` (`--fs-sm`, `ink-4`), `.dialog__message` (`--fs-md`), `.dialog__actions` (right-aligned, 8px gap; the safe action first).
- **Confirmation:** `role="alertdialog"`, initial focus on the safe action ("Отмена"). A deletion question names the item (`deleteQuestion` in `src/lib/displayQuote.ts`). `onConfirm` returns the promise and throws on failure: the dialog stays open, says why and puts focus on the retry; the caller closes it only after success. Never `void` the call: the dialog cannot tell that it failed. A question about one item of a list names that item (title, both characters of a relation): a tap on the neighbouring row is noticed only there.
- **Failure messages** on a page name their source: `setError(e, source)` and `clearFailure(source)` in `src/lib/useErrorState.ts`. The next attempt of the same action clears its own message; saves that retry by themselves clear it on success, so it does not flicker. A notice set without a source (where a kept copy of the text went) is closed only by the author.
- **Lost focus** is checked with `isFocusLost(near)` (`src/lib/useModalFocus.ts`), never by comparing `activeElement` with `body`: in Safari a clicked button takes no focus, it lands on the nearest block with `tabIndex`. When an action removes or disables the pressed control, focus goes to a sensible neighbour: a list after a deletion uses `useFocusAfterDelete`, a view that closes uses `useFocusIfLost(key, target)`, a message's «×» uses `focusNext`. Two buttons that replace each other in the same place need different `key`s: otherwise React reuses the element, and a held Enter presses the second one too.
- **Ctrl+Enter / ⌘+Enter** submits every form with a multi-line field. The exception is the reason for cancelling a subscription: a shortcut must not cancel anything.
- **Sectioned dialogs:** `flush` drops the panel padding and gap for dialogs with their own header, tabs and footer (settings, checkout, book passport, onboarding, version viewer). The scrolling region gets `.dialog__body`, so the header and footer stay put and only the body scrolls.
- **Spacing inside:** the panel's 18px gap separates sections. Group a title with its lede in one wrapper rather than adding margins between direct children.
- **Not dialogs:** side drawers (mobile sidebar, editor panels), the note sheet in Notes (a bottom sheet on phones, tinted by the note colour) and the session-expired notice (dismissed only by signing in again) keep their own shells, but use `--scrim` and `aria-modal`.

### Chips

Chips are for categorical state display, not navigation.

- **Default:** Pill shape (`999px`), 22px height, `oak-border` stroke, no background fill, `ink-secondary` text, 11px IBM Plex Sans.
- **Accent:** Sienna Ink tinted fill (`oklch(0.63 0.16 30 / 0.16)`), Sienna Ink stroke and text. Used for "active", "selected", or primary-category labels.
- **Ok:** Green tinted fill, `semantic-ok` stroke and text. Used for "Completed", "Published" status.

### Inputs and Fields

Form inputs are functional, undecorated, and immediately legible.

- **Style:** `oak-surface` background, `--border-input` stroke (1px), 8px radius, 44px height (32px for `.input--sm`), `--fs-md` IBM Plex Sans. Full width within its container.
- **Focus:** Border shifts to `sienna-ink`. No shadow, no glow. Clean and direct.
- **Error:** Border shifts to `semantic-danger`. No fill change.
- **Input with a button in one row:** wrap both in `.field-row`. The button takes the input's 44px height instead of its own 30px; never put a 30px `.btn` next to a 44px `.input` with ad-hoc flex styles.
- **Labels:** IBM Plex Mono, 10.5px, uppercase, `ink-muted` colour, 6px below the label before the input. Non-negotiable — every input has a label.
- **Placeholder:** `ink-muted` colour (≥4.5:1 on every field), set once for all `input` and `textarea`; on the manuscript page — `paper-ink-2` at 80%. Descriptive, not instructional ("Chapter title" not "Enter chapter title here").

### Navigation: Sidebar

The sidebar uses a two-tone system: `oak-void` background (deepest), items that reveal `oak-surface` on hover.

- **Item layout:** CSS grid `22px / 1fr / auto` — chapter number (mono), title (sans), word count (mono).
- **Chapter numbers:** IBM Plex Mono, 11px, `ink-ghost` at rest, `sienna-ink` when active. The number becomes an accent the moment you're in that chapter.
- **Active state:** `oak-surface` background fill; no left-border stripe. The background change is sufficient.
- **Section headers:** IBM Plex Mono, 10.5px, uppercase, `ink-muted`, tracking +0.12em.

### Navigation: Toolbar

The toolbar is 44px tall, `oak-dark` background — the same as the main content area, so it visually merges.

- **Toolbar buttons:** 28px height, 5px horizontal padding, 4px radius. Transparent at rest; `oak-surface` on hover; `oak-surface-2` when active/on. `ink-secondary` text at rest; `ink` on hover.
- **Separator:** 1px vertical rule, `oak-border-soft`, 18px tall, 2px margin each side.
- **Min touch target (phone and tablet):** 44×44px, enforced via `@media (max-width: 768px), (pointer: coarse)`. A standalone text link or small button that must keep its size gets `.tap-area`: the tap area grows, the layout does not. Do not use it when another control sits closer than 44px centre to centre — the areas would overlap. A drag handle on a card that is itself a link takes the whole 44×44 corner on touch: a near miss must not open the card.
- **Narrow editor toolbar:** the four alignment buttons collapse into one «Выравнивание» menu when the full row no longer fits (container query on `.editor-toolbar`, `design-system.css`). A new button in this row raises the thresholds there by its width.
- **Editor toolbar on a tablet:** with 44px buttons one row left only undo, redo and the paragraph style in view. When the primary pointer is a finger and the toolbar is narrower than 1100px, it takes two rows: search and modes on top, formatting below at full width (it scrolls sideways if still short). A phone held sideways (height below 600px) keeps one row.
- **Section header on a tablet:** 57px instead of 45px, so a 44px button has space above and below.

Keep the section title and primary action visible in the 44px toolbar row. In Notes and Corkboard, move the filter group below the title and action when the content panel narrows. Use the same selected background (`--surface-2`) and mobile touch target for section filters.

Keep the four Corkboard status filters in a single row of toolbar buttons. At panel widths of 28rem or less, move each count below its label inside the same button. Selecting a status changes its background and preserves the layout.

Keep Structure highlighted in the book navigation in both outline and corkboard views. The view tabs indicate which of the two is open.

### Empty sections

When a workspace collection is empty, use `SectionEmptyState` in the content slot of the section’s flex column. Center the icon, heading, description and primary action **as one group** in the space below the toolbar, filters and any visible banner. The sidebar sits outside this area. Apply the same placement on mobile and when switching between list and lane views. Use the same component when the section’s first load fails: say what did not load and offer «Повторить». A failed background refresh keeps the loaded content on screen. When the book itself is gone (deleted, or a co-author lost access), show `BookNotFound`, never an endless spinner.

When a whole book section cannot load and there is nothing to show, use `BookLoadError`: a plain reason in Russian (`toUserMessage`), «Повторить», and a link back. Never print the raw server message.

Keep list padding and virtualized containers inside the populated branch. The empty state owns its scroll area and uses automatic margins so that on short screens the heading and action remain reachable. For a filter with zero matches, use the same placement with a short explanation and a reset action.

“Empty” is stated only after an answer arrives. Gate on React Query `isPending`, not `isLoading` (which is `false` while the persisted cache is being restored), and never default missing data to `[]` or `0` in the message: show «Загрузка…», or «—» in place of a number. A query paused without network (`fetchStatus === 'paused'`) gets `NOT_LOADED_OFFLINE` from `useOnlineStatus.ts` instead of an endless «Загрузка…», and actions that work offline stay available.

### Signature Component: The Manuscript Sheet

The paper surface is the most important component in the product.

- **Container:** `writing-cream` background, 720px max-width, centered, 4px top radius, 0px bottom radius (the page flows off the bottom).
- **Padding:** 56px top, 72px sides, 80px bottom — generous, like a well-margined book.
- **Typography:** Source Serif 4, 17px, line-height 1.78, `manuscript-ink` colour. First-line indent (1.4em) on all paragraphs except those following headings.
- **Drop zone:** `oak-bg` wrapper with 36px top padding and 48px side padding creates the illusion of a page resting on a desk.
- **Bubble menu:** Appears 8px above selected text. Floating dark pill, `--shadow-float`, entry animation `bubble-in` (`translateY(5px) → 0, scale(0.96) → 1`, `--dur-spring`, `--ease-enter`).
- **Text pointer:** on Windows the sheet and its title use an opaque I-beam (dark with a white outline, `--cursor-text`): the system one inverts whatever is under it, gets lost among black letters and on some video drivers turns white on the page. Other platforms keep their own pointer. Text rules inside the editor use `var(--cursor-text)`, not `cursor: text`.

### Margin Note Cards

Sidebar annotations that reference highlighted passages.

- **Container:** `oak-surface` background, `oak-border-soft` stroke, 8px radius, 10px/12px internal padding.
- **Left accent strip:** 2px wide, 4px radius, positioned inside the left border — Lamplight Amber for ideas, blue (`semantic-info`) for questions, green (`semantic-ok`) for todos, Sienna Ink for important. This is the one permitted use of a left-side border element, because the strip is part of a categorical system, not a decorative pattern.
- **Label:** IBM Plex Mono, 9.5px, uppercase, `ink-muted`.
- **Body text:** IBM Plex Sans, 12.5px, `ink`, line-height 1.55.
- **Quote reference:** Italic, `ink-muted`, 11.5px, `oak-border` left-stroke 1.5px — the excerpt from the manuscript.

### Dropdowns

Value pickers are plain `<select>` elements. The closed field keeps its own class (`.input`, `.map-popup-select`, `.rp-chapter-select`); the open list is styled once, globally, in `design-system.css` through `appearance: base-select`: `--bg-deep` surface, `--shadow-pop`, thin scrollbar, checked option on `--surface-3` with an accent checkmark. Don't style a single `select`'s list locally and don't replace `<select>` with a hand-made listbox. Browsers without `base-select` show the system list. Keys pressed inside the open list never reach the page (`src/lib/selectPickerKeys.ts`).

### Public pages

Search pages with a tool (`/avtorskiy-list`, `/docx-v-fb2`, `/import-docx`, `/anketa-personazha`, `/generator-imen`, `/svyazi-personazhey`, `/programmy-dlya-pisateley`) are built from `src/components/PublicPage.tsx`: header, heading, lead, links to the other pages. A new page adds itself to `PAGES` there and brings only its own content.

- **Order:** heading, one lead in IBM Plex Sans, the tool window, then text in two columns (`.asheet-page__cols`), then questions (`PublicFaq`) where the page has them. No label above the heading. Text is not put into cards.
- **Buttons:** 44px. The filled button belongs to the tool; a page without a tool window puts one after its text. The header has no filled button. A guest gets «Начать бесплатно» there on every page, a signed-in author «К полке».
- **Tool window:** `.asheet` (10px radius, no shadow) shows the studio, so its parts are the studio's own: field labels `.label`, panel headings `.sb-section-title`, book title `.sb-book-title`, the open chapter on `--surface`.
- **One of several** (kind of names, short or full form): `.asheet__seg`, a segmented control. **Any of several** (the filter in the comparison): bordered buttons with a check icon. The chapter buttons of the relations example look the same here and on the landing.
- **Links:** in text, Sienna Ink and underlined; links to neighbouring pages at the bottom are `ink-2`, so that the accent stays rare.
- **Disclosure:** the `chevd` icon, never the browser's triangle.
- **News pages** (`/changelog`, `/roadmap`) use the same frame but are not in `PAGES`; `NewsTabs` links the two. All content comes from `src/data/releases.ts`. A big feature shows a piece of the studio from `ReleaseExamples` (The Live Example Rule applies), everything else is a short dated line, and lines after the sixth in a month are folded. The month's name stands on the left from 1024px and above the content below that.
- **The road map** (`RoadMap`) is drawn in the colours of the world map, the same in both themes. It has six fixed places: the first version and the five latest months that have a `point`. The road past the last month fades into the dark. No plans and no dates for the future.

## 6. Do's and Don'ts

### Do:

- **Do** keep Sienna Ink (`--accent`) as the single interactive accent. One primary button, one active number, one focus ring per screen — not three.
- **Do** express depth through background luminance: `oak-void` → `oak-dark` → `oak-surface` → `oak-surface-2` → `oak-surface-3`. Step through these levels in order; never skip two levels.
- **Do** keep Source Serif 4 out of controls (see the Serif Jurisdiction Rule). The moment it appears on a button, a toolbar or a navigation item, the author-tool boundary breaks.
- **Do** use IBM Plex Mono for all numeric metadata: chapter counts, word counts, timestamps, progress percentages, section labels in uppercase.
- **Do** tint every neutral toward amber (hue 50–85). Chroma 0.008–0.014 is enough to make the dark feel warm, not cold.
- **Do** enforce first-line indent (1.4em) on body prose paragraphs, reset to zero after headings and scene breaks.
- **Do** build modals with `Dialog`: `--scrim` behind, the panel at `--surface`.
- **Do** use WCAG AA contrast minimums — 4.5:1 for body text, 3:1 for large text and UI components — in both dark and light themes independently.
- **Do** verify `prefers-reduced-motion`: disable the bubble-menu animation; preserve colour transitions (they carry state information, not decoration).

### Don't:

- **Don't** use Notion's block-based page metaphor. There are no `/` commands, no drag-to-restructure blocks, no database tables. The manuscript is a flowing document, not a knowledge base.
- **Don't** make this feel like Google Docs or Word. No ribbon toolbar, no document-property sidebars, no track-changes UI that turns the page into a red-and-green mess. The paper is clean. Always.
- **Don't** turn planning views into free canvases. The Corkboard and Outline are views of the same chapters and scenes, in the same order, with the same status; they never hold content that does not exist in the manuscript and never compete with the editor for the writer's attention.
- **Don't** add blog-platform affordances (like Medium's read-time, Substack's subscriber counts, or any sense that the document is public-first). Every writing surface is private by default; sharing is an explicit export action.
- **Don't** use pure achromatic colours (`#888`, `oklch(0.5 0 0)`, `gray-500`). Every neutral must carry a fractional amber tint. Cold greys break the warmth of the atelier.
- **Don't** use `border-left` as a coloured accent stripe on cards or list items. The only permitted left-stripe is the margin note category indicator, which is a categorical encoding, not decoration.
- **Don't** use gradient text (`background-clip: text` with a gradient). For emphasis in the editor: weight or size. In the shell: colour change to Sienna Ink.
- **Don't** mix paper and shell neutrals. Writing Cream (`oklch(0.965 0.014 85)`) is reserved for the manuscript surface. It is never a panel background, modal fill, or sidebar section.
- **Don't** add a SaaS metric dashboard. The book dashboard is an overview of the work (chapters, activity heatmap); it has no hero numbers, no progress rings and nothing that competes with the writing surface. Inside the editor, the status bar at the bottom is enough.
- **Don't** add decorative shadows or glassmorphism to shell panels. Shadows come only from the shadow tokens and only on floating elements; blur only under the Glass Rule exception.
- **Don't** write literal sizes, radii, shadows or colors in components. Use `--fs-*`, `--r-*`, `--shadow-*` and the color tokens.

## 7. Scrollbars

Every scrollable container in the product uses one of three explicit scrollbar patterns. Never leave scrollbars at browser default.

### Three Patterns

- **Thin panel** (`.sb-body`, `.rp-body` and similar overflow panels): `scrollbar-width: thin; scrollbar-color: var(--surface-3) transparent`. A minimal thumb, no visible rail. The thumb appears only when the user scrolls.
- **Hidden** (`.tb` toolbar): `scrollbar-width: none` + `::-webkit-scrollbar { display: none }`. The container is overflow-scrollable but the scrollbar is completely invisible — toolbars communicate overflow with fade gradients or truncation, not a scrollbar.
- **Sheet** (`.sheet-wrap`): Custom webkit — 5px width, pill thumb (`border-radius: 999px`), `var(--surface-3)` fill at rest, `var(--border-strong)` on hover, transparent track. The manuscript scroll container is the most prominent in the product, so its scrollbar gets a deliberate hover state.
- **Global fallback** (`html::-webkit-scrollbar` for the window itself, `.as ::-webkit-scrollbar` for containers): 10px width, `var(--border)` thumb, transparent track — for any `.as` child container not explicitly covered above.

Firefox has no `::-webkit-scrollbar`: it gets `scrollbar-color` on `:root` inside `@supports not selector(::-webkit-scrollbar)`. Outside that guard the inherited property would switch the webkit styles off. Native sliders and checkboxes take the accent through `accent-color` on `:root`. Autofilled `.input` fields keep the field colours: the browser sets its own background with `!important`, so it is covered by an inset `box-shadow`.

### Named Rules

**The Invisible Track Rule.** The scrollbar rail (track) is always `transparent`. Never give it a background fill. Only the thumb is visible.

**The Pill Thumb Rule.** All webkit scrollbar thumbs use `border-radius: 999px`. No rectangular thumbs.

**The Warm Thumb Rule.** Thumb color comes from the surface/border token family — `var(--surface-3)` or `var(--border)`. Never use a pure grey or achromatic value.

## 8. Motion & Transitions

The studio is calm at rest. Motion communicates state change, not delight. Every transition is short and purposeful.

### Timing Vocabulary

| Token | Duration | Use |
|---|---|---|
| `--dur-instant` | `0.1s` | Immediate state toggle: button active background, pressed state |
| `--dur-hover` | `0.12s` | Hover response: toolbar button color, color swatch scale, dropdown entry |
| `--dur-spring` | `0.13s` | Entry spring (see easing below): bubble menu, modal, dropdown appear |
| `--dur-fast` | `0.15s` | Fade-in, link and chip color transitions, sidebar book title hover |
| `--dur-exit` | `0.09s` | Any exit animation (~70% of enter duration) |
| `--dur-panel` | `0.22s` | Sidebar, right panel slide entry |
| `--dur-page` | `0.2s` | Page transitions, editor mode crossfade, scrollbar thumb hover |

### Easing Curves

| Token | Value | Use |
|---|---|---|
| `--ease-enter` | `cubic-bezier(0.16, 1, 0.3, 1)` | Entry-only: elements that physically appear (bubble, modal, toast). Decelerates without overshoot: the studio does not bounce. Never on persistent UI. |
| `--ease-out-quint` | `cubic-bezier(0.22, 1, 0.36, 1)` | Standard deceleration: dropdowns, panel slides, page transitions |
| `--ease-out-expo` | `cubic-bezier(0.16, 1, 0.3, 1)` | Decisive, confident: mode switching, hero moments |

### Keyframes

**Implemented:**
- **`bubble-in`**: `opacity 0→1, translateY(5px)→0, scale(0.96)→1` — bubble menu entry.
- **`toast-in`**: `opacity 0→1, translateY(8px)→0, scale(0.96)→1` — toast notification entry.
- **`slide-down`**: `translateY(-100%)→0` — panel slide in from above.
- **`spin`**: `rotate 360deg` linear infinite — page loading spinner (0.75s).
- **`blink`**: step-based opacity toggle — text cursor blink.

**Also implemented:**
- **`dropdown-in`**: `opacity 0→1, translateY(-6px)→0, scale(0.98)→1` — context menus, user dropdown, status menu, sound popup. Duration: `--dur-hover`, easing: `--ease-out-quint`.
- **`modal-in`**: `opacity 0→1, scale(0.97)→1` — VersionModal and any full-screen overlays. Duration: `--dur-spring`, easing: `--ease-enter`.
- **`fade-in`**: `opacity 0→1` — editor mode panel crossfade, scrim, page transitions. Duration: `--dur-fast`.
- **`panel-enter-right`**: `translateX(100%)→0` — mobile right panel slide-in. Duration: `--dur-panel`, easing: `--ease-out-quint`.
- **`scale-flash`**: `scale(1)→scale(1.08)→scale(1)` — copy-confirmation micro-interaction. Duration: `0.2s ease-out`.
- **`shimmer`**: `translateX(-100%)→translateX(200%)` — skeleton loading highlight sweep. Duration: `1.4s ease-in-out infinite`. Applied via `.skeleton::after` pseudo-element.

### Named Rules

**The Reduced Motion Rule.** A global `prefers-reduced-motion: reduce` block in `design-system.css` stops keyframe animations and limits transitions to color, background, border, outline, opacity, fill and stroke: movement disappears, state changes stay visible. Decorative loops (the landing float) are also switched off at their own selector.

**The Layout Property Rule.** Never animate `width`, `height`, `padding`, or `margin`. Only `color`, `background`, `opacity`, `transform`, and `border-color` are permitted in transitions.

**The No-Bounce Rule.** No easing in the system overshoots. Hover states, color changes and persistent UI use `ease-out` curves; elements already visible never move on hover.

**The Exit Speed Rule.** Exit animations are always ~70% of the corresponding enter duration. User has already committed to the action and is waiting for what comes next — don't make them watch the departure.

**The Page Change Rule.** A page fades in but never fades out: a leaving page stays in the flow above the new one and throws off its scroll position. Back and Forward return the reader to where they were reading (`src/lib/useScrollToTop.ts`), a link opens the new page from the top. On the landing this needs real section heights, so a returning reader gets it without `.lnd-defer`.

**The Hero Motion Rule.** The editor mode transition (`studio → page`) is the one signature animation in the product. The crossfade of panels as the manuscript expands to full screen should feel like the studio going quiet — calm, deliberate, with the manuscript taking over. This is not a UI transition; it is the product's core promise made visible.

**The Still Landing Rule.** Below the hero the landing does not animate on scroll: no reveals, no parallax. The prerendered sections are already on screen when React mounts, so a reveal hid the section being read and brought it back about half a second later (measured on 2026-12-27, desktop and phone). Mockups and price cards do not move on hover either: a card that lifts away from the cursor loses the hover and trembles at its lower edge. The only entrance is the hero text, on navigation from another page of the site (`heroContainerVariants`, 50 ms stagger). Test: `src/pages/Landing.motion.test.tsx`.

**The Live Example Rule.** An example window on the landing either works or does not look clickable. The chapter board really reorders (`LandingBoard`), a place on the map lists its chapters and heroes (`LandingMap`), the editor example opens any of the six chapters on the sheet and another one beside it, and its modes and side tabs switch. On a phone the example's parts stand one under another (chapter picker, sheet, side panel): a panel over the sheet cut the lines mid-word. The hero window is a snapshot, so a press on it outside the hero's name opens the same editor in `/demo`. Every live control is a real button of at least 44 px, reachable by keyboard, never inside `aria-hidden`. Motion there only answers the visitor's own action. All windows show one book, «Северный архив» from the demo, and take text from `sample.ts` and `sampleChapters.ts`; `landingPlaces.test.ts` checks the map facts against the chapter texts. Drag and drop loads when the board is near the screen and must stay out of `modulepreload` (`scripts/prerender.mjs`). Tests: `src/components/LandingLiveExamples.test.tsx`, `e2e/landing-board.spec.ts`.

**The Prerender Entrance Rule.** When the prerendered landing is already on screen, the first page mounted by React does not fade in from zero: `PageMotion` and the landing hero start from their final state (`src/lib/prerendered.ts`, one-shot). Otherwise React replaces a painted heading with an invisible one, and the browser measures LCP only when the fade reaches full opacity (measured on 2026-12-13: about 1.5 s on Slow 4G with a 4x slower CPU). Later navigations enter as usual.

**The Prerender Layer Rule.** The prerender never leaves the screen before the page is there. Before the first React render it moves into a `#prerender` layer beside `#root`, and `#root` is kept out of sight (`visibility: hidden`, not `display: none`, so the page can measure itself). The first mounted `PageMotion` removes the layer in a layout effect, in the same frame the page appears. Anything that can replace the first page without `PageMotion` (the maintenance screen, the error boundary) must call `releasePrerender` itself, or the layer stays on top of it. A reader who is already acting on the prerender keeps their place: the first wheel, touch, press, key or scroll turns off `.lnd-defer` (`lnd-show-all` on `<html>`), because deferred sections only have estimated heights and the prerender and the page would disagree about where everything is. Controls a reader may press on the prerender are links, not buttons with a script handler.

**The Still Heading Rule.** Nothing above the hero heading may move it when web fonts arrive. React paints the heading anew after the fonts have loaded, and a half-pixel shift is enough for the browser to count it as a larger element and move LCP to that second paint. Text above the heading gets an explicit line height and sits in a block-level box, not `inline-flex` (guarded by `e2e/landing-hero-shift.spec.ts`; measured on 2026-12-13: median 4.8 s → 3.3 s on a local build).

**The Demo Invitation Rule.** `/demo` has one primary button, in the top bar. Hints sit in the page flow under it (`.demo-guide`), never over the text, the controls or the cookie banner; below 1100 px they shrink to one line. Under a section the way to one's own book is a pair of quiet text links (`.own-book--quiet`); buttons appear only after the visitor finishes the three steps or presses a closed section. No counters beyond «1 из 3», no rewards, timers or pop-ups. On a phone the only fixed strips are the top bar and the section row (`.demo-nav`, targets of 44 px). Code: `src/components/DemoGuide.tsx`, `DemoNav.tsx`, `OwnBookLinks.tsx`.

**The Hero Shot Rule.** The landing hero shows the real editor: two snapshots of `/demo` in `public/hero/` (desktop and phone) with the live character card on top. CSS alone picks the frame and places the card, so the prerendered page is correct before JavaScript loads. After a change to how the editor looks, recapture both with `node scripts/capture-hero.mjs <dev server URL>` (needs `ffmpeg` in `PATH`: lossless WebP within 150 KB desktop and 80 KB phone). The script writes the files and `src/data/heroCapture.ts`; do not edit that file by hand. Before the shot it puts the demo menu back into the studio order without locks: the landing shows the studio, not the demo.

## 9. Light Theme

The light theme activates via `[data-theme="light"]` on `<html>`. Surfaces (`--bg-*`, `--surface-*`, `--border-*`), ink, colored text tokens (see the Accent Stability Rule), shadow tokens and `--scrim` are overridden. Paper/manuscript variables are identical in both themes.

`[data-theme="dark"]` on any element restores the dark tokens inside it. The landing hero window uses this: it shows a dark snapshot, so the card over it stays dark in the light theme.

### Surface Hierarchy (Light)

Light surfaces use a parchment-linen family (hue 55–70), with luminance inverted relative to dark mode:

- `--bg: oklch(0.91 0.010 68)` — main area, medium parchment. The "desk." Noticeably darker than the paper surface to ensure the sheet is visible.
- `--bg-deep: oklch(0.86 0.014 65)` — sidebar, status bar, right panel. Deeper parchment.
- `--surface` → `--surface-3`: steps from 0.95 (hover/elevated) down to 0.83, all carrying chroma 0.010–0.012 toward hue 55–65.

### Ink (Light)

Dark warm charcoal, not pure black. All ink values carry a warm brown tint (hue 60):

- `--ink: oklch(0.18 0.022 60)` — primary text.
- `--ink-2 … --ink-4`: step up in lightness toward `oklch(0.465 0.012 60)` (ghost/metadata) — ≥4.5:1 on bg-deep/bg/surface/surface-2.

### Named Rules

**The Accent Stability Rule.** `--accent` (Sienna Ink) and `--accent-2` (Lamplight Amber) keep their **hue** between themes, not their lightness. In the light theme every coloured text token (`--accent`, `--accent-2`, `--ok`, `--warn`, `--danger`, `--info`) is redefined darker (L≈0.43–0.47) — the dark-theme values gave 1.2–3.3:1 on parchment. White text sits only on `--accent-deep` / `--danger-deep` fills (≥6:1). Contrast is verified with the OKLCH→WCAG script from the 2026-10-22 audit.

**The Paper Stability Rule.** `--paper`, `--paper-ink`, `--paper-ink-2`, and all paper-rule/edge variables are theme-invariant. The manuscript surface looks identical in both modes — it is a light cream surface always, not a reactive surface.

**The Consent Banner Footprint Rule.** The cookie banner (`CookieBanner`) must never hide a decision. On the wide landing's first screen it is a card in the empty left column, so it does not cover the editor window or its caption. As soon as the page scrolls (`cookie-banner--scrolled`) it becomes a low one-row bar across the bottom (about 58 px), because a corner card would cover pricing cards and mocks. On narrow screens it is a flat bottom panel (about 16% of a 390×844 screen); shortening it further means changing the consent text, which is a legal decision (see `.agents/pd-playbook.md`), not a layout one. Measured on 2026-12-15 with Chrome at 1440×900: card 440×152 → bar 880×58 after scrolling. The bar is `border-box` and subtracts the left and right safe-area insets from its width (guarded by `e2e/safe-area.spec.ts`): on a landscape iPhone a content-box bar slid under the notch. Full-height screens end above the banner while it is open: `.as-app`, the editor, `.demo-shell` and `.auth-page` subtract `--cookie-banner-space` from their height (guarded by `e2e/cookie-banner-book.spec.ts`). Do not set an inline `height` on `.as-app`: it overrides this, and on a phone the banner used to cover the “next chapter” button with nowhere left to scroll. A long public page (`.doc-page`, `.asheet-page`) ends with a spacer of `--cookie-banner-space`, so its last button can be scrolled out from under the banner (`src/styles/cookieBannerEnd.test.ts`). The export window (`.export-page`) subtracts the same space from its height, because its buttons stand at the very bottom.

**The Landing Text Floor Rule.** On the landing, text that carries a decision or an action (badges, prices' notes, links, buttons) is never below 11 px (`--fs-meta`), and the note under a price is 12 px (`--fs-sm`). `--fs-tiny` (9.5 px) and `--fs-label` (10.5 px) stay for dense in-app labels; they are not for the landing. White text sits only on `--accent-deep` (see the Accent Stability Rule): the Pro badge (“Для большой книги”) on plain `--accent` measured 3.1:1. A text button inside a hover card gets a 24 px touch zone through padding cancelled by a negative margin, so the layout does not move. Paragraphs on the landing use `text-wrap: pretty` and headings `text-wrap: balance`, so a single word never hangs on the last line.

**The Warm Neutral Doctrine (Light).** The same rule applies in light mode: every neutral carries fractional chroma toward hue 50–85. Pure white (`oklch(1 0 0)`) and pure achromatic greys are forbidden. The parchment warmth must be perceptible even at low chroma.

## 10. Breakpoints

One scale, shared by CSS and `src/lib/useResponsive.ts`: **480 / 640 / 768 / 1024 / 1440** (`--bp-*` tokens are reference values; `@media` needs literals). "Below N" is always written `max-width: N-1px` (`479`, `639`, `767`, `1023`), so CSS and JS switch at the same pixel.

**The Touch Target Exception.** Rules that enlarge controls to 44×44px use `(max-width: 768px), (pointer: coarse)`: a tablet keeps the desktop layout at any width but is operated by finger. A laptop with a mouse keeps compact controls even if its screen is touch, because its primary pointer is fine. What only a tablet needs lives in one block at the end of `design-system.css` (`(pointer: coarse) and (min-width: 768px)`). Layout changes use `767px`. The e2e test `section-toolbar.spec.ts` checks both sides of this edge.

**The iOS Field Rule.** iOS Safari zooms the page when a field with text below 16px gets focus, and does not zoom back. One rule in `design-system.css` (`@supports (-webkit-touch-callout: none)`, true only on iOS) sets every text field to 16px there; desktop and Android keep their sizes. A `textarea` whose text is meant to be larger gets the class `field-large`, otherwise the rule shrinks it to 16px.

**The Keyboard Rule.** The on-screen keyboard changes neither `dvh` nor the size of a `position: fixed` layer, so a full-height dialog keeps its buttons under it. `Dialog` handles this (`src/lib/useKeyboardInset.ts`): while the keyboard is open, `.dialog-scrim` pads itself to the visible part and gets `data-keyboard`; a dialog with a long header or footer hides the explanations there (`.fork-modal-*`). Size a dialog with `100%`, never `100dvh`.

**The First Minute Rule.** Review a screen in the state a new author sees, not only with data: just created and empty, exactly one item, nothing to choose from, on a phone with the keyboard open. A disabled button does not explain itself: if the reason is not visible next to it, keep it enabled and answer the tap (as «Добавить связь» does).

A component may use its own breakpoint only when its content dictates it, with a comment saying why (the export preview at `959px`; the editor's right panel at `1280px`: a full 680px sheet beside the 260/320px columns would need 1340px, but at 1280px the panel matters more than 60px of sheet; below 1280px it slides in from a toolbar button instead of squeezing the sheet further).

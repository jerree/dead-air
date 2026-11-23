# Dead Air — Visual Design Spec

## Concept

**Dead Air is a signal console.** The UI should feel like a piece of cold-war
listening equipment that was left running in a basement: dark green-black metal,
phosphor readouts, brass fittings, worn etched labels, and a bakelite handset.
The horror comes from restraint and atmosphere, not ghosts, pumpkins, or clip art.

Both apps are the same machine on different channels:

- **DeadRinger — CH 01 / RECEPTION.** Amber accent. Answers calls, books jobs,
  forwards summaries to the owner.
- **Saltline — CH 02 / GUARDIAN.** Phosphor green accent. Monitors calls, scores
  risk, alerts a trusted contact.

The shared shell must make this obvious: identical hardware, different channel
plate, accent, and readouts.

## Non-negotiables

Do **not** use any of the following:

- Purple, blue, or rainbow gradients; glassmorphism; blurred cards; floating orbs.
- Emoji icons. Use text labels, CSS-drawn shapes, or inline SVG.
- Inter, Roboto, or the default system UI font as the main typeface.
- Pill buttons, 12–24px rounded cards, or drop-shadow "elevation".
- Centered hero sections with a giant gradient headline.
- Stock photos, generated images, external image files, or runtime web fonts.
- Continuous distracting animation, autoplay audio, or parallax.
- Colour as the only signal for risk.

## Tokens

Keep the existing `--da-*` token names. Change their values and add new tokens.
Do not rename tokens used by app CSS.

```css
:root {
  /* surfaces */
  --da-bg:          #070a08;
  --da-bg-raised:   #0d120e;
  --da-bg-sunken:   #050806;
  --da-border:      #243027;
  --da-line-bright: #3a4a3d;

  /* text */
  --da-text:        #e6e1d1;
  --da-text-muted:  #a8a695;

  /* accents */
  --da-amber:       #ffb347;
  --da-amber-dim:   #5a3a12;
  --da-green:       #7dffa0;
  --da-green-dim:   #14361f;
  --da-red:         #ff6b5a;
  --da-red-dim:     #3a0f0b;
  --da-yellow:      #ffd166;
  --da-yellow-dim:  #3a2e0a;

  /* hardware */
  --da-brass:       #b08d57;
  --da-brass-hi:    #d8b878;
  --da-paper:       #d9d2bd;
  --da-ink:         #1a1a14;

  /* channel accent, overridden per app */
  --da-accent:      var(--da-amber);
}
```

Type:

```css
--da-font-machine: ui-monospace, "Cascadia Mono", "SF Mono", Consolas,
                   "Liberation Mono", monospace;
--da-font-voice:   Georgia, "Times New Roman", serif;
--da-font-family:  var(--da-font-voice);
```

- Machine type: labels, headings, buttons, inputs, data, agent speech.
- Voice type: caller speech and human-facing prose.
- Headings: machine, uppercase, weight 600, letter-spacing 0.08–0.14em.
- Body: 16px minimum. Transcript 18px/1.5. Inputs 16px (avoid mobile zoom).
- Labels: 11px, uppercase, tracking 0.14em.

Spacing: 4px base (`4 / 8 / 12 / 16 / 24 / 32 / 48 / 64`). Keep existing
`--da-space-*` names and add `--da-space-2xl: 4rem` if needed.

Radii: `--da-radius-sm: 1px; --da-radius-md: 2px; --da-radius-lg: 2px;`
Hardware is square. No pills.

Transition: `--da-transition: 140ms cubic-bezier(0.2, 0.8, 0.2, 1);`

## Texture and hardware (CSS only)

No image files. Use gradients, borders, inset shadows, and pseudo-elements.
Inline SVG data URIs are allowed for noise only, at low opacity.

- **Page:** radial vignette from `#0c110d` to `#040605`, plus a fixed
  `repeating-linear-gradient` scanline overlay (1px dark line every 3px,
  opacity ≤ 0.35), pointer-events none.
- **Panel:** `linear-gradient(180deg, #121a14, #0b100c)`, 1px `--da-border`,
  inset top highlight `inset 0 1px 0 rgba(255,255,255,0.04)`, hard black outer
  edge `0 0 0 1px #000`.
- **Brass:** `linear-gradient(180deg, #d8b878, #8a6a3c 55%, #b08d57)`.
- **Etched label:** muted text with `text-shadow: 0 1px 0 #000`.
- **Screws:** four small radial-gradient circles in the corners of the phone
  body, drawn with background layers. No extra markup required.
- **Coiled cord:** a 10–12px pseudo-element on the phone's right edge using a
  repeating-radial-gradient; desktop only, hidden below 900px.

## Layout

### Desktop (≥ 1100px)

- App max-width 1440px, centred, 24px page padding.
- **Masthead** (`.dr-header` / `.sl-header`): full-width strip with a 1px bottom
  rule. Left: small etched platform line `DEAD AIR // SIGNAL CONSOLE`, then the
  app name as `h1` (machine, 32–40px, uppercase). Right: channel plate
  (`CH 01 / RECEPTION` or `CH 02 / GUARDIAN`), three status LEDs
  (`POWER`, `LINE`, `ALERT`), and a static clock readout.
- **Main grid:** `7fr / 4fr` with 24px gap, `align-items: start`.
  - Left: phone frame, then the control deck (preset keys + line-in input).
  - Right: stacked readout panels.
- Phone is the hero: fills the column, min-height 420px, transcript scrolls
  inside the screen with a max-height of ~55vh.

### Mobile (< 900px)

- Single column: masthead, phone, control deck, readouts.
- Masthead wraps; LEDs collapse to a single `LINE` LED.
- Preset keys become a horizontal scroll row with `scroll-snap`.
- Line-in input sits directly under the phone; keep it reachable, not fixed.

### App-specific

- DeadRinger: `--da-accent: var(--da-amber)`; channel `CH 01 / RECEPTION`;
  status dot amber; preset keys Book, Quote, Hours, Emergency, Scam.
- Saltline: `--da-accent: var(--da-green)`; channel `CH 02 / GUARDIAN`;
  status dot green; preset keys Bank, Prize, Family, Tech, Refund, Safe.

## Components

Keep every component prop, export, and ARIA contract unchanged. Restyle markup
and class names only where necessary; update TSX and CSS together.

### PhoneFrame (`.da-phone`)

- Brass bezel around a bakelite body; inset dark screen with a 40px inner shadow.
- Four corner screws (CSS backgrounds). Optional coiled cord on the right.
- Header inside the screen: `LINE 01 — {caller}` in 11px machine uppercase,
  status LED + status text on the right.
- Screen overlay: scanlines and a very subtle phosphor glow on agent text.
- No new props. Keep the `<section>` root and `aria-label`.

### Transcript (`.da-transcript`)

- No bubbles, no rounded corners, no right alignment.
- Each turn is a full-width row with a 2px left rule:
  caller uses `--da-border`; agent uses `--da-accent`.
- Label above text: `CALLER` / `AGENT`, 11px machine, muted; agent label uses
  `--da-accent`.
- Caller text: 18px voice, `--da-text`.
- Agent text: 16–17px machine, slightly brighter; small `text-shadow` glow.
- Empty state: `LINE OPEN — AWAITING SIGNAL` with a blinking block cursor
  (disabled under reduced motion).
- Auto-scroll to the newest turn. Keep `aria-live="polite"` and
  `aria-relevant="additions"`.

### RiskMeter (`.da-risk-meter`)

- Header: `THREAT LEVEL` (11px machine, muted) and a level stamp on the right:
  `LOW` / `MEDIUM` / `HIGH`, machine bold, uppercase, with a small CSS-drawn
  shape before it (circle / triangle / square).
- Meter: 20-segment horizontal VU bar, 18px tall, inset track. Segments are
  drawn with `repeating-linear-gradient`; the filled width is the score.
  Segment colour: green / yellow / red by level.
- Brass needle at the score position (2px, glow). Set the position with an
  inline CSS custom property (e.g. `--da-score`) rather than new props.
- Reasons: heading `SIGNALS DETECTED` (11px machine, muted), then a list of
  12px machine rows, each prefixed by a 6px LED square. Use red LEDs for high,
  yellow for medium, green for low. Keep the `<ul>` and reason text.
- Preserve `role="meter"`, `aria-valuenow/min/max`, and the level description.

### AlertPanel (`.da-alert-panel`)

- **Active:** a teletype paper slip. `--da-paper` background, `--da-ink` text,
  dashed top edge, 1px ink border. Header stamp `OUTBOUND ALERT` in red,
  uppercase, rotated -2deg. Recipient line 11px machine uppercase, then the
  message in 14px machine. One 600ms border pulse on arrival, then static.
- **Empty:** dark inset panel with a dashed hairline and
  `NO OUTBOUND TRAFFIC` in 11px machine, muted.
- Keep `role="alert"` when active and `role="status"` when empty. Keep
  `aria-live` and `aria-atomic`.

### Preset keys (app CSS)

- Rectangular physical keys, 44px min-height, 1px brass top edge, dark key face.
- Label 11px machine uppercase, tracking 0.12em, centred.
- Hover: brass border. Pressed: translateY(1px), darker face. Focus-visible:
  brass ring. No pills, no shadows beyond a 1px bevel.

### Line-in input (app CSS)

- Visible `LINE IN` label above the field (11px machine, muted).
- Field: 16px machine, dark inset, 1px bottom rule; focus turns the rule brass.
- Submit button: 44px, brass border, machine uppercase; reads `SEND` for
  DeadRinger and `LISTEN` for Saltline.
- Keep the existing label/`htmlFor` and Enter-to-submit behaviour.

### Readout panels (app CSS)

- Summary, booking, trusted contact, family log: dark panels, 1px border,
  heading 11px machine uppercase muted, content 16px machine or voice.
- Booking rows use dotted leaders: `SERVICE ....... Leaking tap`.
- No cards inside cards. One border level only.

## Motion

- Console boot: one 400–500ms flicker on first paint, then steady.
- New transcript turn: 120ms fade + 4px rise.
- Risk segments illuminate with a 40ms stagger on level change.
- Alert arrival: one 600ms border pulse.
- Key press: 1px translate only.
- No infinite loops. Under `prefers-reduced-motion: reduce`, remove flicker,
  stagger, cursor blink, and scanline drift.

## Accessibility

- Contrast: `--da-text` on `--da-bg` ≥ 7:1; muted ≥ 4.5:1; accent ≥ 4.5:1.
- Body text 16px minimum; transcript 18px; labels never below 11px.
- Focus-visible: 2px brass outline with 3px offset on every interactive element.
- Keyboard: full tab order, Enter submits, no focus traps.
- Risk uses word + shape + colour, never colour alone.
- Preserve all existing roles, labels, and live regions. Avoid double
  announcements (do not add extra `aria-live` to the same content).
- Honour `prefers-reduced-motion` and `prefers-contrast: more`.

## Implementation constraints

- Do not change `packages/engine`, engine logic, app state logic, or component
  props/exports.
- Do not add dependencies, image files, icon libraries, or runtime web fonts.
- Only edit `packages/ui/src/theme.css`, the four shared component TSX files,
  `apps/deadringer/src/app.css`, `apps/saltline/src/app.css`, and minimal
  masthead markup in each `App.tsx`.
- Keep all 72 engine tests passing. Typecheck and build both apps.

## Acceptance checklist

- No purple/blue gradients, emoji, Inter, pills, or glass.
- Reads as hardware: bezel, screws, etched labels, LEDs, brass.
- Both apps unmistakably the same machine on different channels.
- High risk is obvious at a glance and announced correctly.
- Legible at 100% zoom on 1366×768 and 390×844.
- Keyboard-only pass works, focus always visible.
- `npm test`, `npm run typecheck`, and both builds pass.

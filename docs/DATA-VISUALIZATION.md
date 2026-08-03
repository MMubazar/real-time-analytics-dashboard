# Data visualization

The colour palette was **measured, not chosen**. This document records what was
validated, and — more usefully — the constraints those measurements impose on the UI.

Single source of truth in code: [`apps/web/src/lib/viz-tokens.ts`](../apps/web/src/lib/viz-tokens.ts).
CSS mirrors it in [`globals.css`](../apps/web/src/app/globals.css); the two must agree.

---

## The palette

Chart surfaces: light `#fcfcfb`, dark `#1a1a19`. Every measurement below is against
those, because contrast is only meaningful against the surface a chart actually renders on.

### Categorical series

| Slot | Hue | Light | Dark |
|---|---|---|---|
| 1 | blue | `#2a78d6` | `#3987e5` |
| 2 | orange | `#eb6834` | `#d95926` |
| 3 | aqua | `#1baf7a` | `#199e70` |

Assigned **in fixed order, by entity**. Series 1 is always slot 1. Assigning by current
rank would repaint the survivors when a series is filtered out, betraying a reader who
learned "revenue is blue".

### Sequential — heatmap magnitude

One hue, blue, light→dark, 13 steps from `#cde2fb` to `#0d366b`. A rainbow scale would
imply the hues mean different *kinds* of thing rather than more and less of one thing,
and the eye cannot order hues by magnitude anyway.

Zero maps to the surface, not to the ramp's lightest step, so an hour with no sessions
reads as genuinely empty. The scale is square-rooted: a linear ramp collapses a
long-tailed distribution into the two palest steps.

### Ordinal — funnel stages

Light `#86b6ef → #5598e7 → #2a78d6 → #184f95`, dark `#cde2fb → #9ec5f4 → #6da7ec → #3987e5`.

Funnel stages are genuinely ordered, so a single-hue ramp that darkens with depth encodes
that. Four categorical hues would imply four unrelated categories and waste the identity
channel on something the vertical position already says.

The light ramp starts at step 250 and the dark one ends at step 600 — the limits at which
the end nearest the surface still clears 2:1.

### Status — reserved

`good #0ca30c` · `warning #fab219` · `serious #ec835a` · `critical #d03b3b`

Never reused as "series 4", and never the sole carrier of meaning: each ships with a glyph
and a text label. On the light surface `warning` and `serious` are sub-3:1 by design, and
the label is the mitigation.

### Previous-period comparison

Neutral gray `#898781`, dashed — deliberately **not** a second categorical hue. "The same
metric, earlier" is not a different entity; giving it slot 2 would make the reader hunt
for a second thing being measured.

---

## Validation results

Run with the palette validator, not judged by eye.

**Doughnut, 3 slices — all-pairs** (any slice may be compared with any other):

```
light  CVD ΔE 9.2 (deutan)   normal-vision ΔE 24.0   PASS
dark   CVD ΔE 9.4 (deutan)   normal-vision ΔE 20.9   PASS
light  contrast: #1baf7a at 2.74:1  → WARN, relief required
```

**Line/bar, 2 series — adjacent pairs:**

```
light  CVD ΔE 24.7 (protan)  normal-vision ΔE 33.6   PASS  all ≥ 3:1
dark   CVD ΔE 26.8 (protan)  normal-vision ΔE 31.8   PASS  all ≥ 3:1
```

**Funnel ordinal ramp, 4 steps:**

```
light  monotone L, gaps ≥ 0.06, light end 2.06:1, hue spread 3°   PASS
dark   monotone L, gaps ≥ 0.06, light end 4.79:1, hue spread 2°   PASS
```

---

## What the numbers forced

This is the part worth reading. Three UI decisions are consequences of measurement, not
preferences.

### 1. The device breakdown is a doughnut with three slices

In a pie **any** slice may be compared with any other, so the palette must clear the
separation floors across all pairs rather than only adjacent ones. Only the first three
categorical slots do. A fourth would put yellow beside orange, which fails outright
(normal-vision ΔE 13.7 light, CVD 4.8 dark).

`DevicePieChart` therefore folds anything past three into "Other (n)" — enforced in code
via `ALL_PAIRS_SERIES_CAP`, not left to the caller.

### 2. The region breakdown is a horizontal bar, not a pie

Six regions cannot be safely coloured as six slices. A bar also compares close values
better than angles do, and the labels are words — "North America", "Middle East" — which
read straight on a horizontal axis instead of rotating 45° or colliding.

Every bar is the **same** colour. Colouring each bar darker-where-bigger is a value-ramp
on nominal categories: it double-encodes bar length as hue, burns the only free channel on
information the bar already shows, and spans the lightness band so the palette checks fail
by construction.

### 3. Every chart has a table view

The light-mode contrast WARN on the aqua slot obligates relief. Two things provide it:

- The doughnut labels its percentages **directly** beneath the chart, not only on hover.
- `ChartCard` gives every chart a table twin, toggled from its header.

That also satisfies the broader rule that a value must never be reachable only by
hovering, and that nothing is conveyed by colour alone.

---

## Other rules the charts follow

**No dual-axis charts, anywhere.** Two y-scales let the alignment be arbitrary, which
invents a correlation the data does not contain. It is the single most misleading thing a
dashboard can do. So:

- Revenue (currency) and orders (count) are **two cards**, not one with two axes.
- Pageviews and sessions **share** a chart — both are counts on a comparable scale.
- Bounce rate (percent) gets its own card.

`TimeSeriesChart` does not offer a second axis, so this cannot be worked around.

**Mark geometry.** 2px lines; markers hidden until hover, then 5px with a 2px
surface-coloured ring so overlapping series stay separable. Bars have a 4px radius on the
value end only — the baseline end stays square so the bar reads as anchored — with a 2px
surface gap between adjacent bars. A *gap*, never a border drawn around the marks.

**Chrome recedes.** Hairline gridlines on the value axis only; vertical gridlines on a
time axis add noise without helping anyone read a value. Solid, never dashed — dashing
reads as "projection" or "threshold" when it is just a grid.

**Legends and labels.** A legend appears for two or more series and is omitted for one —
the card title already names it, and a one-item legend is pure chrome. Direct labels are
selective: a number on every point is chaos and goes unread.

**Labels that do not fit go outside.** The funnel only renders a label inside its bar
above 22% width; below that it moves outside. A label clipped by a narrow bar — or cropped
mid-character by `overflow: hidden` — is the most common way a funnel chart ships broken.

**Text wears text tokens.** Values, axis labels, and legends stay in primary/secondary/
muted ink, never the series colour. A coloured swatch beside them carries identity.

**Figures.** Proportional digits on hero and KPI values; `tabular-nums` only where numbers
stack vertically (table rows, axis ticks). Equal-width digits make `121` look loose at
display size. Everything stays in the system sans — no display or serif face.

**Heatmap is DOM, not canvas.** 168 cells need no scales and no axes, and as real DOM every
cell is individually focusable and screen-reader addressable, which a canvas heatmap never
is. It always renders all 168 cells: a sparse grid would let CSS pull later cells into
earlier slots, so 3am Tuesday would render where 4am Tuesday belongs.

---

## Dark mode

Selected, not flipped. The dark column is the same eight hues re-stepped for the dark
surface and validated as a set against it — an automatic lightness inversion would break
both the contrast floor and the CVD separation.

Both modes are declared under two CSS scopes: a `prefers-color-scheme` media query for the
OS setting, and a `[data-theme]` attribute for the in-app toggle. The toggle must win in
both directions, so the media block is wrapped in `:where(:not([data-theme='light']))` —
keeping its specificity at zero so an explicit light stamp beats OS dark.

A blocking inline script in `<head>` stamps the stored theme before first paint. Without
it, dark-mode users get a white flash on every load; a deferred script runs too late.

---

## Adding a chart

1. **Pick the form from the data's job.** Magnitude → bar. Change over time → line/area.
   Part-to-whole at a glance, ≤ 6 segments → doughnut. One number → a stat tile, not a
   one-bar chart.
2. **Check the series count against the pairlist.** Adjacent-only (line, bar, stacked) → up
   to 2–3 slots. All-pairs (pie, scatter) → **3 maximum**.
3. **Assign colour by job.** Identity → categorical, in fixed order. Magnitude →
   sequential, one hue. Ordered stages → the ordinal ramp. State → status tokens.
4. **Re-run the validator** if you introduce a colour not already in `viz-tokens.ts`. Do not
   reason about ΔE.
5. **Wrap it in `ChartCard`** with `tableColumns` and `tableRows`. The table twin is not
   optional.
6. **Confirm one axis.** If two metrics have different units, that is two cards.

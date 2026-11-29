# @habitloop/ui

Reusable **Lit 3** web components for HabitLoop: activity summaries, challenge cards, partner
connection tiles and pure-SVG chart widgets. Framework-agnostic custom elements with the `hl-` prefix,
styled through CSS custom properties, consumed by the SvelteKit app (`frontend/web`).

| Element | Purpose |
|---|---|
| [`hl-activity-summary`](#hl-activity-summary) | Habit card: category stripe/icon, schedule, today chip, streak, completion ring |
| [`hl-challenge-card`](#hl-challenge-card) | Challenge tile: cover, badges, dates, participants, progress to goal |
| [`hl-partner-tile`](#hl-partner-tile) | Wearable / partner app tile: status, last sync, metric mapping |
| [`hl-bar-chart`](#hl-bar-chart) | Bars (optionally stacked / highlighted) with legend |
| [`hl-trend-chart`](#hl-trend-chart) | Daily done/missed + completion-rate line (secondary axis) |
| [`hl-heatmap`](#hl-heatmap) | GitHub-style weekly history grid |
| [`hl-progress-ring`](#hl-progress-ring) | Animated percentage ring |
| [`hl-stat-tile`](#hl-stat-tile) | KPI tile with trend + icon |

## Install / build

The package lives in the npm workspace (`packages/ui`); nothing to install separately.

```bash
npm run build -w @habitloop/ui      # tsc -> dist/ (also part of `npm run build:packages`)
```

Entry points:

* `@habitloop/ui` - element classes, prop types, tiny helpers (`categoryStyle`, `formatPercent`, `relativeTime`).
  Importing a component module defines its element.
* `@habitloop/ui/register` - side-effect module that defines **all** `hl-*` elements.

## Using it from SvelteKit 3 / Svelte 5

Register the elements **in the browser only** (they are never rendered on the server), e.g. in
`src/hooks.client.ts`:

```ts
import '@habitloop/ui/register';
```

Rich values (objects/arrays) must be passed as **properties**; Svelte 5 does that automatically for
custom elements once they are defined, so register before the first render/hydration.

```svelte
<script lang="ts">
  import { goto } from '$app/navigation';
  import { enhance } from '$app/forms';
  let { data } = $props();
</script>

{#each data.activities as a (a.id)}
  <hl-activity-summary
    activity={a}
    stats={data.statsById[a.id]}
    onhl-activity-open={(e: CustomEvent<{ id: string }>) => goto(`/activities/${e.detail.id}`)}
  >
    <!-- host-page forms go into the `actions` slot -->
    <form slot="actions" method="POST" action="?/log" use:enhance>
      <input type="hidden" name="activityId" value={a.id} />
      <button name="status" value="DONE">Done</button>
      <button name="status" value="MISSED">Missed</button>
    </form>
  </hl-activity-summary>
{/each}

<hl-trend-chart card heading="Last 30 days" points={data.trend}></hl-trend-chart>
<hl-heatmap card heading="History" weeks="12" days={data.days} selectable
  onhl-day-select={(e: CustomEvent) => openBackfill(e.detail.date)}></hl-heatmap>
```

Slots: elements without content in `actions` hide the footer area automatically.

Optional typing for Svelte templates (`src/app.d.ts`):

```ts
import type { HlActivitySummary, ActivityOpenDetail } from '@habitloop/ui';

declare module 'svelte/elements' {
  interface SvelteHTMLElements {
    'hl-activity-summary': Partial<Pick<HlActivitySummary, 'activity' | 'stats' | 'compact' | 'href'>> & {
      'onhl-activity-open'?: (e: CustomEvent<ActivityOpenDetail>) => void;
    };
  }
}
```

## Theming (CSS custom properties)

All components read the same tokens from the element itself or any ancestor. Every token is optional.

| Property | Default | Used for |
|---|---|---|
| `--hl-color-primary` | `#4f46e5` | accents, links on hover, rate line, bars |
| `--hl-color-success` | `#16a34a` | Done, connected, good completion, suggested bar |
| `--hl-color-danger` | `#dc2626` | Missed, low completion |
| `--hl-color-warning` | `#d97706` | Pending, streak, medium completion, current bar |
| `--hl-color-muted` | `#64748b` | secondary text, axes, neutral chips |
| `--hl-surface` | `#ffffff` | card / panel background |
| `--hl-surface-2` | `#f8fafc` | footers, nested boxes |
| `--hl-border` | `#e2e8f0` | borders, grid lines |
| `--hl-text` | `#0f172a` | primary text |
| `--hl-radius` | `14px` | card radius |
| `--hl-font` | `inherit` | font family |
| `--hl-shadow` | soft two-layer shadow | card elevation (extra token) |

```css
.dark-section {
  --hl-surface: #111a2e; --hl-surface-2: #0f1729; --hl-border: #24304a; --hl-text: #e5e7eb;
  --hl-color-primary: #818cf8; --hl-color-success: #34d399; --hl-color-danger: #fb7185;
}
```

Category colours/icons (FITNESS, MINDFULNESS, LEARNING, HEALTH, PRODUCTIVITY, SOCIAL, OTHER) are fixed
in `categoryStyle()`; an activity's own `color` (or a challenge's `coverColor`) overrides the accent.

## Components

All events are `CustomEvent`s that **bubble and are composed** and cancelable. Layout is fluid
(works from 320px up); cards fill their container width and `height: 100%`, so put them in a CSS grid.

### hl-activity-summary

```html
<hl-activity-summary activity={a} stats={s} compact href="/activities/42"></hl-activity-summary>
```

| Property | Type | Notes |
|---|---|---|
| `activity` | `ActivitySummaryData` (an `ActivityDto` works as-is) | `{ id, name, category, schedule, status, color?, targetValue?, targetUnit?, today?: { status: 'DONE' \| 'MISSED' \| null, scheduled: boolean } }` |
| `stats` | `ActivitySummaryStats` (an `ActivityStatsDto` works as-is) | `{ currentStreak, completionRate (0..1 \| null), doneCount, missedCount }`; omit to hide streak/ring/counts |
| `compact` | boolean attribute | dense list-row variant (no target / counts) |
| `href` | string | render the name as a link instead of a button |

Today chip (colour + text): `Done ✓` (green), `Missed ✗` (red), `Pending` (amber, scheduled but not logged), `Not scheduled` (grey);
hidden when `activity.today` is absent. Non-ACTIVE activities get a Paused / Completed / Archived badge.
Streak badge: `🔥 n days`. Ring colour reflects completion rate. Schedule text comes from `describeSchedule`.

Events: **`hl-activity-open`** `detail: { id: string }` - name clicked. With `href` set the link navigation still
happens unless you call `event.preventDefault()`. Slot: **`actions`**.

### hl-challenge-card

```html
<hl-challenge-card challenge={c} progress={{ doneCount: 8, goalCount: 20, rank: 2 }} href="/challenges/42">
  <form slot="actions" ...>...</form>
</hl-challenge-card>
```

| Property | Type | Notes |
|---|---|---|
| `challenge` | `ChallengeDto` | cover colour = `coverColor` (falls back to the category colour) |
| `progress` | `{ doneCount, goalCount, rank? }` | shows `done / goal check-ins`, a `role="progressbar"` bar and a `#rank` chip |
| `href` | string | render the title as a link instead of a button |

Shows Public/Private + Upcoming/Active/Ended badges, clamped (3 lines) description, date range, time left /
"Starts in n days", participant count, owner, goal and a "Joined" badge when `challenge.joined`.
Events: **`hl-challenge-open`** `detail: { id }`. Slot: **`actions`**.

### hl-partner-tile

```html
<hl-partner-tile provider={p} connection={conn} activityNames={{ [a.id]: a.name }}></hl-partner-tile>
```

| Property | Type | Notes |
|---|---|---|
| `provider` | `PartnerProvider` | from `PARTNER_PROVIDERS` in `@habitloop/contracts` |
| `connection` | `ConnectionDto \| null` | `status === 'CONNECTED'` renders the connected state |
| `activityNames` | `Record<activityId, string>` | optional; shows `→ Activity name` for mapped metrics |

Initials avatar in the provider colour, kind (Wearable / Partner app), description, status pill
(Connected / Not connected), `Last sync` ("3 min ago", refreshed every 30s), `Events` count, and the metric list:
mapped metrics show `≥ threshold unit` (mapping threshold, else the provider default), unmapped ones "Not mapped";
when not connected the provider's available metrics and default thresholds are listed. A connected tile without
events shows "No events yet". Slot: **`actions`**.

### hl-bar-chart

```html
<hl-bar-chart card heading="Completions by hour" unit="completions" data={hours} labels={{ current: 'Now', suggested: 'Suggested' }}></hl-bar-chart>
```

| Property | Type | Notes |
|---|---|---|
| `data` | `{ label: string; value: number; secondary?: number; highlight?: 'current' \| 'suggested' }[]` | |
| `unit` | string | appended in tooltips / aria (`%` hugs the number) |
| `max` | number | fixed y-axis maximum (otherwise a "nice" maximum is derived) |
| `stacked` | boolean attribute | stack `secondary` on `value` (green = value, red = secondary) |
| `heading` | string | |
| `labels` | `{ value?, secondary?, current?, suggested? }` | legend / tooltip texts (defaults: Done / Missed / Current time / Suggested time / Other) |
| `card` | boolean attribute | render inside a bordered panel |

Highlighted bars: `current` amber, `suggested` green, all other bars dimmed, always labelled with their value; the legend lists
the series that are present. `role="img"` with a summarising `aria-label`; every bar has a `<title>` tooltip.

### hl-trend-chart

```html
<hl-trend-chart card heading="Last 30 days" points={trend}></hl-trend-chart>
```

| Property | Type | Notes |
|---|---|---|
| `points` | `TrendPointDto[]` (`{ date, done, missed, completionRate }`) | |
| `variant` | `'bars'` (default) \| `'area'` | stacked bars or stacked areas |
| `showRate` | boolean (property, default `true`) | completion-rate line on the right 0-100% axis |
| `heading`, `card` | | as above |

Sparse date labels (always ends on the last day), per-day `<title>` tooltip ("Nov 3: 4 done, 1 missed, 80% completion"), line breaks at days without a rate.

### hl-heatmap

```html
<hl-heatmap card heading="History" days={recentDays} weeks="12" end-date="2026-11-29" selectable></hl-heatmap>
```

| Property / attribute | Type | Notes |
|---|---|---|
| `days` | `{ date: 'YYYY-MM-DD'; status: 'DONE' \| 'MISSED' }[]` | `DayStatusDto[]` works as-is |
| `weeks` | number (default 12) | columns; Sunday-first weeks, rows = weekdays |
| `endDate` (attr `end-date`) | `YYYY-MM-DD` (default: browser-local today) | last day shown |
| `selectable` | boolean attribute | days become buttons (keyboard + click) |
| `heading`, `card` | | |

Done = green, Missed = red, no log = neutral, today outlined. Cell size adapts to the container width (horizontal scroll if `weeks` cannot fit).
Events (only with `selectable`): **`hl-day-select`** `detail: { date: string; status: 'DONE' \| 'MISSED' \| null }` - e.g. open a backfill form.

### hl-progress-ring

```html
<hl-progress-ring value={0.82} size="56" label="Completion"></hl-progress-ring>
```

| Property | Type | Notes |
|---|---|---|
| `value` | number 0..1 \| null | `null` renders "–" |
| `size` | number px (default 56) | |
| `label` | string | caption under the ring and accessible name prefix (default name "Completion") |
| `color` | CSS colour | override; default follows the value (>=70% green, >=40% amber, else red) |

Animates from empty on first paint and whenever `value` changes (respects `prefers-reduced-motion`).

### hl-stat-tile

```html
<hl-stat-tile label="Current streak" value={14} hint="best: 21 days" trend="up" icon="🔥"></hl-stat-tile>
```

| Property | Type | Notes |
|---|---|---|
| `label` | string | |
| `value` | string \| number | numbers get thousands separators |
| `hint` | string | small text under the value |
| `trend` | `'up' \| 'down' \| 'flat'` | green ▲ / red ▼ / grey ▬ (with a screen-reader text) |
| `icon` | string | emoji / short text in a tinted bubble |

## Notes

* Reactive properties are declared with `static properties` (no decorators / field initializers), so the package
  compiles with plain `tsc` and works with any bundler or framework that sets properties on elements.
* Module import is side-effect free apart from `customElements.define` (guarded, so double registration is harmless).
* Charts draw in real pixels (the SVG `viewBox` follows the rendered width via `ResizeObserver`) so text stays
  readable on phones. They are flat by default; add the `card` attribute for a bordered panel.
* Dates are plain `YYYY-MM-DD` strings; "today" in the heatmap and challenge timing use the browser's local date.

import { LitElement, css, html, nothing, type TemplateResult } from 'lit';
import {
  describeSchedule,
  type ActivityCategory,
  type ActivitySchedule,
  type ActivityStatus,
  type LogStatus,
} from '@habitloop/contracts';
import { WidthController } from '../shared/chart.js';
import { emit } from '../shared/events.js';
import { formatNumber, plural } from '../shared/format.js';
import { baseStyles, cardStyles } from '../shared/styles.js';
import { categoryStyle, safeColor } from '../shared/tokens.js';
import './hl-progress-ring.js';

/** Subset of `ActivityDto` the component needs (an `ActivityDto` can be passed as-is). */
export interface ActivitySummaryData {
  id: string;
  name: string;
  category: ActivityCategory;
  schedule: ActivitySchedule;
  status: ActivityStatus;
  color?: string | null;
  targetValue?: number | null;
  targetUnit?: string | null;
  today?: { status: LogStatus | null; scheduled: boolean } | null;
}

/** Subset of `ActivityStatsDto` the component needs (an `ActivityStatsDto` can be passed as-is). */
export interface ActivitySummaryStats {
  currentStreak: number;
  /** 0..1, or null when nothing has been logged. */
  completionRate: number | null;
  doneCount: number;
  missedCount: number;
}

export interface ActivityOpenDetail {
  id: string;
}

const STATUS_BADGE: Partial<Record<ActivityStatus, { text: string; cls: string }>> = {
  PAUSED: { text: 'Paused', cls: 'warning' },
  COMPLETED: { text: 'Completed', cls: 'primary' },
  ARCHIVED: { text: 'Archived', cls: 'muted' },
};

/**
 * `<hl-activity-summary .activity=${a} .stats=${s} compact>`
 *
 * Card summarising one habit: category colour stripe + icon, name (a button that dispatches
 * `hl-activity-open`), schedule, target, today's status chip, streak badge and a completion ring.
 * Put the host page's forms (Done / Missed buttons) in `<slot name="actions">`.
 *
 * Events: `hl-activity-open` (detail `{ id }`) - bubbles, composed, cancelable.
 * If `href` is set the name renders as a link instead of a button (the event is still dispatched
 * first; call `preventDefault()` on it to handle navigation yourself).
 */
export class HlActivitySummary extends LitElement {
  static override properties = {
    activity: { attribute: false },
    stats: { attribute: false },
    compact: { type: Boolean, reflect: true },
    href: { type: String },
    _hasActions: { state: true },
  };

  declare activity: ActivitySummaryData | null | undefined;
  declare stats: ActivitySummaryStats | null | undefined;
  declare compact: boolean;
  declare href: string | undefined;
  declare _hasActions: boolean;

  private readonly width = new WidthController(this, 400);

  constructor() {
    super();
    this.compact = false;
    this._hasActions = false;
  }

  static override styles = [
    baseStyles,
    cardStyles,
    css`
      :host {
        min-width: 0;
      }
      .card {
        --accent: var(--_primary);
      }
      .stripe {
        position: absolute;
        inset: 0 auto 0 0;
        width: 5px;
        background: var(--accent);
      }
      .main {
        display: grid;
        grid-template-columns: auto minmax(0, 1fr) auto;
        align-items: start;
        gap: 0.5rem 0.85rem;
        padding: 1rem 1rem 0.95rem 1.4rem;
      }
      .icon {
        display: grid;
        place-items: center;
        width: 2.6rem;
        height: 2.6rem;
        border-radius: 12px;
        font-size: 1.35rem;
        line-height: 1;
        background: color-mix(in srgb, var(--accent) 14%, var(--_surface));
      }
      .body {
        min-width: 0;
      }
      .title-row {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        gap: 0.25rem 0.5rem;
      }
      .name {
        appearance: none;
        display: inline;
        margin: 0;
        padding: 0;
        border: 0;
        background: none;
        font-size: 1.05rem;
        font-weight: 650;
        letter-spacing: -0.01em;
        line-height: 1.3;
        text-align: left;
        text-decoration: none;
        color: var(--_text);
        cursor: pointer;
        overflow-wrap: anywhere;
      }
      .name:hover {
        color: var(--_primary);
        text-decoration: underline;
        text-decoration-thickness: 2px;
        text-underline-offset: 3px;
      }
      .meta {
        display: flex;
        flex-wrap: wrap;
        gap: 0.1rem 0.9rem;
        margin: 0.2rem 0 0;
        padding: 0;
        list-style: none;
        font-size: 0.84rem;
        color: var(--_muted);
      }
      .meta li {
        display: inline-flex;
        align-items: center;
        gap: 0.35em;
      }
      .meta .ico {
        font-size: 0.9em;
        opacity: 0.85;
      }
      .badges {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        gap: 0.4rem;
        margin-top: 0.65rem;
      }
      .streak {
        --c: var(--_warning);
      }
      .streak.zero {
        --c: var(--_muted);
      }
      .ring {
        grid-column: 3;
        align-self: center;
      }
      .counts {
        margin: 0.55rem 0 0;
        font-size: 0.78rem;
        color: var(--_muted);
      }
      .counts strong {
        font-weight: 650;
        color: var(--_text);
      }

      /* compact variant: dense single-card row for lists */
      :host([compact]) .main {
        grid-template-columns: auto minmax(0, 1fr) auto;
        align-items: center;
        gap: 0.35rem 0.7rem;
        padding: 0.65rem 0.8rem 0.65rem 1.15rem;
      }
      :host([compact]) .icon {
        width: 2.1rem;
        height: 2.1rem;
        border-radius: 10px;
        font-size: 1.1rem;
      }
      :host([compact]) .name {
        font-size: 0.95rem;
      }
      :host([compact]) .badges {
        margin-top: 0.4rem;
      }
      :host([compact]) .actions {
        padding: 0.5rem 0.8rem 0.5rem 1.15rem;
      }

      /* narrow hosts (phones / tight grids): tighter paddings and a smaller icon */
      .card.narrow .main {
        padding: 0.85rem 0.8rem 0.85rem 1.15rem;
        gap: 0.4rem 0.65rem;
      }
      .card.narrow .icon {
        width: 2.2rem;
        height: 2.2rem;
        border-radius: 10px;
        font-size: 1.15rem;
      }
      .card.narrow .name {
        font-size: 1rem;
      }
    `,
  ];

  private onActionsSlot(e: Event): void {
    const slot = e.target as HTMLSlotElement;
    this._hasActions = slot.assignedNodes({ flatten: true }).some((n) => n.nodeType === 1 || (n.textContent ?? '').trim() !== '');
  }

  private open(e: Event): void {
    const a = this.activity;
    if (!a) return;
    const proceed = emit<ActivityOpenDetail>(this, 'hl-activity-open', { id: a.id });
    if (!proceed) e.preventDefault();
  }

  private todayChip(a: ActivitySummaryData): TemplateResult | typeof nothing {
    const t = a.today;
    if (!t) return nothing;
    if (t.status === 'DONE') return html`<span class="chip success" data-testid="today-chip"><span aria-hidden="true">✓</span> Done</span>`;
    if (t.status === 'MISSED') return html`<span class="chip danger" data-testid="today-chip"><span aria-hidden="true">✗</span> Missed</span>`;
    if (!t.scheduled) return html`<span class="chip muted" data-testid="today-chip"><span class="dot"></span> Not scheduled</span>`;
    return html`<span class="chip warning" data-testid="today-chip"><span class="dot"></span> Pending</span>`;
  }

  override render(): TemplateResult {
    const a = this.activity;
    if (!a) return html``;
    const cat = categoryStyle(a.category);
    const accent = safeColor(a.color, cat.color);
    const stats = this.stats;
    const streak = stats?.currentStreak ?? 0;
    const sched = a.schedule ? describeSchedule(a.schedule) : '';
    const target =
      a.targetValue != null ? `${formatNumber(a.targetValue)}${a.targetUnit ? ` ${a.targetUnit}` : ''}` : '';
    const badge = STATUS_BADGE[a.status];
    const nameEl = this.href
      ? html`<a class="name" href=${this.href} @click=${this.open}>${a.name}</a>`
      : html`<button class="name" type="button" @click=${this.open}>${a.name}</button>`;
    const narrow = this.width.value < 330;
    const ringSize = this.compact ? 42 : narrow ? 46 : 58;

    return html`
      <article class="card ${narrow ? 'narrow' : ''}" style="--accent:${accent}" aria-label=${`Activity ${a.name}`}>
        <span class="stripe" aria-hidden="true"></span>
        <div class="main">
          <span class="icon" role="img" aria-label=${cat.label}>${cat.icon}</span>
          <div class="body">
            <div class="title-row">
              ${nameEl}
              ${badge ? html`<span class="chip ${badge.cls}">${badge.text}</span>` : nothing}
            </div>
            <ul class="meta">
              ${sched ? html`<li><span class="ico" aria-hidden="true">🕒</span>${sched}</li>` : nothing}
              ${target && !this.compact ? html`<li><span class="ico" aria-hidden="true">🎯</span>Target ${target}</li>` : nothing}
            </ul>
            <div class="badges">
              ${this.todayChip(a)}
              ${stats
                ? html`<span class="chip streak ${streak > 0 ? '' : 'zero'}" data-testid="streak-chip" title="Current streak">
                    <span aria-hidden="true">🔥</span> ${plural(streak, 'day')}
                  </span>`
                : nothing}
            </div>
            ${stats && !this.compact
              ? html`<p class="counts"><strong>${formatNumber(stats.doneCount)}</strong> done · <strong>${formatNumber(stats.missedCount)}</strong> missed</p>`
              : nothing}
          </div>
          ${stats
            ? html`<hl-progress-ring class="ring" .value=${stats.completionRate} .size=${ringSize}></hl-progress-ring>`
            : nothing}
        </div>
        <div class="actions" ?hidden=${!this._hasActions}>
          <slot name="actions" @slotchange=${this.onActionsSlot}></slot>
        </div>
      </article>
    `;
  }
}

if (!customElements.get('hl-activity-summary')) customElements.define('hl-activity-summary', HlActivitySummary);

declare global {
  interface HTMLElementTagNameMap {
    'hl-activity-summary': HlActivitySummary;
  }
}

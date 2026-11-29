import { LitElement, css, html, nothing, type TemplateResult } from 'lit';
import type { ChallengeDto } from '@habitloop/contracts';
import { emit } from '../shared/events.js';
import {
  clamp,
  daysBetweenDates,
  formatDateRange,
  formatNumber,
  isDateString,
  localToday,
  plural,
} from '../shared/format.js';
import { baseStyles, cardStyles } from '../shared/styles.js';
import { categoryStyle, safeColor } from '../shared/tokens.js';

/** The viewer's progress in the challenge (e.g. from the leaderboard / analytics service). */
export interface ChallengeProgress {
  doneCount: number;
  goalCount: number;
  rank?: number | null;
}

export interface ChallengeOpenDetail {
  id: string;
}

const STATUS: Record<string, { text: string; cls: string }> = {
  UPCOMING: { text: 'Upcoming', cls: 'warning' },
  ACTIVE: { text: 'Active', cls: 'success' },
  ENDED: { text: 'Ended', cls: 'muted' },
};

/**
 * `<hl-challenge-card .challenge=${c} .progress=${{ doneCount: 8, goalCount: 20, rank: 2 }}>`
 *
 * Challenge tile: coloured cover with category icon, visibility + status badges, title, clamped
 * description, date range, participants, owner, "Joined" badge and a progress bar towards the goal
 * (shown when `progress` is given). Put forms (Join / Leave) in `<slot name="actions">`.
 *
 * Events: `hl-challenge-open` (detail `{ id }`) when the title is activated. If `href` is set the
 * title renders as a link (the event is still dispatched first and can be cancelled).
 */
export class HlChallengeCard extends LitElement {
  static override properties = {
    challenge: { attribute: false },
    progress: { attribute: false },
    href: { type: String },
    _hasActions: { state: true },
  };

  declare challenge: ChallengeDto | null | undefined;
  declare progress: ChallengeProgress | null | undefined;
  declare href: string | undefined;
  declare _hasActions: boolean;

  constructor() {
    super();
    this._hasActions = false;
  }

  static override styles = [
    baseStyles,
    cardStyles,
    css`
      :host {
        min-width: 0;
      }
      .cover {
        position: relative;
        display: flex;
        align-items: flex-start;
        justify-content: space-between;
        gap: 0.5rem;
        min-height: 5.25rem;
        padding: 0.8rem 0.9rem;
        color: #fff;
        background:
          radial-gradient(120% 140% at 100% 0%, rgb(255 255 255 / 0.28), transparent 55%),
          linear-gradient(135deg, var(--cover), color-mix(in srgb, var(--cover) 62%, #0b1020));
        overflow: hidden;
      }
      .cover-icon {
        position: absolute;
        right: 0.9rem;
        bottom: -0.55rem;
        font-size: 3.6rem;
        line-height: 1;
        opacity: 0.35;
        filter: saturate(0.9);
        pointer-events: none;
        user-select: none;
      }
      .cover .chip {
        --c: #fff;
        color: #fff;
        background: rgb(255 255 255 / 0.2);
        border-color: rgb(255 255 255 / 0.34);
        backdrop-filter: blur(4px);
      }
      .cover .chip.status-success {
        background: color-mix(in srgb, #16a34a 78%, transparent);
        border-color: rgb(255 255 255 / 0.4);
      }
      .cover .chip.status-warning {
        background: color-mix(in srgb, #d97706 80%, transparent);
        border-color: rgb(255 255 255 / 0.4);
      }
      .cover .chip.status-muted {
        background: color-mix(in srgb, #0f172a 45%, transparent);
      }
      .body {
        display: flex;
        flex-direction: column;
        gap: 0.65rem;
        flex: 1;
        padding: 0.95rem 1rem 1rem;
      }
      .title-row {
        display: flex;
        align-items: flex-start;
        justify-content: space-between;
        gap: 0.6rem;
      }
      .title {
        appearance: none;
        margin: 0;
        padding: 0;
        border: 0;
        background: none;
        font-size: 1.08rem;
        font-weight: 700;
        letter-spacing: -0.015em;
        line-height: 1.3;
        text-align: left;
        text-decoration: none;
        color: var(--_text);
        cursor: pointer;
        overflow-wrap: anywhere;
      }
      .title:hover {
        color: var(--_primary);
        text-decoration: underline;
        text-decoration-thickness: 2px;
        text-underline-offset: 3px;
      }
      .desc {
        margin: 0;
        font-size: 0.875rem;
        color: color-mix(in srgb, var(--_text) 72%, var(--_muted));
        display: -webkit-box;
        -webkit-box-orient: vertical;
        -webkit-line-clamp: 3;
        line-clamp: 3;
        overflow: hidden;
        overflow-wrap: anywhere;
      }
      .meta {
        display: grid;
        grid-template-columns: repeat(auto-fit, minmax(9.5rem, 1fr));
        gap: 0.35rem 0.9rem;
        margin: 0;
        padding: 0;
        list-style: none;
        font-size: 0.82rem;
        color: var(--_muted);
      }
      .meta li {
        display: flex;
        align-items: center;
        gap: 0.4rem;
        min-width: 0;
      }
      .meta li.wide {
        grid-column: 1 / -1;
      }
      .meta .ico {
        flex: none;
        width: 1.1rem;
        text-align: center;
        opacity: 0.85;
      }
      .meta span:last-child {
        min-width: 0;
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
      }
      .progress {
        margin-top: auto;
        padding-top: 0.1rem;
      }
      .progress-head {
        display: flex;
        align-items: baseline;
        justify-content: space-between;
        gap: 0.5rem;
        margin-bottom: 0.35rem;
        font-size: 0.8rem;
        color: var(--_muted);
      }
      .progress-head strong {
        color: var(--_text);
        font-weight: 700;
        font-variant-numeric: tabular-nums;
      }
      .rank {
        --c: var(--_primary);
      }
      .bar {
        height: 0.55rem;
        border-radius: 999px;
        background: color-mix(in srgb, var(--_muted) 16%, var(--_surface));
        overflow: hidden;
      }
      .fill {
        height: 100%;
        border-radius: inherit;
        background: linear-gradient(90deg, var(--cover), color-mix(in srgb, var(--cover) 70%, var(--_success)));
        transition: width 0.8s cubic-bezier(0.22, 1, 0.36, 1);
      }
      .fill.complete {
        background: var(--_success);
      }
    `,
  ];

  private onActionsSlot(e: Event): void {
    const slot = e.target as HTMLSlotElement;
    this._hasActions = slot.assignedNodes({ flatten: true }).some((n) => n.nodeType === 1 || (n.textContent ?? '').trim() !== '');
  }

  private open(e: Event): void {
    const c = this.challenge;
    if (!c) return;
    const proceed = emit<ChallengeOpenDetail>(this, 'hl-challenge-open', { id: c.id });
    if (!proceed) e.preventDefault();
  }

  /** "12 days left" / "Starts in 3 days" / "Ended 4 days ago". */
  private timing(c: ChallengeDto): string {
    if (!isDateString(c.startDate) || !isDateString(c.endDate)) return '';
    const today = localToday();
    if (c.status === 'UPCOMING') {
      const d = daysBetweenDates(today, c.startDate);
      return d <= 0 ? 'Starts today' : d === 1 ? 'Starts tomorrow' : `Starts in ${d} days`;
    }
    if (c.status === 'ENDED') return 'Ended';
    const left = daysBetweenDates(today, c.endDate);
    return left <= 0 ? 'Last day' : `${plural(left, 'day')} left`;
  }

  override render(): TemplateResult {
    const c = this.challenge;
    if (!c) return html``;
    const cat = categoryStyle(c.category);
    const cover = safeColor(c.coverColor, cat.color);
    const status = STATUS[c.status] ?? { text: c.status, cls: 'muted' };
    const vis = c.visibility === 'PRIVATE' ? { text: 'Private', icon: '🔒' } : { text: 'Public', icon: '🌐' };
    const p = this.progress;
    const goal = p ? p.goalCount || c.goalCount : c.goalCount;
    const ratio = p && goal > 0 ? clamp(p.doneCount / goal, 0, 1) : 0;
    const timing = this.timing(c);
    const titleEl = this.href
      ? html`<a class="title" href=${this.href} @click=${this.open}>${c.title}</a>`
      : html`<button class="title" type="button" @click=${this.open}>${c.title}</button>`;

    return html`
      <article class="card" style="--cover:${cover}" aria-label=${`Challenge ${c.title}`}>
        <div class="cover">
          <span class="chip status-${status.cls}" data-testid="status-badge">
            <span class="dot"></span> ${status.text}
          </span>
          <span class="chip" data-testid="visibility-badge"><span aria-hidden="true">${vis.icon}</span> ${vis.text}</span>
          <span class="cover-icon" aria-hidden="true">${cat.icon}</span>
        </div>
        <div class="body">
          <div class="title-row">
            ${titleEl}
            ${c.joined ? html`<span class="chip success" data-testid="joined-badge"><span aria-hidden="true">✓</span> Joined</span>` : nothing}
          </div>
          ${c.description ? html`<p class="desc">${c.description}</p>` : nothing}
          <ul class="meta">
            <li class="wide"><span class="ico" aria-hidden="true">📅</span><span>${formatDateRange(c.startDate, c.endDate)}</span></li>
            ${timing ? html`<li><span class="ico" aria-hidden="true">⏳</span><span>${timing}</span></li>` : nothing}
            <li><span class="ico" aria-hidden="true">👥</span><span>${plural(c.participantCount, 'participant')}</span></li>
            <li><span class="ico" aria-hidden="true">👤</span><span title=${`Owner: ${c.ownerName}`}>by ${c.ownerName}</span></li>
            <li><span class="ico" aria-hidden="true">🎯</span><span>Goal ${plural(c.goalCount, 'check-in')}</span></li>
          </ul>
          ${p
            ? html`<div class="progress">
                <div class="progress-head">
                  <span><strong>${formatNumber(p.doneCount)}</strong> / ${formatNumber(goal)} check-ins</span>
                  ${p.rank != null ? html`<span class="chip rank" data-testid="rank-badge">#${p.rank}</span>` : nothing}
                </div>
                <div
                  class="bar"
                  role="progressbar"
                  aria-label="Challenge progress"
                  aria-valuemin="0"
                  aria-valuemax=${goal}
                  aria-valuenow=${Math.min(p.doneCount, goal)}
                  aria-valuetext=${`${p.doneCount} of ${goal} check-ins`}
                >
                  <div class="fill ${ratio >= 1 ? 'complete' : ''}" style="width:${(ratio * 100).toFixed(1)}%"></div>
                </div>
              </div>`
            : nothing}
        </div>
        <div class="actions" ?hidden=${!this._hasActions}>
          <slot name="actions" @slotchange=${this.onActionsSlot}></slot>
        </div>
      </article>
    `;
  }
}

if (!customElements.get('hl-challenge-card')) customElements.define('hl-challenge-card', HlChallengeCard);

declare global {
  interface HTMLElementTagNameMap {
    'hl-challenge-card': HlChallengeCard;
  }
}

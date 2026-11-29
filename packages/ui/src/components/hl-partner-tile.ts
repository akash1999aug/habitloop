import { LitElement, css, html, nothing, type TemplateResult } from 'lit';
import type { ConnectionDto, PartnerMetric, PartnerProvider } from '@habitloop/contracts';
import { formatNumber, initials, relativeTime } from '../shared/format.js';
import { baseStyles, cardStyles } from '../shared/styles.js';
import { safeColor } from '../shared/tokens.js';

/**
 * `<hl-partner-tile .provider=${p} .connection=${conn}>`
 *
 * Tile for a wearable / partner app: initials avatar in the provider colour, name, kind,
 * description, a Connected / Not connected pill, last sync ("3 min ago"), event count and the
 * provider's metrics (mapped ones show the threshold, optionally the target activity name).
 * Put forms (Connect / Disconnect) in `<slot name="actions">`.
 */
export class HlPartnerTile extends LitElement {
  static override properties = {
    provider: { attribute: false },
    connection: { attribute: false },
    activityNames: { attribute: false },
    _hasActions: { state: true },
  };

  declare provider: PartnerProvider | null | undefined;
  declare connection: ConnectionDto | null | undefined;
  /** Optional `activityId -> name` lookup so mapped metrics can show the activity they feed. */
  declare activityNames: Record<string, string> | null | undefined;
  declare _hasActions: boolean;

  private timer: ReturnType<typeof setInterval> | undefined;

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
      .head {
        display: flex;
        align-items: flex-start;
        gap: 0.8rem;
        padding: 1rem 1rem 0.2rem;
      }
      .avatar {
        flex: none;
        display: grid;
        place-items: center;
        width: 2.9rem;
        height: 2.9rem;
        border-radius: 14px;
        color: #fff;
        font-size: 1.02rem;
        font-weight: 750;
        letter-spacing: 0.02em;
        background: linear-gradient(145deg, var(--brand), color-mix(in srgb, var(--brand) 68%, #0b1020));
        box-shadow: 0 4px 10px color-mix(in srgb, var(--brand) 35%, transparent);
      }
      .heading {
        flex: 1;
        min-width: 0;
      }
      .sub {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        gap: 0.3rem 0.6rem;
        margin-top: 0.2rem;
      }
      .name {
        margin: 0;
        font-size: 1.05rem;
        font-weight: 700;
        letter-spacing: -0.01em;
        line-height: 1.3;
        overflow-wrap: anywhere;
      }
      .status.on .dot {
        box-shadow: 0 0 0 3px color-mix(in srgb, var(--_success) 25%, transparent);
      }
      .kind {
        margin: 0;
        font-size: 0.78rem;
        font-weight: 600;
        letter-spacing: 0.02em;
        text-transform: uppercase;
        color: var(--_muted);
      }
      .body {
        display: flex;
        flex-direction: column;
        gap: 0.8rem;
        flex: 1;
        padding: 0.6rem 1rem 1rem;
      }
      .desc {
        margin: 0;
        font-size: 0.875rem;
        color: color-mix(in srgb, var(--_text) 72%, var(--_muted));
      }
      .stats {
        display: grid;
        grid-template-columns: repeat(auto-fit, minmax(6.5rem, 1fr));
        gap: 0.5rem;
        margin: 0;
      }
      .stat {
        padding: 0.5rem 0.7rem;
        border-radius: 10px;
        background: var(--_surface-2);
        border: 1px solid var(--_border);
      }
      .stat dt {
        font-size: 0.7rem;
        font-weight: 600;
        letter-spacing: 0.04em;
        text-transform: uppercase;
        color: var(--_muted);
      }
      .stat dd {
        margin: 0.05rem 0 0;
        font-size: 0.92rem;
        font-weight: 650;
        font-variant-numeric: tabular-nums;
      }
      .metrics-title {
        margin: 0 0 0.35rem;
        font-size: 0.7rem;
        font-weight: 650;
        letter-spacing: 0.05em;
        text-transform: uppercase;
        color: var(--_muted);
      }
      .metrics {
        display: flex;
        flex-direction: column;
        gap: 0.3rem;
        margin: 0;
        padding: 0;
        list-style: none;
      }
      .metric {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        gap: 0.1rem 0.55rem;
        padding: 0.4rem 0.6rem;
        border: 1px solid var(--_border);
        border-radius: 10px;
        font-size: 0.84rem;
        min-width: 0;
      }
      .metric .mark {
        flex: none;
        display: grid;
        place-items: center;
        width: 1.25rem;
        height: 1.25rem;
        border-radius: 50%;
        font-size: 0.7rem;
        font-weight: 700;
        color: var(--_muted);
        background: color-mix(in srgb, var(--_muted) 14%, var(--_surface));
      }
      .metric.mapped {
        border-color: color-mix(in srgb, var(--_success) 35%, var(--_border));
        background: color-mix(in srgb, var(--_success) 6%, var(--_surface));
      }
      .metric.mapped .mark {
        color: #fff;
        background: var(--_success);
      }
      .metric .label {
        font-weight: 600;
        white-space: nowrap;
      }
      .metric .detail {
        margin-left: auto;
        text-align: right;
        font-size: 0.78rem;
        color: var(--_muted);
        min-width: 0;
        overflow-wrap: anywhere;
      }
    `,
  ];

  override connectedCallback(): void {
    super.connectedCallback();
    // keep "3 min ago" fresh
    this.timer = setInterval(() => {
      if (this.connection?.lastEventAt) this.requestUpdate();
    }, 30_000);
  }

  override disconnectedCallback(): void {
    super.disconnectedCallback();
    if (this.timer) clearInterval(this.timer);
    this.timer = undefined;
  }

  private onActionsSlot(e: Event): void {
    const slot = e.target as HTMLSlotElement;
    this._hasActions = slot.assignedNodes({ flatten: true }).some((n) => n.nodeType === 1 || (n.textContent ?? '').trim() !== '');
  }

  private threshold(m: PartnerMetric, value: number | undefined): string {
    const v = value ?? m.defaultThreshold;
    const unit = m.unit && m.unit !== 'count' ? ` ${m.unit}` : '';
    return `≥ ${formatNumber(v)}${unit}`;
  }

  override render(): TemplateResult {
    const p = this.provider;
    if (!p) return html``;
    const conn = this.connection ?? null;
    const connected = conn?.status === 'CONNECTED';
    const brand = safeColor(p.color, '#4f46e5');
    const kind = p.kind === 'WEARABLE' ? 'Wearable' : 'Partner app';
    const mappings = new Map((conn?.mappings ?? []).map((m) => [m.metric, m]));
    const last = conn?.lastEventAt ? relativeTime(conn.lastEventAt) : '';

    return html`
      <article class="card" style="--brand:${brand}" aria-label=${`${p.name} (${kind})`}>
        <div class="head">
          <span class="avatar" aria-hidden="true">${initials(p.name)}</span>
          <div class="heading">
            <h3 class="name">${p.name}</h3>
            <div class="sub">
              <span class="kind">${kind}</span>
              <span class="chip ${connected ? 'success on' : 'muted'} status" data-testid="status-pill">
                <span class="dot"></span> ${connected ? 'Connected' : 'Not connected'}
              </span>
            </div>
          </div>
        </div>
        <div class="body">
          <p class="desc">${p.description}</p>
          ${connected && conn
            ? html`<dl class="stats">
                <div class="stat">
                  <dt>Last sync</dt>
                  <dd data-testid="last-sync">${last || 'No events yet'}</dd>
                </div>
                <div class="stat">
                  <dt>Events</dt>
                  <dd data-testid="event-count">${formatNumber(conn.eventCount)}</dd>
                </div>
              </dl>`
            : nothing}
          <div>
            <p class="metrics-title">${connected ? 'Metric mapping' : 'Available metrics'}</p>
            <ul class="metrics">
              ${p.metrics.map((m) => {
                const map = mappings.get(m.key);
                const isMapped = connected && !!map;
                const target = map ? this.activityNames?.[map.activityId] : undefined;
                return html`<li class="metric ${isMapped ? 'mapped' : ''}" data-metric=${m.key}>
                  <span class="mark" aria-hidden="true">${isMapped ? '✓' : '·'}</span>
                  <span class="label">${m.label}</span>
                  <span class="detail">
                    ${isMapped
                      ? html`${this.threshold(m, map?.threshold)}${target ? html` → ${target}` : nothing}<span class="sr-only"> (mapped)</span>`
                      : connected
                        ? 'Not mapped'
                        : html`default ${this.threshold(m, undefined)}`}
                  </span>
                </li>`;
              })}
            </ul>
          </div>
        </div>
        <div class="actions" ?hidden=${!this._hasActions}>
          <slot name="actions" @slotchange=${this.onActionsSlot}></slot>
        </div>
      </article>
    `;
  }
}

if (!customElements.get('hl-partner-tile')) customElements.define('hl-partner-tile', HlPartnerTile);

declare global {
  interface HTMLElementTagNameMap {
    'hl-partner-tile': HlPartnerTile;
  }
}

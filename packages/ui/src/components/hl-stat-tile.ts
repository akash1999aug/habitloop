import { LitElement, css, html, nothing, type TemplateResult } from 'lit';
import { formatNumber } from '../shared/format.js';
import { baseStyles, cardStyles } from '../shared/styles.js';

export type StatTrend = 'up' | 'down' | 'flat';

const TREND: Record<StatTrend, { glyph: string; cls: string; text: string }> = {
  up: { glyph: '▲', cls: 'up', text: 'Trending up' },
  down: { glyph: '▼', cls: 'down', text: 'Trending down' },
  flat: { glyph: '▬', cls: 'flat', text: 'No change' },
};

/**
 * `<hl-stat-tile label="Current streak" value="12" hint="best: 21 days" trend="up" icon="🔥">`
 *
 * KPI tile: small label, large value, optional hint line with a trend indicator and an icon.
 * Numeric values are formatted with thousands separators; strings are shown as-is.
 */
export class HlStatTile extends LitElement {
  static override properties = {
    label: { type: String },
    value: { attribute: false },
    hint: { type: String },
    trend: { type: String, reflect: true },
    icon: { type: String },
  };

  declare label: string;
  declare value: string | number | null | undefined;
  declare hint: string | undefined;
  declare trend: StatTrend | undefined;
  declare icon: string | undefined;

  constructor() {
    super();
    this.label = '';
    this.value = '';
  }

  static override styles = [
    baseStyles,
    cardStyles,
    css`
      :host {
        min-width: 0;
      }
      .card {
        height: 100%;
        padding: 0.95rem 1rem 0.9rem;
        gap: 0.15rem;
      }
      .card:hover {
        border-color: var(--_border);
        box-shadow: var(--_shadow);
      }
      .top {
        display: flex;
        align-items: flex-start;
        justify-content: space-between;
        gap: 0.75rem;
      }
      .label {
        margin: 0;
        font-size: 0.78rem;
        font-weight: 600;
        letter-spacing: 0.02em;
        text-transform: uppercase;
        color: var(--_muted);
        line-height: 1.3;
        overflow-wrap: anywhere;
      }
      .icon {
        flex: none;
        display: grid;
        place-items: center;
        width: 2.1rem;
        height: 2.1rem;
        border-radius: 10px;
        font-size: 1.1rem;
        line-height: 1;
        background: color-mix(in srgb, var(--_primary) 11%, var(--_surface));
      }
      .value {
        margin: 0.1rem 0 0;
        font-size: clamp(1.5rem, 1.1rem + 1.6vw, 2rem);
        font-weight: 750;
        letter-spacing: -0.03em;
        line-height: 1.15;
        font-variant-numeric: tabular-nums;
        overflow-wrap: anywhere;
      }
      .foot {
        display: flex;
        align-items: center;
        gap: 0.4rem;
        min-height: 1.2rem;
        font-size: 0.8rem;
        color: var(--_muted);
      }
      .trend {
        display: inline-grid;
        place-items: center;
        flex: none;
        width: 1.25rem;
        height: 1.25rem;
        border-radius: 6px;
        font-size: 0.55rem;
        font-weight: 700;
        color: var(--c);
        background: color-mix(in srgb, var(--c) 14%, var(--_surface));
      }
      .trend.up {
        --c: var(--_success);
      }
      .trend.down {
        --c: var(--_danger);
      }
      .trend.flat {
        --c: var(--_muted);
      }
    `,
  ];

  override render(): TemplateResult {
    const v = this.value;
    const shown = typeof v === 'number' ? formatNumber(v) : v == null || v === '' ? '–' : String(v);
    const t = this.trend && TREND[this.trend] ? TREND[this.trend] : null;
    return html`
      <div class="card">
        <div class="top">
          <p class="label">${this.label}</p>
          ${this.icon ? html`<span class="icon" aria-hidden="true">${this.icon}</span>` : nothing}
        </div>
        <p class="value">${shown}</p>
        ${t || this.hint
          ? html`<div class="foot">
              ${t
                ? html`<span class="trend ${t.cls}" aria-hidden="true">${t.glyph}</span><span class="sr-only">${t.text}.</span>`
                : nothing}
              ${this.hint ? html`<span>${this.hint}</span>` : nothing}
            </div>`
          : nothing}
      </div>
    `;
  }
}

if (!customElements.get('hl-stat-tile')) customElements.define('hl-stat-tile', HlStatTile);

declare global {
  interface HTMLElementTagNameMap {
    'hl-stat-tile': HlStatTile;
  }
}

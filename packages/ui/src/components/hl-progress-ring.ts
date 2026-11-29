import { LitElement, css, html, svg, type TemplateResult } from 'lit';
import { clamp, formatPercent } from '../shared/format.js';
import { baseStyles } from '../shared/styles.js';
import { safeColor } from '../shared/tokens.js';

/**
 * `<hl-progress-ring value="0.82" size="56" label="Completion">`
 *
 * Circular progress indicator with an animated stroke and the percentage centred inside.
 * `value` is a ratio (0..1); `null`/`undefined` renders "–".
 * The ring colour follows the value (>= 70% success, >= 40% warning, otherwise danger) unless
 * `color` is set.
 */
export class HlProgressRing extends LitElement {
  static override properties = {
    value: { attribute: false },
    size: { type: Number },
    label: { type: String },
    color: { type: String },
    _ready: { state: true },
  };

  declare value: number | null | undefined;
  declare size: number;
  declare label: string | undefined;
  declare color: string | undefined;
  declare _ready: boolean;

  constructor() {
    super();
    this.value = null;
    this.size = 56;
    this._ready = false;
  }

  static override styles = [
    baseStyles,
    css`
      :host {
        display: inline-flex;
        flex-direction: column;
        align-items: center;
        gap: 0.35rem;
        vertical-align: middle;
      }
      svg {
        display: block;
        overflow: visible;
      }
      .track {
        stroke: color-mix(in srgb, var(--_muted) 18%, var(--_surface));
      }
      .bar {
        transform: rotate(-90deg);
        transform-origin: 50% 50%;
        transition:
          stroke-dashoffset 0.9s cubic-bezier(0.22, 1, 0.36, 1),
          stroke 0.3s ease;
      }
      .pct {
        fill: var(--_text);
        font-weight: 700;
        font-variant-numeric: tabular-nums;
        letter-spacing: -0.02em;
        text-anchor: middle;
        dominant-baseline: central;
      }
      .pct.none {
        fill: var(--_muted);
      }
      .caption {
        font-size: 0.75rem;
        font-weight: 500;
        color: var(--_muted);
        text-align: center;
        line-height: 1.2;
      }
    `,
  ];

  override firstUpdated(): void {
    // Start empty, then fill on a later frame so the CSS transition animates the first paint.
    const go = () => {
      this._ready = true;
    };
    if (typeof requestAnimationFrame === 'function') {
      requestAnimationFrame(() => requestAnimationFrame(go));
    }
    setTimeout(go, 400);
  }

  private get ratio(): number | null {
    const v = this.value;
    return v == null || Number.isNaN(Number(v)) ? null : clamp(Number(v), 0, 1);
  }

  private get tone(): string {
    const r = this.ratio;
    if (this.color) return safeColor(this.color, 'var(--_primary)');
    if (r == null) return 'var(--_muted)';
    return r >= 0.7 ? 'var(--_success)' : r >= 0.4 ? 'var(--_warning)' : 'var(--_danger)';
  }

  override render(): TemplateResult {
    const size = Math.max(16, Number(this.size) || 56);
    const stroke = Math.max(4, Math.round(size * 0.12));
    const r = (size - stroke) / 2;
    const c = 2 * Math.PI * r;
    const ratio = this.ratio;
    const shown = this._ready && ratio != null ? ratio : 0;
    const text = formatPercent(ratio);
    const fontSize = Math.round(size * (ratio === 1 ? 0.24 : 0.27));
    const name = this.label || 'Completion';
    const aria = ratio == null ? `${name}: no data yet` : `${name}: ${text}`;
    const mid = size / 2;
    return html`
      <svg width=${size} height=${size} viewBox="0 0 ${size} ${size}" role="img" aria-label=${aria}>
        <title>${aria}</title>
        ${svg`
          <circle class="track" cx=${mid} cy=${mid} r=${r} fill="none" stroke-width=${stroke}></circle>
          <circle
            class="bar"
            cx=${mid}
            cy=${mid}
            r=${r}
            fill="none"
            stroke-width=${stroke}
            stroke-linecap="round"
            stroke-dasharray=${c}
            stroke-dashoffset=${c * (1 - shown)}
            style="stroke:${this.tone}"
          ></circle>
          <text class="pct ${ratio == null ? 'none' : ''}" x=${mid} y=${mid} font-size=${fontSize} aria-hidden="true">${text}</text>
        `}
      </svg>
      ${this.label ? html`<span class="caption">${this.label}</span>` : null}
    `;
  }
}

if (!customElements.get('hl-progress-ring')) customElements.define('hl-progress-ring', HlProgressRing);

declare global {
  interface HTMLElementTagNameMap {
    'hl-progress-ring': HlProgressRing;
  }
}

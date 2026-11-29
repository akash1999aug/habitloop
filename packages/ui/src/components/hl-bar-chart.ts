import { LitElement, css, html, nothing, svg, type SVGTemplateResult, type TemplateResult } from 'lit';
import { WidthController, niceScale, niceStep, roundedTopRect } from '../shared/chart.js';
import { clamp, formatNumber, withUnit } from '../shared/format.js';
import { baseStyles, chartStyles } from '../shared/styles.js';

export interface BarDatum {
  label: string;
  value: number;
  /** Second stacked value (e.g. missed) - only drawn when `stacked` is set. */
  secondary?: number;
  /** Colours the bar: `current` (amber) or `suggested` (green) and adds it to the legend. */
  highlight?: 'current' | 'suggested';
}

export interface BarChartLabels {
  /** Legend text of the main series (default "Done" when stacked, "Other" otherwise). */
  value?: string;
  /** Legend text of the stacked series (default "Missed"). */
  secondary?: string;
  /** Legend text of `highlight: 'current'` bars (default "Current time"). */
  current?: string;
  /** Legend text of `highlight: 'suggested'` bars (default "Suggested time"). */
  suggested?: string;
}

/**
 * `<hl-bar-chart .data=${[{ label: '6am', value: 4, highlight: 'current' }, ...]} unit="completions" heading="By hour">`
 *
 * Responsive SVG bar chart (viewBox follows the rendered width, so text stays readable at 320px).
 * Supports stacked value + secondary bars, highlighted bars (current vs suggested) with a legend,
 * `<title>` tooltips and a summarising `aria-label`. Add the `card` attribute for a bordered panel.
 */
export class HlBarChart extends LitElement {
  static override properties = {
    data: { attribute: false },
    unit: { type: String },
    max: { type: Number },
    stacked: { type: Boolean, reflect: true },
    heading: { type: String },
    labels: { attribute: false },
    card: { type: Boolean, reflect: true },
  };

  declare data: BarDatum[] | null | undefined;
  declare unit: string | undefined;
  declare max: number | undefined;
  declare stacked: boolean;
  declare heading: string | undefined;
  declare labels: BarChartLabels | null | undefined;
  declare card: boolean;

  private readonly width = new WidthController(this);

  constructor() {
    super();
    this.stacked = false;
    this.card = false;
  }

  static override styles = [
    baseStyles,
    chartStyles,
    css`
      .bar {
        fill: var(--_primary);
        transform-box: fill-box;
        transform-origin: 50% 100%;
        animation: hl-grow 0.6s cubic-bezier(0.22, 1, 0.36, 1) both;
      }
      .bar.dim {
        opacity: 0.42;
      }
      .bar.current {
        fill: var(--_warning);
      }
      .bar.suggested {
        fill: var(--_success);
      }
      .bar.value {
        fill: var(--_success);
      }
      .bar.secondary {
        fill: var(--_danger);
        opacity: 0.88;
      }
      .hit {
        fill: transparent;
      }
      .band:hover .hit {
        fill: color-mix(in srgb, var(--_primary) 7%, transparent);
      }
      .band:hover .bar {
        filter: brightness(1.08);
      }
      .val {
        font-size: 10.5px;
        font-weight: 600;
        fill: var(--_text);
        text-anchor: middle;
        font-variant-numeric: tabular-nums;
      }
      .xl {
        text-anchor: middle;
      }
      .xl.hl {
        font-weight: 700;
        fill: var(--_text);
      }
      .yl {
        text-anchor: end;
      }
      @keyframes hl-grow {
        from {
          transform: scaleY(0);
        }
        to {
          transform: scaleY(1);
        }
      }
    `,
  ];

  private legendItems(data: BarDatum[], stacked: boolean): { color: string; text: string }[] {
    const L = this.labels ?? {};
    const items: { color: string; text: string }[] = [];
    const hasCurrent = data.some((d) => d.highlight === 'current');
    const hasSuggested = data.some((d) => d.highlight === 'suggested');
    if (stacked) {
      items.push({ color: 'var(--_success)', text: L.value ?? 'Done' }, { color: 'var(--_danger)', text: L.secondary ?? 'Missed' });
    } else if (hasCurrent || hasSuggested) {
      items.push({ color: 'color-mix(in srgb, var(--_primary) 42%, var(--_surface))', text: L.value ?? 'Other' });
    }
    if (hasCurrent) items.push({ color: 'var(--_warning)', text: L.current ?? 'Current time' });
    if (hasSuggested) items.push({ color: 'var(--_success)', text: L.suggested ?? 'Suggested time' });
    return items;
  }

  private summary(data: BarDatum[], stacked: boolean): string {
    const L = this.labels ?? {};
    const head = this.heading || 'Bar chart';
    if (data.length === 0) return `${head}: no data`;
    const total = (d: BarDatum) => Math.max(0, d.value) + (stacked ? Math.max(0, d.secondary ?? 0) : 0);
    const peak = data.reduce((a, b) => (total(b) > total(a) ? b : a));
    const parts = [`${head}: ${data.length} bars`, `highest ${peak.label} with ${withUnit(total(peak), this.unit)}`];
    if (stacked) {
      const v = data.reduce((s, d) => s + Math.max(0, d.value), 0);
      const sec = data.reduce((s, d) => s + Math.max(0, d.secondary ?? 0), 0);
      parts.push(`${formatNumber(v)} ${L.value ?? 'done'}, ${formatNumber(sec)} ${L.secondary ?? 'missed'} in total`.toLowerCase());
    }
    for (const d of data) {
      if (d.highlight === 'current') parts.push(`${(L.current ?? 'current time').toLowerCase()}: ${d.label} (${withUnit(d.value, this.unit)})`);
      if (d.highlight === 'suggested') parts.push(`${(L.suggested ?? 'suggested time').toLowerCase()}: ${d.label} (${withUnit(d.value, this.unit)})`);
    }
    return parts.join('. ');
  }

  override render(): TemplateResult {
    const data = (this.data ?? []).filter((d) => d && typeof d.label === 'string');
    const n = data.length;
    const stacked = !!this.stacked;
    const W = Math.max(160, this.width.value);
    const H = clamp(Math.round(W * 0.42), 180, 260);
    const L = this.labels ?? {};
    const total = (d: BarDatum) => Math.max(0, d.value || 0) + (stacked ? Math.max(0, d.secondary || 0) : 0);
    const peak = data.reduce((m, d) => Math.max(m, total(d)), 0);
    const fractional = data.some((d) => !Number.isInteger(d.value) || (stacked && !Number.isInteger(d.secondary ?? 0)));

    let top: number;
    let ticks: number[];
    if (this.max != null && Number(this.max) > 0) {
      top = Number(this.max);
      const tickStep = niceStep(top / 4);
      ticks = [];
      for (let v = 0; v <= top + 1e-9; v += tickStep) ticks.push(Math.round(v * 1e6) / 1e6);
    } else {
      const s = niceScale(peak, 4, !fractional);
      top = s.max;
      ticks = s.ticks;
    }

    const tickLabel = (t: number) => (this.unit === '%' ? `${formatNumber(t)}%` : formatNumber(t));
    const tickText = ticks.map(tickLabel);
    const left = Math.max(24, 12 + Math.max(...tickText.map((t) => t.length)) * 6.4);
    const x0 = left;
    const x1 = W - 8;
    const band = n > 0 ? (x1 - x0) / n : x1 - x0;
    const barW = clamp(band * 0.66, 3, 44);
    const hasHighlight = data.some((d) => d.highlight);
    const labelW = Math.max(0, ...data.map((d) => d.label.length)) * 6.3 + 10;
    const step = Math.max(1, Math.ceil(labelW / Math.max(1, band)));
    const hiIdx = data.flatMap((d, i) => (d.highlight ? [i] : []));
    // highlighted labels are always shown; neighbouring ones that would collide use a second row
    const hlRow = new Map<number, number>();
    let prevX = -Infinity;
    let prevW = 0;
    let prevRow = 1;
    for (const i of hiIdx) {
      const x = x0 + (i + 0.5) * band;
      const w = data[i]!.label.length * 6.6 + 4;
      const row = x - prevX < (w + prevW) / 2 + 2 ? 1 - prevRow : 0;
      hlRow.set(i, row);
      prevX = x;
      prevW = w;
      prevRow = row;
    }
    const twoRows = [...hlRow.values()].some((r) => r === 1);
    const y0 = 16;
    const y1 = H - (twoRows ? 44 : 28);
    const ph = y1 - y0;
    const showValues = band >= 30 && n <= 16;
    const y = (v: number) => y1 - (clamp(v, 0, top) / top) * ph;
    const minH = (v: number, h: number) => (v > 0 ? Math.max(h, 2) : 0);

    const grid = ticks.map((t) => {
      const yy = y(t);
      return svg`
        <line class=${t === 0 ? 'baseline' : 'grid'} x1=${x0} x2=${x1} y1=${yy} y2=${yy}></line>
        <text class="axis-label yl" x=${x0 - 8} y=${yy + 3.5}>${tickLabel(t)}</text>`;
    });

    const bars = data.map((d, i): SVGTemplateResult => {
      const bx = x0 + i * band + (band - barW) / 2;
      const v = Math.max(0, d.value || 0);
      const s = stacked ? Math.max(0, d.secondary || 0) : 0;
      const vh = minH(v, (v / top) * ph);
      const sh = minH(s, (s / top) * ph);
      const hl = d.highlight;
      const dim = hasHighlight && !hl && !stacked;
      const cls = `bar ${hl ?? (stacked ? 'value' : '')} ${dim ? 'dim' : ''}`;
      const tip = stacked
        ? `${d.label}: ${formatNumber(v)} ${L.value ?? 'done'}, ${formatNumber(s)} ${L.secondary ?? 'missed'}`
        : `${d.label}: ${withUnit(v, this.unit)}`;
      const note = hl ? ` (${hl === 'current' ? (L.current ?? 'current time') : (L.suggested ?? 'suggested time')})`.toLowerCase() : '';
      const cx = x0 + (i + 0.5) * band;
      const tot = v + s;
      const showLabel =
        hl !== undefined || (i % step === 0 && !hiIdx.some((j) => j !== i && Math.abs(j - i) < step));
      const valueTop = y(tot);
      return svg`
        <g class="band">
          <rect class="hit" x=${x0 + i * band} y=${y0} width=${band} height=${ph}></rect>
          ${stacked
            ? svg`
                ${vh > 0 ? svg`<rect class=${cls} x=${bx} y=${y1 - vh} width=${barW} height=${vh} style="animation-delay:${Math.min(i * 12, 300)}ms"></rect>` : nothing}
                ${sh > 0 ? svg`<path class="bar secondary" d=${roundedTopRect(bx, y1 - vh - sh, barW, sh, 3)} style="animation-delay:${Math.min(i * 12, 300)}ms"></path>` : nothing}`
            : vh > 0
              ? svg`<path class=${cls} d=${roundedTopRect(bx, y1 - vh, barW, vh, 4)} style="animation-delay:${Math.min(i * 12, 300)}ms"></path>`
              : nothing}
          ${(showValues || hl) && tot > 0 ? svg`<text class="val" x=${cx} y=${valueTop - 5}>${formatNumber(tot)}</text>` : nothing}
          ${showLabel ? svg`<text class="axis-label xl ${hl ? 'hl' : ''}" x=${cx} y=${y1 + 17 + (hlRow.get(i) ?? 0) * 13}>${d.label}</text>` : nothing}
          <title>${tip}${note}</title>
        </g>`;
    });

    const legend = this.legendItems(data, stacked);
    const empty = n === 0 || peak === 0;

    return html`
      ${this.heading ? html`<h3 class="heading">${this.heading}</h3>` : nothing}
      <div class="chart">
        <svg viewBox="0 0 ${W} ${H}" role="img" aria-label=${this.summary(data, stacked)} preserveAspectRatio="xMidYMid meet">
          ${grid} ${bars}
        </svg>
        ${empty ? html`<div class="empty">No data yet</div>` : nothing}
      </div>
      ${legend.length
        ? html`<ul class="legend">
            ${legend.map((l) => html`<li><span class="swatch" style="--sw:${l.color}"></span>${l.text}</li>`)}
          </ul>`
        : nothing}
    `;
  }
}

if (!customElements.get('hl-bar-chart')) customElements.define('hl-bar-chart', HlBarChart);

declare global {
  interface HTMLElementTagNameMap {
    'hl-bar-chart': HlBarChart;
  }
}

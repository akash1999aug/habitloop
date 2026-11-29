import { LitElement, css, html, nothing, svg, type SVGTemplateResult, type TemplateResult } from 'lit';
import type { TrendPointDto } from '@habitloop/contracts';
import { WidthController, niceScale, roundedTopRect } from '../shared/chart.js';
import { clamp, formatNumber, formatPercent, formatShortDate } from '../shared/format.js';
import { baseStyles, chartStyles } from '../shared/styles.js';

export type TrendPoint = Pick<TrendPointDto, 'date' | 'done' | 'missed' | 'completionRate'>;

/**
 * `<hl-trend-chart .points=${trend} heading="Last 30 days">`
 *
 * Daily done/missed (stacked bars, or stacked areas with `variant="area"`) plus the completion-rate
 * line on a secondary 0-100% axis (right). Sparse date labels, `<title>` tooltips per day and a
 * summarising `aria-label`. Set `showRate` to `false` (property) to hide the line. Add `card` for a panel.
 */
export class HlTrendChart extends LitElement {
  static override properties = {
    points: { attribute: false },
    variant: { type: String, reflect: true },
    heading: { type: String },
    showRate: { attribute: false },
    card: { type: Boolean, reflect: true },
  };

  declare points: TrendPoint[] | null | undefined;
  declare variant: 'bars' | 'area';
  declare heading: string | undefined;
  declare showRate: boolean;
  declare card: boolean;

  private readonly width = new WidthController(this);

  constructor() {
    super();
    this.variant = 'bars';
    this.showRate = true;
    this.card = false;
  }

  static override styles = [
    baseStyles,
    chartStyles,
    css`
      .done {
        fill: var(--_success);
      }
      .missed {
        fill: var(--_danger);
        opacity: 0.88;
      }
      .area-done {
        fill: color-mix(in srgb, var(--_success) 55%, transparent);
        stroke: var(--_success);
        stroke-width: 1.5;
      }
      .area-missed {
        fill: color-mix(in srgb, var(--_danger) 45%, transparent);
        stroke: var(--_danger);
        stroke-width: 1.5;
      }
      .rate {
        fill: none;
        stroke: var(--_primary);
        stroke-width: var(--rw, 2.25);
        stroke-linecap: round;
        stroke-linejoin: round;
      }
      .dot {
        fill: var(--_surface);
        stroke: var(--_primary);
        stroke-width: 2;
      }
      .hit {
        fill: transparent;
      }
      .band:hover .hit {
        fill: color-mix(in srgb, var(--_primary) 7%, transparent);
      }
      .xl {
        text-anchor: middle;
      }
      .yl {
        text-anchor: end;
      }
      .yr {
        text-anchor: start;
        fill: color-mix(in srgb, var(--_primary) 80%, var(--_muted));
      }
      .bar-anim {
        transform-box: fill-box;
        transform-origin: 50% 100%;
        animation: hl-grow 0.6s cubic-bezier(0.22, 1, 0.36, 1) both;
      }
      .line-anim {
        stroke-dasharray: var(--len);
        stroke-dashoffset: 0;
        animation: hl-draw 0.9s ease-out both;
      }
      @keyframes hl-grow {
        from {
          transform: scaleY(0);
        }
        to {
          transform: scaleY(1);
        }
      }
      @keyframes hl-draw {
        from {
          stroke-dashoffset: var(--len);
        }
        to {
          stroke-dashoffset: 0;
        }
      }
    `,
  ];

  private summary(pts: TrendPoint[]): string {
    const head = this.heading || 'Trend chart';
    if (pts.length === 0) return `${head}: no data`;
    const done = pts.reduce((s, p) => s + p.done, 0);
    const missed = pts.reduce((s, p) => s + p.missed, 0);
    const rate = done + missed > 0 ? done / (done + missed) : null;
    const best = pts.reduce((a, b) => (b.done > a.done ? b : a));
    return [
      `${head}: ${pts.length} days from ${formatShortDate(pts[0]!.date)} to ${formatShortDate(pts[pts.length - 1]!.date)}`,
      `${formatNumber(done)} done and ${formatNumber(missed)} missed in total`,
      rate != null ? `overall completion rate ${formatPercent(rate)}` : 'no completion rate yet',
      best.done > 0 ? `most completions on ${formatShortDate(best.date)} (${best.done})` : '',
    ]
      .filter(Boolean)
      .join('. ');
  }

  override render(): TemplateResult {
    const pts = (this.points ?? []).filter((p) => p && typeof p.date === 'string');
    const n = pts.length;
    const showRate = this.showRate !== false;
    const W = Math.max(200, this.width.value);
    const H = clamp(Math.round(W * 0.4), 190, 290);
    const peak = pts.reduce((m, p) => Math.max(m, (p.done || 0) + (p.missed || 0)), 0);
    const scale = niceScale(peak, 4, true);
    const left = Math.max(24, 12 + Math.max(...scale.ticks.map((t) => formatNumber(t).length)) * 6.4);
    const m = { t: 16, r: showRate ? 40 : 10, b: 28, l: left };
    const x0 = m.l;
    const x1 = W - m.r;
    const y0 = m.t;
    const y1 = H - m.b;
    const ph = y1 - y0;
    const band = n > 0 ? (x1 - x0) / n : x1 - x0;
    const barW = clamp(band * 0.7, 2, 30);
    const cx = (i: number) => x0 + (i + 0.5) * band;
    // area charts run edge to edge across band centres
    const ax = (i: number) => (n > 1 ? x0 + band / 2 + (i * (x1 - x0 - band)) / (n - 1) : x0 + (x1 - x0) / 2);
    const area = this.variant === 'area';
    const px = area ? ax : cx;
    const yc = (v: number) => y1 - (clamp(v, 0, scale.max) / scale.max) * ph;
    const yr = (r: number) => y1 - clamp(r, 0, 1) * ph;
    const labelStep = Math.max(1, Math.ceil(46 / Math.max(1, area && n > 1 ? (x1 - x0 - band) / (n - 1) : band)));

    const grid = scale.ticks.map(
      (t) => svg`
        <line class=${t === 0 ? 'baseline' : 'grid'} x1=${x0} x2=${x1} y1=${yc(t)} y2=${yc(t)}></line>
        <text class="axis-label yl" x=${x0 - 8} y=${yc(t) + 3.5}>${formatNumber(t)}</text>`,
    );
    const rateAxis = showRate
      ? [0, 0.5, 1].map((r) => svg`<text class="axis-label yr" x=${x1 + 8} y=${yr(r) + 3.5}>${Math.round(r * 100)}%</text>`)
      : [];

    const xLabels = pts.map((p, i) =>
      (n - 1 - i) % labelStep === 0 ? svg`<text class="axis-label xl" x=${px(i)} y=${y1 + 17}>${formatShortDate(p.date)}</text>` : nothing,
    );

    const tip = (p: TrendPoint) =>
      `${formatShortDate(p.date)}: ${p.done} done, ${p.missed} missed${p.completionRate != null ? `, ${formatPercent(p.completionRate)} completion` : ''}`;

    let series: SVGTemplateResult | SVGTemplateResult[];
    if (!area) {
      series = pts.map((p, i) => {
        const bx = cx(i) - barW / 2;
        const dh = p.done > 0 ? Math.max(2, (p.done / scale.max) * ph) : 0;
        const mh = p.missed > 0 ? Math.max(2, (p.missed / scale.max) * ph) : 0;
        const delay = `animation-delay:${Math.min(i * 10, 300)}ms`;
        return svg`
          <g class="band">
            <rect class="hit" x=${x0 + i * band} y=${y0} width=${band} height=${ph}></rect>
            ${dh > 0
              ? mh > 0
                ? svg`<rect class="done bar-anim" x=${bx} y=${y1 - dh} width=${barW} height=${dh} style=${delay}></rect>`
                : svg`<path class="done bar-anim" d=${roundedTopRect(bx, y1 - dh, barW, dh, Math.min(3, barW / 2))} style=${delay}></path>`
              : nothing}
            ${mh > 0 ? svg`<path class="missed bar-anim" d=${roundedTopRect(bx, y1 - dh - mh, barW, mh, Math.min(3, barW / 2))} style=${delay}></path>` : nothing}
            <title>${tip(p)}</title>
          </g>`;
      });
    } else {
      const doneTop = pts.map((p, i) => `${px(i)},${yc(p.done)}`);
      const sumTop = pts.map((p, i) => `${px(i)},${yc(p.done + p.missed)}`);
      const doneArea = n > 0 ? `M${px(0)},${y1} L${doneTop.join(' L')} L${px(n - 1)},${y1} Z` : '';
      const missedArea = n > 0 ? `M${sumTop.join(' L')} L${[...doneTop].reverse().join(' L')} Z` : '';
      series = [
        svg`<path class="area-missed" d=${missedArea}></path>`,
        svg`<path class="area-done" d=${doneArea}></path>`,
        ...pts.map(
          (p, i) => svg`
            <g class="band">
              <rect class="hit" x=${px(i) - (n > 1 ? (x1 - x0 - band) / (n - 1) / 2 : band / 2)} y=${y0} width=${n > 1 ? (x1 - x0 - band) / (n - 1) : band} height=${ph}></rect>
              <title>${tip(p)}</title>
            </g>`,
        ),
      ];
    }

    // completion-rate polyline, broken at null values
    let lineEl: SVGTemplateResult | typeof nothing = nothing;
    if (showRate && n > 0) {
      const segs: string[] = [];
      let cur: string[] = [];
      const dots: SVGTemplateResult[] = [];
      let total = 0;
      let prev: [number, number] | null = null;
      pts.forEach((p, i) => {
        if (p.completionRate == null) {
          if (cur.length) segs.push(cur.join(' L'));
          cur = [];
          prev = null;
          return;
        }
        const X = px(i);
        const Y = yr(p.completionRate);
        cur.push(`${X},${Y}`);
        if (prev) total += Math.hypot(X - prev[0], Y - prev[1]);
        prev = [X, Y];
        if (band >= 9 || area) dots.push(svg`<circle class="dot" cx=${X} cy=${Y} r=${n <= 40 ? 3 : 2}></circle>`);
      });
      if (cur.length) segs.push(cur.join(' L'));
      lineEl = svg`
        <g pointer-events="none" style="--rw:${n > 45 ? 1.5 : 2.25}">
          ${segs.map((s) => svg`<path class="rate line-anim" d=${'M' + s} style="--len:${Math.ceil(total + 10)}"></path>`)}
          ${dots}
        </g>`;
    }

    const empty = n === 0 || (peak === 0 && !pts.some((p) => p.completionRate != null));

    return html`
      ${this.heading ? html`<h3 class="heading">${this.heading}</h3>` : nothing}
      <div class="chart">
        <svg viewBox="0 0 ${W} ${H}" role="img" aria-label=${this.summary(pts)} preserveAspectRatio="xMidYMid meet">
          ${grid} ${rateAxis} ${series} ${lineEl} ${xLabels}
        </svg>
        ${empty ? html`<div class="empty">No activity in this period yet</div>` : nothing}
      </div>
      <ul class="legend">
        <li><span class="swatch" style="--sw:var(--_success)"></span>Done</li>
        <li><span class="swatch" style="--sw:var(--_danger)"></span>Missed</li>
        ${showRate ? html`<li><span class="swatch line" style="--sw:var(--_primary)"></span>Completion rate</li>` : nothing}
      </ul>
    `;
  }
}

if (!customElements.get('hl-trend-chart')) customElements.define('hl-trend-chart', HlTrendChart);

declare global {
  interface HTMLElementTagNameMap {
    'hl-trend-chart': HlTrendChart;
  }
}

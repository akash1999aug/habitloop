import { LitElement, css, html, nothing, svg, type SVGTemplateResult, type TemplateResult } from 'lit';
import { dowOf } from '@habitloop/contracts';
import { WidthController } from '../shared/chart.js';
import { addDays, clamp, formatLongDate, formatMonth, isDateString, localToday } from '../shared/format.js';
import { emit } from '../shared/events.js';
import { baseStyles, chartStyles } from '../shared/styles.js';

export interface HeatmapDay {
  /** Local calendar date `YYYY-MM-DD`. */
  date: string;
  status: 'DONE' | 'MISSED';
}

export interface DaySelectDetail {
  date: string;
  status: 'DONE' | 'MISSED' | null;
}

const ROW_LABELS: Record<number, string> = { 1: 'Mon', 3: 'Wed', 5: 'Fri' };

/**
 * `<hl-heatmap .days=${recentDays} weeks="12" endDate="2026-11-29">`
 *
 * GitHub-style history grid: columns are weeks (Sunday first), rows are weekdays. DONE is green,
 * MISSED red, days without a log neutral. Month labels on top, legend below. Cell size adapts to
 * the available width (scrolls horizontally when `weeks` is too large for it).
 * With the `selectable` attribute every day is keyboard/click activatable and dispatches
 * `hl-day-select` (detail `{ date, status }`), e.g. to open a backfill form.
 */
export class HlHeatmap extends LitElement {
  static override properties = {
    days: { attribute: false },
    weeks: { type: Number },
    endDate: { type: String, attribute: 'end-date' },
    heading: { type: String },
    selectable: { type: Boolean, reflect: true },
    card: { type: Boolean, reflect: true },
  };

  declare days: HeatmapDay[] | null | undefined;
  declare weeks: number;
  declare endDate: string | undefined;
  declare heading: string | undefined;
  declare selectable: boolean;
  declare card: boolean;

  private readonly width = new WidthController(this);
  private hasScrolled: boolean;

  constructor() {
    super();
    this.hasScrolled = false;
    this.weeks = 12;
    this.selectable = false;
    this.card = false;
  }

  static override styles = [
    baseStyles,
    chartStyles,
    css`
      .scroll {
        overflow-x: auto;
        overflow-y: hidden;
        padding: 2px 2px 4px;
        margin: -2px;
      }
      svg {
        width: auto;
        max-width: none;
        overflow: visible;
      }
      .cell {
        stroke: transparent;
        stroke-width: 0;
        transition:
          fill 0.15s ease,
          transform 0.15s ease;
        transform-box: fill-box;
        transform-origin: center;
      }
      .cell.none {
        fill: color-mix(in srgb, var(--_muted) 14%, var(--_surface));
      }
      .cell.DONE {
        fill: var(--_success);
      }
      .cell.MISSED {
        fill: var(--_danger);
        opacity: 0.88;
      }
      .cell.today {
        stroke: var(--_text);
        stroke-width: 1.5;
      }
      .cell:hover {
        transform: scale(1.18);
        stroke: color-mix(in srgb, var(--_text) 55%, transparent);
        stroke-width: 1;
      }
      :host([selectable]) .cell {
        cursor: pointer;
      }
      .ml {
        text-anchor: start;
      }
      .rl {
        text-anchor: end;
      }
      .legend .swatch {
        width: 0.75rem;
        height: 0.75rem;
        border-radius: 3px;
      }
      .legend .grow {
        margin-left: auto;
      }
    `,
  ];

  private select(date: string, status: 'DONE' | 'MISSED' | null): void {
    if (!this.selectable) return;
    emit<DaySelectDetail>(this, 'hl-day-select', { date, status });
  }

  private onKey(e: KeyboardEvent, date: string, status: 'DONE' | 'MISSED' | null): void {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      this.select(date, status);
    }
  }

  override render(): TemplateResult {
    const weeks = clamp(Math.round(Number(this.weeks) || 12), 1, 106);
    const today = localToday();
    const end = isDateString(this.endDate) ? this.endDate : today;
    const startOfLastWeek = addDays(end, -dowOf(end));
    const first = addDays(startOfLastWeek, -(weeks - 1) * 7);
    const map = new Map<string, 'DONE' | 'MISSED'>();
    for (const d of this.days ?? []) {
      if (!d || !isDateString(d.date)) continue;
      if (d.status === 'DONE' || !map.has(d.date)) map.set(d.date, d.status);
    }

    const gap = 3;
    const labelW = 30;
    const headH = 18;
    const avail = Math.max(120, this.width.value);
    const cell = clamp(Math.floor((avail - labelW - (weeks - 1) * gap) / weeks), 7, 24);
    const W = labelW + weeks * (cell + gap) - gap;
    const H = headH + 7 * (cell + gap) - gap;
    const radius = Math.max(2, Math.round(cell * 0.22));

    // month labels: the column holding the 1st of a month (plus the first column when roomy)
    const starts: { col: number; date: string }[] = [];
    for (let c = 0; c < weeks; c++) {
      const colStart = addDays(first, c * 7);
      for (let r = 0; r < 7; r++) {
        const d = addDays(colStart, r);
        if (d > end) break;
        if (d.endsWith('-01')) {
          starts.push({ col: c, date: d });
          break;
        }
      }
    }
    if (starts.length === 0 || starts[0]!.col >= 3) starts.unshift({ col: 0, date: first });
    const monthLabels: SVGTemplateResult[] = [];
    let lastLabelCol = -10;
    for (const { col, date } of starts) {
      if (col - lastLabelCol < 3) continue;
      monthLabels.push(svg`<text class="axis-label ml" x=${labelW + col * (cell + gap)} y=${headH - 7}>${formatMonth(date)}</text>`);
      lastLabelCol = col;
    }

    const cells: SVGTemplateResult[] = [];
    let done = 0;
    let missed = 0;
    for (let c = 0; c < weeks; c++) {
      const colStart = addDays(first, c * 7);
      for (let r = 0; r < 7; r++) {
        const date = addDays(colStart, r);
        if (date > end) break;
        const status = map.get(date) ?? null;
        if (status === 'DONE') done++;
        else if (status === 'MISSED') missed++;
        const label = `${formatLongDate(date)}: ${status === 'DONE' ? 'Done' : status === 'MISSED' ? 'Missed' : 'No log'}`;
        cells.push(svg`
          <rect
            class="cell ${status ?? 'none'} ${date === today ? 'today' : ''}"
            x=${labelW + c * (cell + gap)}
            y=${headH + r * (cell + gap)}
            width=${cell}
            height=${cell}
            rx=${radius}
            data-date=${date}
            tabindex=${this.selectable ? 0 : nothing}
            role=${this.selectable ? 'button' : nothing}
            aria-label=${this.selectable ? label : nothing}
            @click=${() => this.select(date, status)}
            @keydown=${(e: KeyboardEvent) => this.onKey(e, date, status)}
          >
            <title>${label}</title>
          </rect>`);
      }
    }

    const rowLabels = Object.entries(ROW_LABELS).map(
      ([r, text]) => svg`<text class="axis-label rl" x=${labelW - 7} y=${headH + Number(r) * (cell + gap) + cell / 2 + 3.5}>${text}</text>`,
    );

    const summary = `${this.heading || 'Activity history'}: last ${weeks} weeks ending ${formatLongDate(end)}, ${done} done and ${missed} missed days`;

    return html`
      ${this.heading ? html`<h3 class="heading">${this.heading}</h3>` : nothing}
      <div class="scroll" tabindex="-1">
        <svg width=${W} height=${H} viewBox="0 0 ${W} ${H}" role=${this.selectable ? 'group' : 'img'} aria-label=${summary}>
          ${monthLabels} ${rowLabels} ${cells}
        </svg>
      </div>
      <ul class="legend">
        <li><span class="swatch" style="--sw:var(--_success)"></span>Done</li>
        <li><span class="swatch" style="--sw:var(--_danger)"></span>Missed</li>
        <li><span class="swatch" style="--sw:color-mix(in srgb, var(--_muted) 14%, var(--_surface));outline:1px solid var(--_border)"></span>No log</li>
      </ul>
    `;
  }

  override updated(): void {
    // keep the most recent weeks in view when the grid is wider than its container
    const scroller = this.renderRoot.querySelector<HTMLElement>('.scroll');
    if (scroller && scroller.scrollWidth > scroller.clientWidth + 1 && !this.hasScrolled) {
      scroller.scrollLeft = scroller.scrollWidth;
      this.hasScrolled = true;
    }
  }
}

if (!customElements.get('hl-heatmap')) customElements.define('hl-heatmap', HlHeatmap);

declare global {
  interface HTMLElementTagNameMap {
    'hl-heatmap': HlHeatmap;
  }
}

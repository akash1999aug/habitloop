import type { ReactiveController, ReactiveControllerHost } from 'lit';

/** Smallest "nice" step (1, 2, 5 x 10^k) that is >= raw. */
export function niceStep(raw: number): number {
  if (!(raw > 0)) return 1;
  const exp = 10 ** Math.floor(Math.log10(raw));
  const f = raw / exp;
  const step = f <= 1 ? 1 : f <= 2 ? 2 : f <= 5 ? 5 : 10;
  return step * exp;
}

export interface NiceScale {
  max: number;
  ticks: number[];
}

/**
 * Axis scale for values in 0..maxValue with about `targetTicks` intervals.
 * `integers` keeps the step >= 1 so count axes never show fractions.
 */
export function niceScale(maxValue: number, targetTicks = 4, integers = true): NiceScale {
  const safe = maxValue > 0 && Number.isFinite(maxValue) ? maxValue : 1;
  let step = niceStep(safe / targetTicks);
  if (integers) step = Math.max(1, step);
  const max = Math.max(step, Math.ceil(safe / step - 1e-9) * step);
  const ticks: number[] = [];
  for (let v = 0; v <= max + step / 2; v += step) ticks.push(Math.round(v * 1e6) / 1e6);
  return { max, ticks };
}

/** SVG path for a bar whose top corners are rounded (bottom edge square). */
export function roundedTopRect(x: number, y: number, w: number, h: number, r: number): string {
  if (h <= 0 || w <= 0) return '';
  const rr = Math.max(0, Math.min(r, w / 2, h));
  const f = (n: number) => Math.round(n * 100) / 100;
  return `M${f(x)},${f(y + h)}V${f(y + rr)}Q${f(x)},${f(y)} ${f(x + rr)},${f(y)}H${f(x + w - rr)}Q${f(x + w)},${f(y)} ${f(x + w)},${f(y + rr)}V${f(y + h)}Z`;
}

/**
 * Tracks the host's content width so charts can draw in real pixels (viewBox = rendered size)
 * and keep text crisp and readable from 320px phones to wide desktops.
 */
export class WidthController implements ReactiveController {
  private observer?: ResizeObserver;
  private width = 0;

  constructor(
    private readonly host: ReactiveControllerHost & HTMLElement,
    private readonly fallback = 480,
  ) {
    host.addController(this);
  }

  /** Current width in px (a sensible default until the first measurement). */
  get value(): number {
    return this.width > 0 ? this.width : this.fallback;
  }

  hostConnected(): void {
    const initial = Math.floor(this.host.getBoundingClientRect().width);
    if (initial > 0) this.width = initial - this.padding();
    if (typeof ResizeObserver === 'undefined') return;
    this.observer = new ResizeObserver((entries) => {
      const entry = entries[0];
      if (!entry) return;
      const w = Math.floor(entry.contentRect.width);
      if (w > 0 && w !== this.width) {
        this.width = w;
        this.host.requestUpdate();
      }
    });
    this.observer.observe(this.host);
  }

  hostDisconnected(): void {
    this.observer?.disconnect();
    this.observer = undefined;
  }

  private padding(): number {
    const cs = getComputedStyle(this.host);
    return (
      (parseFloat(cs.paddingLeft) || 0) +
      (parseFloat(cs.paddingRight) || 0) +
      (parseFloat(cs.borderLeftWidth) || 0) +
      (parseFloat(cs.borderRightWidth) || 0)
    );
  }
}

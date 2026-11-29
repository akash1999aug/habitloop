import { addDays } from '@habitloop/contracts';

const nf = new Intl.NumberFormat('en-US', { maximumFractionDigits: 1 });

export function formatNumber(n: number | null | undefined): string {
  return n == null || Number.isNaN(n) ? '–' : nf.format(n);
}

export function clamp(n: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, n));
}

/** 0..1 -> "83%"; null/undefined/NaN -> "–". */
export function formatPercent(value: number | null | undefined, digits = 0): string {
  if (value == null || Number.isNaN(value)) return '–';
  return `${(clamp(value, 0, 1) * 100).toFixed(digits)}%`;
}

export function plural(n: number, one: string, many = `${one}s`): string {
  return `${formatNumber(n)} ${n === 1 ? one : many}`;
}

/** Value with optional unit; `%` hugs the number, other units are space separated. */
export function withUnit(value: number, unit?: string | null): string {
  const v = formatNumber(value);
  if (!unit) return v;
  return unit === '%' ? `${v}%` : `${v} ${unit}`;
}

/** "3 min ago", "2 h ago", "yesterday", ... (also handles slightly-future timestamps). */
export function relativeTime(iso: string | null | undefined, now: number = Date.now()): string {
  if (!iso) return '';
  const t = Date.parse(iso);
  if (Number.isNaN(t)) return '';
  const diff = Math.round((now - t) / 1000);
  const abs = Math.abs(diff);
  const past = diff >= 0;
  const fmt = (n: number, unit: string) => (past ? `${n} ${unit} ago` : `in ${n} ${unit}`);
  if (abs < 45) return past ? 'just now' : 'in a moment';
  if (abs < 3600) return fmt(Math.max(1, Math.round(abs / 60)), 'min');
  if (abs < 86400) return fmt(Math.round(abs / 3600), 'h');
  if (abs < 86400 * 2 && past) return 'yesterday';
  if (abs < 86400 * 14) return fmt(Math.round(abs / 86400), 'd');
  return new Date(t).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
}

/** Local calendar date of the browser, `YYYY-MM-DD`. */
export function localToday(now: Date = new Date()): string {
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${now.getFullYear()}-${m}-${d}`;
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function utc(date: string): Date {
  return new Date(`${date}T00:00:00Z`);
}

export function isDateString(s: unknown): s is string {
  return typeof s === 'string' && DATE_RE.test(s) && !Number.isNaN(utc(s).getTime());
}

const dfCache = new Map<string, Intl.DateTimeFormat>();
function df(key: string, opts: Intl.DateTimeFormatOptions): Intl.DateTimeFormat {
  let f = dfCache.get(key);
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', { ...opts, timeZone: 'UTC' });
    dfCache.set(key, f);
  }
  return f;
}

/** "Nov 3" */
export function formatShortDate(date: string): string {
  return isDateString(date) ? df('md', { month: 'short', day: 'numeric' }).format(utc(date)) : date;
}

/** "Mon, Nov 3, 2026" */
export function formatLongDate(date: string): string {
  return isDateString(date)
    ? df('long', { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' }).format(utc(date))
    : date;
}

/** "Nov" */
export function formatMonth(date: string): string {
  return isDateString(date) ? df('m', { month: 'short' }).format(utc(date)) : date;
}

/** "Nov 1 – Nov 30, 2026" / "Dec 20, 2026 – Jan 10, 2027" */
export function formatDateRange(start: string, end: string): string {
  if (!isDateString(start) || !isDateString(end)) return `${start} – ${end}`;
  const sameYear = start.slice(0, 4) === end.slice(0, 4);
  const a = sameYear ? formatShortDate(start) : `${formatShortDate(start)}, ${start.slice(0, 4)}`;
  return `${a} – ${formatShortDate(end)}, ${end.slice(0, 4)}`;
}

export function daysBetweenDates(a: string, b: string): number {
  return Math.round((utc(b).getTime() - utc(a).getTime()) / 86_400_000);
}

export { addDays };

/** "FitPulse Band" -> "FB", "StrideSync" -> "SS", "ZenMind" -> "ZM", "Acme" -> "A". */
export function initials(name: string | null | undefined): string {
  if (!name) return '?';
  const words = name
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .split(/[\s\-_]+/)
    .filter(Boolean);
  const letters = words.slice(0, 2).map((w) => w.charAt(0).toUpperCase());
  return letters.join('') || '?';
}

import { describeSchedule, type ActivityCategory, type ActivitySchedule } from '@habitloop/contracts';

export const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;

export const CATEGORY_META: Record<ActivityCategory, { label: string; icon: string; color: string }> = {
  FITNESS: { label: 'Fitness', icon: '🏃', color: '#ef4444' },
  MINDFULNESS: { label: 'Mindfulness', icon: '🧘', color: '#8b5cf6' },
  LEARNING: { label: 'Learning', icon: '📚', color: '#0ea5e9' },
  HEALTH: { label: 'Health', icon: '💧', color: '#16a34a' },
  PRODUCTIVITY: { label: 'Productivity', icon: '✅', color: '#f59e0b' },
  SOCIAL: { label: 'Social', icon: '🤝', color: '#ec4899' },
  OTHER: { label: 'Other', icon: '⭐', color: '#64748b' },
};

/** `1 day`, `3 days`. */
export function days(n: number | null | undefined): string {
  const v = n ?? 0;
  return `${v} day${v === 1 ? '' : 's'}`;
}

export function pct(value: number | null | undefined, digits = 0): string {
  if (value === null || value === undefined || Number.isNaN(value)) return '–';
  return `${(value * 100).toFixed(digits)}%`;
}

export function scheduleText(schedule: Pick<ActivitySchedule, 'frequency' | 'daysOfWeek' | 'preferredTime'>): string {
  return describeSchedule(schedule);
}

/** `YYYY-MM-DD` -> `Fri, 27 Nov` (calendar date, no time-zone shifting). */
export function formatDate(date: string): string {
  const [y, m, d] = date.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });
}

export function formatDateTime(iso: string, timeZone?: string): string {
  return new Date(iso).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone });
}

export function relativeTime(iso: string | null | undefined, now: number = Date.now()): string {
  if (!iso) return 'never';
  const diff = Math.round((now - new Date(iso).getTime()) / 1000);
  if (diff < 45) return 'just now';
  if (diff < 3600) return `${Math.round(diff / 60)} min ago`;
  if (diff < 86400) return `${Math.round(diff / 3600)} h ago`;
  return `${Math.round(diff / 86400)} d ago`;
}

export function greeting(timeZone: string): string {
  const hour = Number(new Date().toLocaleString('en-US', { hour: 'numeric', hourCycle: 'h23', timeZone }));
  if (hour < 12) return 'Good morning';
  if (hour < 18) return 'Good afternoon';
  return 'Good evening';
}

export const COMMON_TIME_ZONES = [
  'UTC',
  'Asia/Kolkata',
  'Asia/Tokyo',
  'Asia/Singapore',
  'Asia/Dubai',
  'Europe/London',
  'Europe/Berlin',
  'Europe/Paris',
  'America/New_York',
  'America/Chicago',
  'America/Los_Angeles',
  'America/Sao_Paulo',
  'Australia/Sydney',
  'Africa/Johannesburg',
] as const;

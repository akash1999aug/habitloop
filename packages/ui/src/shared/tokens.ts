import { css } from 'lit';

/**
 * Public theming surface (all optional, set on the element or any ancestor):
 *   --hl-color-primary  --hl-color-success  --hl-color-danger  --hl-color-warning  --hl-color-muted
 *   --hl-surface  --hl-surface-2  --hl-border  --hl-text  --hl-radius  --hl-font  --hl-shadow
 *
 * Every component maps the public tokens (with defaults) onto private `--_*` aliases on `:host`.
 * Declaring defaults on `:host` directly would shadow values inherited from an ancestor, so the
 * public names are only ever read through `var(--hl-*, fallback)`.
 */
export const tokenStyles = css`
  :host {
    --_primary: var(--hl-color-primary, #4f46e5);
    --_success: var(--hl-color-success, #16a34a);
    --_danger: var(--hl-color-danger, #dc2626);
    --_warning: var(--hl-color-warning, #d97706);
    --_muted: var(--hl-color-muted, #64748b);
    --_surface: var(--hl-surface, #ffffff);
    --_surface-2: var(--hl-surface-2, #f8fafc);
    --_border: var(--hl-border, #e2e8f0);
    --_text: var(--hl-text, #0f172a);
    --_radius: var(--hl-radius, 14px);
    --_shadow: var(--hl-shadow, 0 1px 2px rgb(15 23 42 / 0.05), 0 6px 18px rgb(15 23 42 / 0.06));
    font-family: var(--hl-font, inherit);
    color: var(--_text);
    box-sizing: border-box;
    -webkit-text-size-adjust: 100%;
  }
  :host([hidden]) {
    display: none !important;
  }
  *,
  *::before,
  *::after {
    box-sizing: border-box;
  }
`;

export interface CategoryStyle {
  label: string;
  icon: string;
  color: string;
}

/** Colour + icon per ActivityCategory (also used as fallback accent for activities/challenges). */
export const CATEGORY_STYLES: Readonly<Record<string, CategoryStyle>> = {
  FITNESS: { label: 'Fitness', icon: '🏃', color: '#ef4444' },
  MINDFULNESS: { label: 'Mindfulness', icon: '🧘', color: '#8b5cf6' },
  LEARNING: { label: 'Learning', icon: '📚', color: '#0ea5e9' },
  HEALTH: { label: 'Health', icon: '💧', color: '#10b981' },
  PRODUCTIVITY: { label: 'Productivity', icon: '⚡', color: '#f59e0b' },
  SOCIAL: { label: 'Social', icon: '💬', color: '#ec4899' },
  OTHER: { label: 'Other', icon: '⭐', color: '#64748b' },
};

export function categoryStyle(category: string | null | undefined): CategoryStyle {
  return (category && CATEGORY_STYLES[category]) || CATEGORY_STYLES.OTHER!;
}

const COLOR_RE = /^(#[0-9a-f]{3,8}|(rgb|hsl)a?\([\d\s.,%/-]+\)|[a-z]{3,20})$/i;

/** Accepts hex / rgb() / hsl() / named colours only, otherwise returns the fallback. */
export function safeColor(value: string | null | undefined, fallback: string): string {
  return value && COLOR_RE.test(value.trim()) ? value.trim() : fallback;
}

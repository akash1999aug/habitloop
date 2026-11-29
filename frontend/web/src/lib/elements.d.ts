import type { HTMLAttributes } from 'svelte/elements';
import type {
  ActivityOpenDetail,
  ChallengeOpenDetail,
  DaySelectDetail,
  HlActivitySummary,
  HlBarChart,
  HlChallengeCard,
  HlHeatmap,
  HlPartnerTile,
  HlProgressRing,
  HlStatTile,
  HlTrendChart,
} from '@habitloop/ui';

/** Typed properties/events of the HabitLoop Lit components when used in Svelte templates. */
type Props<T, K extends keyof T> = HTMLAttributes<HTMLElement> & Partial<Pick<T, K>>;

declare module 'svelte/elements' {
  interface SvelteHTMLElements {
    'hl-activity-summary': Props<HlActivitySummary, 'activity' | 'stats' | 'compact' | 'href'> & {
      'onhl-activity-open'?: (e: CustomEvent<ActivityOpenDetail>) => void;
    };
    'hl-challenge-card': Props<HlChallengeCard, 'challenge' | 'progress' | 'href'> & {
      'onhl-challenge-open'?: (e: CustomEvent<ChallengeOpenDetail>) => void;
    };
    'hl-partner-tile': Props<HlPartnerTile, 'provider' | 'connection' | 'activityNames'>;
    'hl-bar-chart': Props<HlBarChart, 'data' | 'unit' | 'max' | 'stacked' | 'heading' | 'card' | 'labels'>;
    'hl-trend-chart': Props<HlTrendChart, 'points' | 'variant' | 'showRate' | 'heading' | 'card'>;
    'hl-heatmap': Props<HlHeatmap, 'days' | 'weeks' | 'endDate' | 'selectable' | 'heading' | 'card'> & {
      'onhl-day-select'?: (e: CustomEvent<DaySelectDetail>) => void;
    };
    'hl-progress-ring': Props<HlProgressRing, 'value' | 'size' | 'label' | 'color'>;
    'hl-stat-tile': Props<HlStatTile, 'label' | 'value' | 'hint' | 'trend' | 'icon'>;
  }
}

export {};

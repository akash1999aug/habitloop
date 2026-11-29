import { css } from 'lit';
import { tokenStyles } from './tokens.js';

/** Reset + tokens + accessibility helpers shared by every component. */
export const baseStyles = [
  tokenStyles,
  css`
    :host {
      display: block;
      line-height: 1.45;
      font-size: 0.9375rem;
    }
    .sr-only {
      position: absolute;
      width: 1px;
      height: 1px;
      padding: 0;
      margin: -1px;
      overflow: hidden;
      clip: rect(0 0 0 0);
      white-space: nowrap;
      border: 0;
    }
    button,
    a {
      font: inherit;
      color: inherit;
    }
    :focus-visible {
      outline: 2px solid var(--_primary);
      outline-offset: 2px;
    }
    @media (prefers-reduced-motion: reduce) {
      *,
      *::before,
      *::after {
        transition-duration: 0.01ms !important;
        animation-duration: 0.01ms !important;
      }
    }
  `,
];

/** Card surface, status chips and the footer slot area used by the card-like components. */
export const cardStyles = css`
  .card {
    position: relative;
    display: flex;
    flex-direction: column;
    height: 100%;
    background: var(--_surface);
    border: 1px solid var(--_border);
    border-radius: var(--_radius);
    box-shadow: var(--_shadow);
    overflow: hidden;
    transition:
      box-shadow 0.2s ease,
      transform 0.2s ease,
      border-color 0.2s ease;
  }
  .card:hover {
    border-color: color-mix(in srgb, var(--_primary) 22%, var(--_border));
    box-shadow:
      0 1px 2px rgb(15 23 42 / 0.05),
      0 10px 26px rgb(15 23 42 / 0.1);
  }

  .chip {
    --c: var(--_muted);
    display: inline-flex;
    align-items: center;
    gap: 0.3em;
    padding: 0.18em 0.65em;
    border-radius: 999px;
    font-size: 0.75rem;
    font-weight: 600;
    line-height: 1.5;
    white-space: nowrap;
    color: color-mix(in srgb, var(--c) 76%, var(--_text));
    background: color-mix(in srgb, var(--c) 12%, var(--_surface));
    border: 1px solid color-mix(in srgb, var(--c) 26%, var(--_surface));
  }
  .chip.success {
    --c: var(--_success);
  }
  .chip.danger {
    --c: var(--_danger);
  }
  .chip.warning {
    --c: var(--_warning);
  }
  .chip.primary {
    --c: var(--_primary);
  }
  .chip.muted {
    --c: var(--_muted);
  }
  .chip .dot {
    width: 0.5em;
    height: 0.5em;
    border-radius: 50%;
    background: currentColor;
    flex: none;
  }

  .actions {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.5rem;
    padding: 0.7rem 1rem;
    border-top: 1px solid var(--_border);
    background: var(--_surface-2);
  }
  .actions[hidden] {
    display: none;
  }
`;

/** Heading, legend, optional card chrome and empty state of the SVG chart widgets. */
export const chartStyles = css`
  :host {
    display: block;
    width: 100%;
    min-width: 0;
  }
  :host([card]) {
    padding: 1rem 1.1rem 0.9rem;
    background: var(--_surface);
    border: 1px solid var(--_border);
    border-radius: var(--_radius);
    box-shadow: var(--_shadow);
  }
  .heading {
    margin: 0 0 0.6rem;
    font-size: 0.9375rem;
    font-weight: 650;
    letter-spacing: -0.01em;
    color: var(--_text);
  }
  .chart {
    position: relative;
    width: 100%;
  }
  svg {
    display: block;
    width: 100%;
    height: auto;
    overflow: visible;
    font-family: inherit;
  }
  .axis-label {
    font-size: 11px;
    fill: var(--_muted);
  }
  .grid {
    stroke: var(--_border);
    stroke-width: 1;
    stroke-dasharray: 3 4;
  }
  .baseline {
    stroke: color-mix(in srgb, var(--_muted) 45%, var(--_border));
    stroke-width: 1;
  }
  .legend {
    display: flex;
    flex-wrap: wrap;
    gap: 0.35rem 1rem;
    margin: 0.55rem 0 0;
    padding: 0;
    list-style: none;
    font-size: 0.78rem;
    color: var(--_muted);
  }
  .legend li {
    display: inline-flex;
    align-items: center;
    gap: 0.4rem;
  }
  .swatch {
    flex: none;
    width: 0.7rem;
    height: 0.7rem;
    border-radius: 3px;
    background: var(--sw, var(--_muted));
  }
  .swatch.line {
    height: 3px;
    width: 1rem;
    border-radius: 2px;
  }
  .empty {
    position: absolute;
    inset: 0;
    display: flex;
    align-items: center;
    justify-content: center;
    padding: 0 1rem 1.5rem;
    text-align: center;
    font-size: 0.85rem;
    color: var(--_muted);
    pointer-events: none;
  }
`;

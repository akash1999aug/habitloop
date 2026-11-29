/**
 * The subset of Amazon EventBridge event-pattern syntax supported by the local emulator:
 *
 *   - nested objects (every key must match)
 *   - arrays of matchers (OR), each a literal (string / number / boolean / null) or one of
 *     `{ prefix }`, `{ suffix }`, `{ "equals-ignore-case" }`, `{ "anything-but" }`, `{ exists }`, `{ numeric }`
 *
 * When the event field is an array, the field matches if ANY element matches. A missing field only
 * matches `{ exists: false }`. Patterns are validated when rules are loaded (`parseEventPattern`) so an
 * unsupported operator fails fast instead of silently never matching.
 */

import { isRecord } from './util.js';

export type Scalar = string | number | boolean | null;
export type NumericOperator = '<' | '<=' | '=' | '>=' | '>';
export type NumericCondition = readonly [NumericOperator, number] | readonly [NumericOperator, number, NumericOperator, number];

export type AnythingBut = Scalar | readonly Scalar[] | { prefix: string } | { suffix: string };

export type Matcher =
  | Scalar
  | { prefix: string }
  | { suffix: string }
  | { 'equals-ignore-case': string }
  | { 'anything-but': AnythingBut }
  | { exists: boolean }
  | { numeric: NumericCondition };

export interface EventPattern {
  [field: string]: readonly Matcher[] | EventPattern;
}

const NUMERIC_OPERATORS: readonly string[] = ['<', '<=', '=', '>=', '>'];

// ---------------------------------------------------------------------------------------------
// Matching
// ---------------------------------------------------------------------------------------------

/** True when `event` (an EventBridge envelope) satisfies `pattern`. */
export function matchesPattern(pattern: EventPattern, event: unknown): boolean {
  return matchFields(pattern, isRecord(event) ? event : {});
}

function matchFields(pattern: EventPattern, event: Record<string, unknown>): boolean {
  return Object.entries(pattern).every(([field, expected]) =>
    isMatcherList(expected) ? matchLeaf(expected, event[field]) : matchNested(expected, event[field]),
  );
}

/** A nested pattern against an object, or against an array of objects (any element may match). */
function matchNested(pattern: EventPattern, value: unknown): boolean {
  const candidates: unknown[] = Array.isArray(value) ? value : [value];
  return candidates.some((candidate) => matchFields(pattern, isRecord(candidate) ? candidate : {}));
}

function matchLeaf(matchers: readonly Matcher[], value: unknown): boolean {
  return matchers.some((matcher) => {
    if (isRecord(matcher) && 'exists' in matcher) return matcher.exists === (value !== undefined);
    if (value === undefined) return false;
    const candidates: unknown[] = Array.isArray(value) ? value : [value];
    return candidates.some((candidate) => matchScalar(matcher, candidate));
  });
}

function matchScalar(matcher: Matcher, value: unknown): boolean {
  if (!isRecord(matcher)) return matcher === value;
  if ('prefix' in matcher) return typeof value === 'string' && value.startsWith(matcher.prefix);
  if ('suffix' in matcher) return typeof value === 'string' && value.endsWith(matcher.suffix);
  if ('equals-ignore-case' in matcher) {
    return typeof value === 'string' && value.toLowerCase() === matcher['equals-ignore-case'].toLowerCase();
  }
  if ('anything-but' in matcher) return !matchesExcluded(matcher['anything-but'], value);
  if ('numeric' in matcher) return typeof value === 'number' && matchNumeric(matcher.numeric, value);
  return false;
}

function matchesExcluded(excluded: AnythingBut, value: unknown): boolean {
  if (Array.isArray(excluded)) return excluded.includes(value as Scalar);
  return matchScalar(excluded as Matcher, value);
}

function matchNumeric(condition: NumericCondition, value: number): boolean {
  for (let i = 0; i < condition.length; i += 2) {
    if (!compare(condition[i] as NumericOperator, value, condition[i + 1] as number)) return false;
  }
  return true;
}

function compare(operator: NumericOperator, left: number, right: number): boolean {
  switch (operator) {
    case '<':
      return left < right;
    case '<=':
      return left <= right;
    case '=':
      return left === right;
    case '>=':
      return left >= right;
    case '>':
      return left > right;
  }
}

// ---------------------------------------------------------------------------------------------
// Parsing / validation
// ---------------------------------------------------------------------------------------------

/** Validates untrusted JSON as an EventPattern; throws an Error naming the offending path. */
export function parseEventPattern(raw: unknown, path = 'eventPattern'): EventPattern {
  if (!isRecord(raw)) throw new Error(`${path} must be an object`);
  const pattern: EventPattern = {};
  for (const [field, value] of Object.entries(raw)) {
    const here = `${path}.${field}`;
    if (Array.isArray(value)) pattern[field] = value.map((matcher, i) => parseMatcher(matcher, `${here}[${i}]`));
    else if (isRecord(value)) pattern[field] = parseEventPattern(value, here);
    else throw new Error(`${here} must be an array of matchers or a nested pattern object`);
  }
  return pattern;
}

function parseMatcher(raw: unknown, path: string): Matcher {
  if (isScalar(raw)) return raw;
  if (!isRecord(raw)) throw new Error(`${path}: unsupported matcher`);
  const keys = Object.keys(raw);
  if (keys.length !== 1) throw new Error(`${path}: a matcher object must have exactly one operator`);
  const [operator] = keys;
  const operand = raw[operator];
  switch (operator) {
    case 'prefix':
    case 'suffix':
      if (typeof operand !== 'string') throw new Error(`${path}: ${operator} needs a string`);
      return { [operator]: operand } as Matcher;
    case 'equals-ignore-case':
      if (typeof operand !== 'string') throw new Error(`${path}: equals-ignore-case needs a string`);
      return { 'equals-ignore-case': operand };
    case 'exists':
      if (typeof operand !== 'boolean') throw new Error(`${path}: exists needs true or false`);
      return { exists: operand };
    case 'anything-but':
      return { 'anything-but': parseAnythingBut(operand, path) };
    case 'numeric':
      return { numeric: parseNumeric(operand, path) };
    default:
      throw new Error(`${path}: unsupported operator '${operator}'`);
  }
}

function parseAnythingBut(operand: unknown, path: string): AnythingBut {
  if (isScalar(operand)) return operand;
  if (Array.isArray(operand) && operand.every(isScalar)) return operand;
  if (isRecord(operand) && Object.keys(operand).length === 1) {
    if (typeof operand.prefix === 'string') return { prefix: operand.prefix };
    if (typeof operand.suffix === 'string') return { suffix: operand.suffix };
  }
  throw new Error(`${path}: anything-but needs a literal, an array of literals, or { prefix } / { suffix }`);
}

function parseNumeric(operand: unknown, path: string): NumericCondition {
  const valid =
    Array.isArray(operand) &&
    (operand.length === 2 || operand.length === 4) &&
    operand.every((item, i) =>
      i % 2 === 0 ? typeof item === 'string' && NUMERIC_OPERATORS.includes(item) : typeof item === 'number' && Number.isFinite(item),
    );
  if (!valid) throw new Error(`${path}: numeric needs [operator, number] or [operator, number, operator, number]`);
  return operand as unknown as NumericCondition;
}

// ---------------------------------------------------------------------------------------------


function isScalar(value: unknown): value is Scalar {
  return value === null || typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean';
}

function isMatcherList(value: readonly Matcher[] | EventPattern): value is readonly Matcher[] {
  return Array.isArray(value);
}

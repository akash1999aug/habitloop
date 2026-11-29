import { readFileSync } from 'node:fs';
import { isRecord } from './util.js';
import { matchesPattern, parseEventPattern, type EventPattern } from './pattern.js';

/** Where a rule delivers matching events. Mirrors `infra/events/rules.json`, which Terraform also reads. */
export type RuleTarget =
  | { id: string; type: 'sqs'; queue: string }
  | { id: string; type: 'lambda'; function: string }
  | { id: string; type: 'cloudwatch-logs'; logGroup: string };

export interface Rule {
  name: string;
  description?: string;
  /** AWS-only rules (e.g. the CloudWatch Logs audit trail) have no local equivalent and are not routed. */
  awsOnly: boolean;
  eventPattern: EventPattern;
  targets: RuleTarget[];
}

export interface RuleSet {
  busName: string;
  rules: Rule[];
}

export function loadRuleSet(file: string): RuleSet {
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(file, 'utf8'));
  } catch (err) {
    throw new Error(`Cannot read rules from ${file}: ${err instanceof Error ? err.message : String(err)}`);
  }
  return parseRuleSet(raw);
}

/** Validates the parsed rules.json document; throws an Error naming the offending rule. */
export function parseRuleSet(raw: unknown): RuleSet {
  if (!isRecord(raw)) throw new Error('rules document must be an object');
  if (typeof raw.busName !== 'string' || raw.busName === '') throw new Error('rules.busName must be a non-empty string');
  if (!Array.isArray(raw.rules)) throw new Error('rules.rules must be an array');
  return { busName: raw.busName, rules: raw.rules.map((rule, i) => parseRule(rule, i)) };
}

/** A target the emulator can deliver to (everything except CloudWatch Logs). */
export type LocalRuleTarget = Exclude<RuleTarget, { type: 'cloudwatch-logs' }>;

export interface LocalRule extends Omit<Rule, 'targets'> {
  targets: LocalRuleTarget[];
}

/**
 * The rules that run locally: AWS-only rules and CloudWatch Logs targets (no local equivalent) are dropped,
 * as are rules left without any target.
 */
export function localRules(rules: readonly Rule[]): LocalRule[] {
  return rules
    .filter((rule) => !rule.awsOnly)
    .map((rule) => ({ ...rule, targets: rule.targets.filter(isLocalTarget) }))
    .filter((rule) => rule.targets.length > 0);
}

/** Rules whose pattern matches the EventBridge envelope. */
export function matchingRules<R extends Pick<Rule, 'eventPattern'>>(rules: readonly R[], envelope: unknown): R[] {
  return rules.filter((rule) => matchesPattern(rule.eventPattern, envelope));
}

function isLocalTarget(target: RuleTarget): target is LocalRuleTarget {
  return target.type !== 'cloudwatch-logs';
}

function parseRule(raw: unknown, index: number): Rule {
  if (!isRecord(raw) || typeof raw.name !== 'string' || raw.name === '') throw new Error(`rules[${index}] needs a name`);
  const name = raw.name;
  try {
    if (!Array.isArray(raw.targets) || raw.targets.length === 0) throw new Error('needs at least one target');
    return {
      name,
      ...(typeof raw.description === 'string' ? { description: raw.description } : {}),
      awsOnly: raw.awsOnly === true,
      eventPattern: parseEventPattern(raw.eventPattern),
      targets: raw.targets.map(parseTarget),
    };
  } catch (err) {
    throw new Error(`rule '${name}': ${err instanceof Error ? err.message : String(err)}`);
  }
}

function parseTarget(raw: unknown, index: number): RuleTarget {
  if (!isRecord(raw) || typeof raw.id !== 'string' || raw.id === '') throw new Error(`targets[${index}] needs an id`);
  const { id } = raw;
  switch (raw.type) {
    case 'sqs':
      return { id, type: 'sqs', queue: requireString(raw.queue, `target '${id}' needs a queue`) };
    case 'lambda':
      return { id, type: 'lambda', function: requireString(raw.function, `target '${id}' needs a function`) };
    case 'cloudwatch-logs':
      return { id, type: 'cloudwatch-logs', logGroup: requireString(raw.logGroup, `target '${id}' needs a logGroup`) };
    default:
      throw new Error(`target '${id}' has unsupported type ${JSON.stringify(raw.type)}`);
  }
}

function requireString(value: unknown, message: string): string {
  if (typeof value !== 'string' || value === '') throw new Error(message);
  return value;
}


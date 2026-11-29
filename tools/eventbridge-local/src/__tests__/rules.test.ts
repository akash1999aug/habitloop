import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { matchesPattern } from '../pattern.js';
import { loadRuleSet, localRules, matchingRules, parseRuleSet } from '../rules.js';

const RULES_FILE = fileURLToPath(new URL('../../../../infra/events/rules.json', import.meta.url));
const ELASTICMQ_CONF = fileURLToPath(new URL('../../../../infra/local/elasticmq/elasticmq.conf', import.meta.url));

const ruleSet = loadRuleSet(RULES_FILE);
const rules = localRules(ruleSet.rules);

function envelope(source: string, detailType: string, data: Record<string, unknown> = {}) {
  return { version: '0', id: 'e1', 'detail-type': detailType, source, detail: { eventId: 'evt-1', data } };
}

function routes(source: string, detailType: string, data?: Record<string, unknown>): string[] {
  return matchingRules(rules, envelope(source, detailType, data)).map((rule) => rule.name);
}

describe('infra/events/rules.json', () => {
  it('defines the habitloop-events bus with the 11 rules of the spec, one of them AWS-only', () => {
    assert.equal(ruleSet.busName, 'habitloop-events');
    assert.equal(ruleSet.rules.length, 11);
    assert.deepEqual(
      ruleSet.rules.filter((rule) => rule.awsOnly).map((rule) => rule.name),
      ['all-events-to-cloudwatch'],
    );
    assert.equal(rules.length, 10);
    assert.equal(new Set(ruleSet.rules.map((rule) => rule.name)).size, 11, 'rule names are unique');
  });

  it('routes a PartnerEventReceived event only to the processor Lambda', () => {
    assert.deepEqual(routes('habitloop.integration', 'PartnerEventReceived'), ['partner-event-received-to-processor']);
    const [rule] = matchingRules(rules, envelope('habitloop.integration', 'PartnerEventReceived'));
    assert.deepEqual(rule.targets, [{ id: 'partner-event-processor', type: 'lambda', function: 'partner-event-processor' }]);
  });

  it('routes processor outcomes to activity and integration', () => {
    assert.deepEqual(routes('habitloop.integration.processor', 'PartnerEventNormalized'), [
      'partner-event-normalized-to-activity',
      'partner-event-outcome-to-integration',
    ]);
    assert.deepEqual(routes('habitloop.integration.processor', 'PartnerEventRejected'), ['partner-event-outcome-to-integration']);
  });

  it('does not route the processor output back to the processor or to analytics', () => {
    const names = routes('habitloop.integration.processor', 'PartnerEventNormalized');
    assert.ok(!names.includes('partner-event-received-to-processor'));
    assert.ok(!names.includes('activity-events-to-analytics'));
  });

  it('routes ActivityLogged with a challengeId to analytics and challenge, without it only to analytics', () => {
    assert.deepEqual(routes('habitloop.activity', 'ActivityLogged', { challengeId: 'c-1', status: 'DONE' }), [
      'activity-events-to-analytics',
      'challenge-checkins-to-challenge',
    ]);
    assert.deepEqual(routes('habitloop.activity', 'ActivityLogged', { status: 'DONE' }), ['activity-events-to-analytics']);
  });

  it('routes activity lifecycle events to analytics and recommendation', () => {
    for (const type of ['ActivityScheduleChanged', 'ActivityCompleted', 'ActivityArchived']) {
      assert.deepEqual(routes('habitloop.activity', type), ['activity-events-to-analytics', 'activity-lifecycle-to-recommendation'], type);
    }
    assert.deepEqual(routes('habitloop.activity', 'ActivityCreated'), ['activity-events-to-analytics']);
  });

  it('routes challenge and user events', () => {
    assert.deepEqual(routes('habitloop.challenge', 'ChallengeJoined'), ['challenge-events-to-analytics']);
    assert.deepEqual(routes('habitloop.challenge', 'ChallengeInviteSent'), []);
    assert.deepEqual(routes('habitloop.user', 'UserRegistered'), ['user-events-to-analytics']);
    assert.deepEqual(routes('habitloop.user', 'UserProfileUpdated'), ['user-events-to-analytics', 'user-profile-to-challenge']);
  });

  it('routes AnalyticsUpdated to recommendation and leaves recommendation events unrouted', () => {
    assert.deepEqual(routes('habitloop.analytics', 'AnalyticsUpdated'), ['analytics-updated-to-recommendation']);
    assert.deepEqual(routes('habitloop.recommendation', 'RecommendationGenerated'), []);
  });

  it('keeps the AWS-only CloudWatch rule out of local routing but matches every habitloop source', () => {
    const cloudwatch = ruleSet.rules.find((rule) => rule.name === 'all-events-to-cloudwatch');
    assert.ok(cloudwatch);
    assert.equal(rules.some((r) => r.name === cloudwatch.name), false);
    assert.equal(matchesPattern(cloudwatch.eventPattern, envelope('habitloop.analytics', 'AnalyticsUpdated')), true);
    assert.equal(matchesPattern(cloudwatch.eventPattern, envelope('aws.s3', 'Object Created')), false);
  });

  it('only targets queues that ElasticMQ pre-creates', () => {
    const conf = readFileSync(ELASTICMQ_CONF, 'utf8');
    const queues = new Set([...conf.matchAll(/^ {2}([a-z0-9-]+)\s*\{/gm)].map((m) => m[1]));
    const targeted = ruleSet.rules.flatMap((rule) => rule.targets).flatMap((t) => (t.type === 'sqs' ? [t.queue] : []));
    assert.ok(targeted.length > 0);
    for (const queue of targeted) {
      assert.ok(queues.has(queue), `${queue} is missing from elasticmq.conf`);
      assert.ok(queues.has(`${queue.replace(/-queue$/, '')}-dlq`), `${queue} has no dead-letter queue`);
    }
    assert.ok(queues.has('partner-event-processor-dlq'));
  });
});

describe('parseRuleSet', () => {
  const valid = {
    busName: 'bus',
    rules: [{ name: 'r', eventPattern: { source: ['s'] }, targets: [{ id: 't', type: 'sqs', queue: 'q' }] }],
  };

  it('accepts a minimal document and defaults awsOnly to false', () => {
    const parsed = parseRuleSet(valid);
    assert.equal(parsed.rules[0].awsOnly, false);
  });

  it('reports the offending rule for invalid documents', () => {
    const withTarget = (target: unknown) => ({ busName: 'bus', rules: [{ ...valid.rules[0], targets: [target] }] });
    assert.throws(() => parseRuleSet({ rules: [] }), /busName/);
    assert.throws(() => parseRuleSet({ busName: 'b', rules: [{ name: 'broken', eventPattern: {}, targets: [] }] }), /rule 'broken': needs at least one target/);
    assert.throws(() => parseRuleSet(withTarget({ id: 't', type: 'sqs' })), /rule 'r': target 't' needs a queue/);
    assert.throws(() => parseRuleSet(withTarget({ id: 't', type: 'lambda' })), /needs a function/);
    assert.throws(() => parseRuleSet(withTarget({ id: 't', type: 'sns' })), /unsupported type "sns"/);
    assert.throws(
      () => parseRuleSet({ busName: 'b', rules: [{ ...valid.rules[0], eventPattern: { source: [{ wildcard: '*' }] } }] }),
      /rule 'r': eventPattern\.source\[0\]: unsupported operator 'wildcard'/,
    );
  });
});

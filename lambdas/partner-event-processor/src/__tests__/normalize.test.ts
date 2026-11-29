import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { MAX_AGE_MS, MAX_FUTURE_MS, normalizePartnerPayload, resolveTimeZone, type NormalizationResult } from '../normalize.js';
import { ACTIVITY_ID, NOW, daysAgo, fitpulsePayload, minutesFromNow } from './fixtures.js';

function metricsOf(result: NormalizationResult) {
  assert.ok(result.ok, `expected ok result, got reasons: ${result.ok ? '' : result.reasons.join('; ')}`);
  return result.metrics;
}

function reasonsOf(result: NormalizationResult): string[] {
  assert.ok(!result.ok, 'expected a rejection');
  return result.reasons;
}

const stridesyncPayload = (overrides: Record<string, unknown> = {}) => ({
  eventId: 'ss-1',
  type: 'run.completed',
  distanceMeters: 5237,
  durationSeconds: 1853,
  startedAt: '2026-11-27T05:00:00Z',
  endedAt: '2026-11-27T05:30:53Z',
  ...overrides,
});

const zenmindPayload = (overrides: Record<string, unknown> = {}) => ({
  uuid: 'zm-1',
  event: 'session_finished',
  minutes: 15,
  finished_at: Math.floor(Date.parse('2026-11-27T07:00:00Z') / 1000),
  ...overrides,
});

const aquatrackPayload = (overrides: Record<string, unknown> = {}) => ({
  event_id: 'aq-1',
  kind: 'daily_total',
  daily_total_ml: 2300,
  ts: '2026-11-27T09:00:00Z',
  ...overrides,
});

describe('fitpulse', () => {
  it('normalizes and enriches a mapped steps summary in the user time zone', () => {
    const result = normalizePartnerPayload(
      {
        provider: 'fitpulse',
        payload: fitpulsePayload(),
        timezone: 'America/New_York',
        mappings: [{ metric: 'steps', activityId: ACTIVITY_ID }],
      },
      NOW,
    );
    assert.deepEqual(metricsOf(result), [
      {
        metric: 'steps',
        value: 10432,
        unit: 'count',
        occurredAt: '2026-11-27T06:30:00.000Z',
        localDate: '2026-11-27',
        localMinute: 90, // 06:30Z is 01:30 in New York (UTC-5)
        dow: 5, // Friday
        activityId: ACTIVITY_ID,
        threshold: 8000,
        meetsTarget: true,
      },
    ]);
  });

  it('resolves unit aliases to the canonical unit', () => {
    const minutes = normalizePartnerPayload(
      { provider: 'fitpulse', payload: fitpulsePayload({ metric: 'active_minutes', value: 42, unit: 'minutes' }) },
      NOW,
    );
    assert.equal(metricsOf(minutes)[0].unit, 'min');

    const shortMinutes = normalizePartnerPayload(
      { provider: 'fitpulse', payload: fitpulsePayload({ metric: 'active_minutes', value: 42, unit: 'MIN' }) },
      NOW,
    );
    assert.equal(metricsOf(shortMinutes)[0].unit, 'min');

    const sleep = normalizePartnerPayload(
      { provider: 'fitpulse', payload: fitpulsePayload({ metric: 'sleep_hours', value: 7.5, unit: 'hours' }) },
      NOW,
    );
    assert.equal(metricsOf(sleep)[0].unit, 'h');
    assert.equal(metricsOf(sleep)[0].value, 7.5);
  });

  it('rejects a unit that does not belong to the metric', () => {
    const reasons = reasonsOf(
      normalizePartnerPayload({ provider: 'fitpulse', payload: fitpulsePayload({ unit: 'kg' }) }, NOW),
    );
    assert.equal(reasons.length, 1);
    assert.match(reasons[0], /'unit' "kg" does not match metric 'steps' \(expected count\)/);
  });

  it('enforces the per-metric value ranges', () => {
    const accepts = (metric: string, value: number, unit: string) =>
      normalizePartnerPayload({ provider: 'fitpulse', payload: fitpulsePayload({ metric, value, unit }) }, NOW).ok;
    assert.equal(accepts('steps', 100_000, 'count'), true);
    assert.equal(accepts('steps', 100_001, 'count'), false);
    assert.equal(accepts('steps', -1, 'count'), false);
    assert.equal(accepts('active_minutes', 1_440, 'min'), true);
    assert.equal(accepts('active_minutes', 1_441, 'min'), false);
    assert.equal(accepts('sleep_hours', 24, 'h'), true);
    assert.equal(accepts('sleep_hours', 24.5, 'h'), false);
  });

  it('rejects unknown metrics', () => {
    const reasons = reasonsOf(
      normalizePartnerPayload({ provider: 'fitpulse', payload: fitpulsePayload({ metric: 'heart_rate' }) }, NOW),
    );
    assert.match(reasons[0], /'metric' must be one of steps, active_minutes, sleep_hours/);
  });

  it('collects every validation reason instead of stopping at the first', () => {
    const reasons = reasonsOf(
      normalizePartnerPayload(
        {
          provider: 'fitpulse',
          payload: { id: '', kind: 'heartbeat', metric: 'steps', value: 'lots', unit: 'kg', recorded_at: 'yesterday' },
        },
        NOW,
      ),
    );
    assert.equal(reasons.length, 5);
    assert.ok(reasons.some((r) => r.startsWith("'id'")));
    assert.ok(reasons.some((r) => r.startsWith("'kind'")));
    assert.ok(reasons.some((r) => r.startsWith("'value'")));
    assert.ok(reasons.some((r) => r.startsWith("'unit'")));
    assert.ok(reasons.some((r) => r.startsWith("'recorded_at'")));
  });

  it('rejects timestamps that are not ISO-8601 with an offset, or not real calendar dates', () => {
    for (const bad of ['2026-11-27', '2026-11-27T06:30:00', '2026-02-31T06:30:00Z', 1_795_000_000, null]) {
      const result = normalizePartnerPayload({ provider: 'fitpulse', payload: fitpulsePayload({ recorded_at: bad }) }, NOW);
      assert.match(reasonsOf(result)[0], /'recorded_at' must be an ISO-8601 timestamp/, `accepted ${String(bad)}`);
    }
  });
});

describe('stridesync', () => {
  it('yields distance (2 dp) and duration (1 dp) metrics', () => {
    const metrics = metricsOf(
      normalizePartnerPayload(
        {
          provider: 'stridesync',
          payload: stridesyncPayload(),
          mappings: [{ metric: 'run_distance_km', activityId: ACTIVITY_ID }],
        },
        NOW,
      ),
    );
    assert.equal(metrics.length, 2);
    const [distance, duration] = metrics;
    assert.equal(distance.metric, 'run_distance_km');
    assert.equal(distance.value, 5.24); // 5.237 km
    assert.equal(distance.unit, 'km');
    assert.equal(distance.threshold, 3);
    assert.equal(distance.meetsTarget, true);
    assert.equal(duration.metric, 'run_duration_min');
    assert.equal(duration.value, 30.9); // 1853 s = 30.883 min
    assert.equal(duration.unit, 'min');
    assert.equal(duration.occurredAt, '2026-11-27T05:30:53.000Z');
    assert.equal(duration.meetsTarget, null); // only the distance is mapped
  });

  it('rounds half up even when the binary representation is just below the midpoint', () => {
    const metrics = metricsOf(
      normalizePartnerPayload({ provider: 'stridesync', payload: stridesyncPayload({ distanceMeters: 1005 }) }, NOW),
    );
    assert.equal(metrics[0].value, 1.01);
  });

  it('falls back to startedAt + duration when endedAt is absent', () => {
    const { endedAt: _omitted, ...withoutEnd } = stridesyncPayload();
    const metrics = metricsOf(normalizePartnerPayload({ provider: 'stridesync', payload: withoutEnd }, NOW));
    assert.equal(metrics[0].occurredAt, '2026-11-27T05:30:53.000Z');
  });

  it('requires either endedAt or startedAt', () => {
    const { endedAt: _e, startedAt: _s, ...neither } = stridesyncPayload();
    const reasons = reasonsOf(normalizePartnerPayload({ provider: 'stridesync', payload: neither }, NOW));
    assert.match(reasons[0], /'endedAt' must be an ISO-8601 timestamp/);
  });

  it('enforces distance and duration ranges', () => {
    const accepts = (overrides: Record<string, unknown>) =>
      normalizePartnerPayload({ provider: 'stridesync', payload: stridesyncPayload(overrides) }, NOW).ok;
    assert.equal(accepts({ distanceMeters: 300_000 }), true);
    assert.equal(accepts({ distanceMeters: 300_001 }), false);
    assert.equal(accepts({ distanceMeters: -5 }), false);
    assert.equal(accepts({ durationSeconds: 86_400 }), true);
    assert.equal(accepts({ durationSeconds: 86_401 }), false);
  });
});

describe('zenmind', () => {
  it('converts epoch seconds to an ISO instant and maps meditation minutes', () => {
    const metrics = metricsOf(
      normalizePartnerPayload(
        {
          provider: 'zenmind',
          payload: zenmindPayload(),
          timezone: 'Asia/Kolkata',
          mappings: [{ metric: 'meditation_minutes', activityId: ACTIVITY_ID, threshold: 20 }],
        },
        NOW,
      ),
    );
    assert.deepEqual(metrics, [
      {
        metric: 'meditation_minutes',
        value: 15,
        unit: 'min',
        occurredAt: '2026-11-27T07:00:00.000Z',
        localDate: '2026-11-27',
        localMinute: 750, // 12:30 in Kolkata (UTC+5:30)
        dow: 5,
        activityId: ACTIVITY_ID,
        threshold: 20,
        meetsTarget: false,
      },
    ]);
  });

  it('rejects epoch milliseconds as a far-future timestamp and enforces the minutes range', () => {
    const millis = reasonsOf(
      normalizePartnerPayload({ provider: 'zenmind', payload: zenmindPayload({ finished_at: Date.parse('2026-11-27T07:00:00Z') }) }, NOW),
    );
    assert.match(millis[0], /'finished_at' is more than 10 minutes in the future/);
    assert.equal(normalizePartnerPayload({ provider: 'zenmind', payload: zenmindPayload({ minutes: 600 }) }, NOW).ok, true);
    assert.equal(normalizePartnerPayload({ provider: 'zenmind', payload: zenmindPayload({ minutes: 601 }) }, NOW).ok, false);
  });
});

describe('aquatrack', () => {
  it('normalizes the daily water total', () => {
    const metrics = metricsOf(normalizePartnerPayload({ provider: 'aquatrack', payload: aquatrackPayload() }, NOW));
    assert.equal(metrics.length, 1);
    assert.equal(metrics[0].metric, 'water_ml');
    assert.equal(metrics[0].value, 2300);
    assert.equal(metrics[0].unit, 'ml');
    assert.equal(metrics[0].threshold, 2000);
  });

  it('enforces the 0-20000 ml range and the event kind', () => {
    assert.equal(normalizePartnerPayload({ provider: 'aquatrack', payload: aquatrackPayload({ daily_total_ml: 20_000 }) }, NOW).ok, true);
    assert.equal(normalizePartnerPayload({ provider: 'aquatrack', payload: aquatrackPayload({ daily_total_ml: 20_001 }) }, NOW).ok, false);
    assert.equal(normalizePartnerPayload({ provider: 'aquatrack', payload: aquatrackPayload({ kind: 'refill' }) }, NOW).ok, false);
  });
});

describe('mapping and threshold', () => {
  it('leaves unmapped metrics without an activity and with meetsTarget null', () => {
    const [metric] = metricsOf(normalizePartnerPayload({ provider: 'fitpulse', payload: fitpulsePayload(), mappings: [] }, NOW));
    assert.equal(metric.meetsTarget, null);
    assert.equal('activityId' in metric, false);
    assert.equal(metric.threshold, 8000); // provider default stays informative
  });

  it('only matches the mapping of the same metric', () => {
    const [metric] = metricsOf(
      normalizePartnerPayload(
        { provider: 'fitpulse', payload: fitpulsePayload(), mappings: [{ metric: 'sleep_hours', activityId: ACTIVITY_ID }] },
        NOW,
      ),
    );
    assert.equal(metric.meetsTarget, null);
  });

  it('prefers the mapping threshold and falls back to the provider default', () => {
    const run = (threshold?: number, value = 10432) => {
      const [metric] = metricsOf(
        normalizePartnerPayload(
          {
            provider: 'fitpulse',
            payload: fitpulsePayload({ value }),
            mappings: [{ metric: 'steps', activityId: ACTIVITY_ID, ...(threshold === undefined ? {} : { threshold }) }],
          },
          NOW,
        ),
      );
      return metric;
    };
    assert.deepEqual([run().threshold, run().meetsTarget], [8000, true]);
    assert.deepEqual([run(12_000).threshold, run(12_000).meetsTarget], [12_000, false]);
    assert.equal(run(10_432).meetsTarget, true, 'value equal to the threshold counts as met');
    assert.equal(run(undefined, 7_999).meetsTarget, false);
  });
});

describe('timestamp window', () => {
  const at = (iso: string) => normalizePartnerPayload({ provider: 'fitpulse', payload: fitpulsePayload({ recorded_at: iso }) }, NOW);

  it('accepts up to 10 minutes in the future and rejects beyond', () => {
    assert.equal(MAX_FUTURE_MS, 600_000);
    assert.equal(at(minutesFromNow(9)).ok, true);
    assert.equal(at(minutesFromNow(10)).ok, true);
    assert.match(reasonsOf(at(minutesFromNow(11)))[0], /'recorded_at' is more than 10 minutes in the future/);
  });

  it('accepts events up to 30 days old and rejects older ones', () => {
    assert.equal(MAX_AGE_MS, 30 * 86_400_000);
    assert.equal(at(daysAgo(29)).ok, true);
    assert.equal(at(daysAgo(30)).ok, true);
    assert.match(reasonsOf(at(daysAgo(31)))[0], /'recorded_at' is older than 30 days/);
  });

  it('reports a window violation together with other violations', () => {
    const reasons = reasonsOf(
      normalizePartnerPayload({ provider: 'fitpulse', payload: fitpulsePayload({ recorded_at: daysAgo(45), value: 200_000 }) }, NOW),
    );
    assert.equal(reasons.length, 2);
  });
});

describe('time zones and envelopes', () => {
  it('falls back to UTC for missing or invalid time zones', () => {
    assert.equal(resolveTimeZone(undefined), 'UTC');
    assert.equal(resolveTimeZone(''), 'UTC');
    assert.equal(resolveTimeZone('Mars/Olympus_Mons'), 'UTC');
    assert.equal(resolveTimeZone('Europe/Berlin'), 'Europe/Berlin');

    const payload = fitpulsePayload({ recorded_at: '2026-11-26T23:30:00Z' });
    for (const timezone of [undefined, 'Not/AZone']) {
      const [metric] = metricsOf(normalizePartnerPayload({ provider: 'fitpulse', payload, ...(timezone ? { timezone } : {}) }, NOW));
      assert.equal(metric.localDate, '2026-11-26');
      assert.equal(metric.localMinute, 23 * 60 + 30);
    }
  });

  it('moves the local date across midnight for time zones ahead of UTC', () => {
    const [metric] = metricsOf(
      normalizePartnerPayload(
        { provider: 'fitpulse', payload: fitpulsePayload({ recorded_at: '2026-11-26T23:30:00Z' }), timezone: 'Asia/Kolkata' },
        NOW,
      ),
    );
    assert.equal(metric.localDate, '2026-11-27');
    assert.equal(metric.localMinute, 300);
    assert.equal(metric.dow, 5);
  });

  it('rejects unknown providers and non-object payloads', () => {
    assert.deepEqual(reasonsOf(normalizePartnerPayload({ provider: 'toString', payload: {} }, NOW)), ['unknown provider "toString"']);
    assert.deepEqual(reasonsOf(normalizePartnerPayload({ provider: 'fitpulse', payload: [1, 2] }, NOW)), ['payload must be a JSON object']);
    assert.deepEqual(reasonsOf(normalizePartnerPayload({ provider: 'fitpulse', payload: null }, NOW)), ['payload must be a JSON object']);
  });
});

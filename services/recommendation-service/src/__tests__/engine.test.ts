import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { RecommendationType, type ActivitySchedule } from '@habitloop/contracts';
import { currentMatches, fingerprint, recommend, stableJson, type Candidate } from '../engine/index.js';
import { circularDistance, densestWindow, describeDays, median, windowCenter } from '../engine/math.js';
import { ACTIVITY, at, lateMorningStats, makeActivity, makeStats } from './fixtures.js';

const byType = (candidates: Candidate[], type: RecommendationType): Candidate | undefined => candidates.find((c) => c.type === type);

describe('math helpers', () => {
  test('median handles odd and even sizes', () => {
    assert.equal(median([5]), 5);
    assert.equal(median([3, 1, 2]), 2);
    assert.equal(median([1, 2, 3, 10]), 2.5);
    assert.throws(() => median([]));
  });

  test('circularDistance wraps around midnight', () => {
    assert.equal(circularDistance(at('23:50'), at('00:10')), 20);
    assert.equal(circularDistance(at('06:00'), at('07:30')), 90);
    assert.equal(circularDistance(at('00:00'), at('12:00')), 720);
  });

  test('densestWindow picks the densest cluster and breaks ties by tightness', () => {
    const w = densestWindow([at('06:00'), at('06:30'), at('07:00'), at('12:00'), at('12:10')], 90);
    assert.equal(w?.start, at('06:00'), 'three completions within 90 minutes beat two');
    assert.equal(w?.offsets.length, 3);
    // 06:00 window: 06:00 07:15 07:30 (3, span 90); 07:15 window: 07:15 07:30 07:45 (3, span 30) -> tighter wins
    const tight = densestWindow([at('06:00'), at('07:15'), at('07:30'), at('07:45')], 90);
    assert.equal(tight?.start, at('07:15'));
    assert.equal(tight?.span, 30);
  });

  test('densestWindow wraps past midnight', () => {
    const w = densestWindow([at('23:30'), at('23:50'), at('00:15'), at('12:00')], 90);
    assert.ok(w);
    assert.equal(w.start, at('23:30'));
    assert.equal(w.offsets.length, 3);
    assert.equal(w.span, 45);
    assert.equal(windowCenter(w, 15), at('23:45'), 'median of 0/20/45 = 20 -> 23:50 -> rounded to 23:45');
  });

  test('describeDays lists weekdays Monday-first', () => {
    assert.equal(describeDays([1]), 'Monday');
    assert.equal(describeDays([5, 1]), 'Monday and Friday');
    assert.equal(describeDays([0, 3, 1]), 'Monday, Wednesday and Sunday');
  });
});

describe('fingerprint', () => {
  test('is independent of key and day order', () => {
    const a = fingerprint(ACTIVITY, 'DAYS', { frequency: 'WEEKLY', daysOfWeek: [6, 1, 3] });
    const b = fingerprint(ACTIVITY, 'DAYS', { daysOfWeek: [1, 3, 6], frequency: 'WEEKLY' });
    assert.equal(a, b);
    assert.equal(a, `${ACTIVITY}:DAYS:{"daysOfWeek":[1,3,6],"frequency":"WEEKLY"}`);
  });

  test('differs per type and per suggestion', () => {
    const t1 = fingerprint(ACTIVITY, 'TIMING', { preferredTime: '07:30' });
    assert.notEqual(t1, fingerprint(ACTIVITY, 'TIMING', { preferredTime: '07:45' }));
    assert.notEqual(t1, fingerprint(ACTIVITY, 'FREQUENCY', { preferredTime: '07:30' }));
    assert.equal(stableJson({ b: 1, a: [2, 1] }), '{"a":[2,1],"b":1}');
  });

  test('currentMatches compares only the listed fields', () => {
    const schedule: ActivitySchedule = { frequency: 'WEEKLY', daysOfWeek: [1, 3, 5], preferredTime: '06:00', timezone: 'UTC' };
    assert.equal(currentMatches({ preferredTime: '06:00' }, schedule), true);
    assert.equal(currentMatches({ preferredTime: '07:30' }, schedule), false);
    assert.equal(currentMatches({ frequency: 'WEEKLY', daysOfWeek: [5, 3, 1] }, schedule), true);
    assert.equal(currentMatches({ frequency: 'WEEKLY', daysOfWeek: [1, 3] }, schedule), false);
    assert.equal(currentMatches({}, schedule), true);
  });
});

describe('TIMING', () => {
  test('(a) scheduled 06:00 but completed around 07:30 -> suggests 07:30 with high confidence', () => {
    const activity = makeActivity({ schedule: { frequency: 'DAILY', preferredTime: '06:00' } });
    const out = recommend(lateMorningStats(), activity);
    const rec = byType(out, 'TIMING');
    assert.ok(rec, 'a TIMING candidate is expected');

    assert.equal(rec.title, 'Move "Morning Run" to 07:30');
    assert.deepEqual(rec.current, { preferredTime: '06:00' });
    assert.deepEqual(rec.suggested, { preferredTime: '07:30' });
    assert.ok(rec.confidence > 0.6 && rec.confidence <= 0.95, `confidence ${rec.confidence}`);
    // 0.35 + 0.4 * (10/12) + 0.25 * min(1, 16/14) = 0.9333
    assert.equal(rec.confidence, 0.93);
    // current = 12 / 16 = 0.75 ; expected = (12 + 4 * 0.8333 * 0.5) / 16 = 0.854
    assert.equal(rec.currentCompletionRate, 0.75);
    assert.equal(rec.expectedCompletionRate, 0.85);

    assert.equal(rec.evidence.sampleSize, 16);
    assert.equal(rec.evidence.doneCount, 12);
    assert.equal(rec.evidence.missedCount, 4);
    assert.equal(rec.evidence.windowStart, '07:15');
    assert.equal(rec.evidence.windowEnd, '07:45');
    assert.equal(rec.evidence.doneInWindow, 10);
    assert.equal(rec.evidence.missedAtCurrent, 4);
    assert.equal(rec.evidence.hourDone[7], 10);
    assert.equal(rec.evidence.hourMissed[6], 4);
    assert.equal(rec.evidence.dowRates, undefined, 'dowRates is only part of DAYS/FREQUENCY evidence');

    assert.match(rec.message, /10 of your 12 recent completions of "Morning Run" happened between 07:15 and 07:45/);
    assert.match(rec.message, /scheduled for 06:00/);
    assert.match(rec.message, /only 1 completion happened within 45 minutes of it/);
    assert.match(rec.message, /4 misses logged around then/);
    assert.match(rec.message, /Moving it to 07:30/);
    assert.match(rec.message, /from 75% to 85%/);
  });

  test('(b) completions clustered at the scheduled time -> no TIMING', () => {
    const minutes = [at('06:00'), at('06:05'), at('05:55'), at('06:10'), at('06:00'), at('06:15'), at('06:00'), at('05:50'), at('06:05'), at('06:00'), at('06:20'), at('06:00')];
    const out = recommend(makeStats({ doneMinutes: minutes, missedMinutes: [at('06:00'), at('06:00')] }), makeActivity());
    assert.equal(byType(out, 'TIMING'), undefined);
  });

  test('a shift below 45 minutes is not worth a recommendation', () => {
    // everything happens at ~06:30 while 06:00 is scheduled: 30 minutes off
    const minutes = Array.from({ length: 10 }, (_, i) => at('06:25') + (i % 3) * 5);
    const out = recommend(makeStats({ doneMinutes: minutes, missedMinutes: [at('06:00')] }), makeActivity());
    assert.equal(byType(out, 'TIMING'), undefined);
  });

  test('a shift of exactly 45 minutes qualifies when completions are not near the scheduled time', () => {
    // scheduled 06:00; completions at 06:46..06:50 (just outside +-45) -> median 06:48 -> rounded 06:45 (shift = 45)
    const minutes = [at('06:46'), at('06:47'), at('06:48'), at('06:49'), at('06:50'), at('06:48')];
    const out = recommend(makeStats({ doneMinutes: minutes, missedMinutes: [at('06:00'), at('06:00')] }), makeActivity());
    const rec = byType(out, 'TIMING');
    assert.ok(rec);
    assert.deepEqual(rec.suggested, { preferredTime: '06:45' });
  });

  test('no TIMING when completions are spread out (densest window holds < 60 %)', () => {
    const minutes = [at('06:00'), at('08:00'), at('10:00'), at('12:00'), at('14:00'), at('16:00'), at('18:00'), at('20:00')];
    const out = recommend(makeStats({ doneMinutes: minutes, missedMinutes: [at('06:00'), at('06:00')] }), makeActivity());
    assert.equal(byType(out, 'TIMING'), undefined);
  });

  test('no TIMING when more than 40 % of completions are within 45 minutes of the scheduled time', () => {
    // scheduled 06:00; the densest window (06:35-08:05) holds every completion and its median is ~07:30, but
    // some completions are still close to 06:00. 4 of 10 = 40 % is tolerated ...
    const late = [at('07:20'), at('07:25'), at('07:30'), at('07:35'), at('07:40'), at('07:45')];
    const near = [at('06:35'), at('06:40'), at('06:42'), at('06:44')];
    const missed = [at('06:00')];
    assert.ok(byType(recommend(makeStats({ doneMinutes: [...near, ...late], missedMinutes: missed }), makeActivity()), 'TIMING'));
    // ... 5 of 11 = 45 % is not: the current time still works for many occurrences
    const out = recommend(makeStats({ doneMinutes: [...near, at('06:38'), ...late], missedMinutes: missed }), makeActivity());
    assert.equal(byType(out, 'TIMING'), undefined);
  });

  test('(c) not enough data -> no recommendation at all', () => {
    assert.deepEqual(recommend(makeStats(), makeActivity()), []);
    // 3 logs only
    assert.deepEqual(recommend(makeStats({ doneMinutes: [at('07:30'), at('07:30')], missedMinutes: [at('06:00')] }), makeActivity()), []);
    // 4 logs but only 2 DONE
    assert.deepEqual(
      recommend(makeStats({ doneMinutes: [at('07:30'), at('07:35')], missedMinutes: [at('06:00'), at('06:00')] }), makeActivity()),
      [],
    );
    // 3 DONE but only 3 logs
    assert.deepEqual(recommend(makeStats({ doneMinutes: [at('07:30'), at('07:35'), at('07:40')] }), makeActivity()), []);
  });

  test('(c) the minimum of 4 logs and 3 DONE is enough', () => {
    const out = recommend(
      makeStats({ doneMinutes: [at('07:30'), at('07:35'), at('07:40')], missedMinutes: [at('06:00')] }),
      makeActivity(),
    );
    const rec = byType(out, 'TIMING');
    assert.ok(rec);
    // 0.35 + 0.4 * 1 + 0.25 * (4/14) = 0.8214
    assert.equal(rec.confidence, 0.82);
  });

  test('(g) completions around midnight form one window (wrap-around)', () => {
    const minutes = [at('23:30'), at('23:45'), at('00:05'), at('23:35'), at('23:50'), at('00:15'), at('23:40'), at('00:00'), at('23:55'), at('00:10'), at('08:00'), at('15:00')];
    const activity = makeActivity({ schedule: { frequency: 'DAILY', preferredTime: '22:00' } });
    const out = recommend(makeStats({ doneMinutes: minutes, missedMinutes: [at('22:00'), at('22:00'), at('22:00')] }), activity);
    const rec = byType(out, 'TIMING');
    assert.ok(rec, 'a window crossing midnight must be found');
    assert.equal(rec.evidence.windowStart, '23:30');
    assert.equal(rec.evidence.windowEnd, '00:15');
    assert.equal(rec.evidence.doneInWindow, 10);
    // offsets from 23:30: 0 5 10 15 20 25 30 35 40 45 -> median 22.5 -> 23:52.5 -> rounds to 00:00
    assert.deepEqual(rec.suggested, { preferredTime: '00:00' });
    assert.deepEqual(rec.current, { preferredTime: '22:00' });
    assert.match(rec.message, /between 23:30 and 00:15/);
  });

  test('(g) a scheduled time just after midnight is compared on the 24 h circle', () => {
    // scheduled 00:10, completions at 23:50 +- : they are only 20 minutes away -> no TIMING
    const minutes = [at('23:50'), at('23:55'), at('23:45'), at('23:50'), at('23:40'), at('23:55'), at('23:50')];
    const activity = makeActivity({ schedule: { frequency: 'DAILY', preferredTime: '00:10' } });
    assert.equal(byType(recommend(makeStats({ doneMinutes: minutes, missedMinutes: [at('00:10')] }), activity), 'TIMING'), undefined);
  });

  test('(g) rounds a suggestion that lands on 24:00 back to 00:00', () => {
    const minutes = [at('23:55'), at('00:05'), at('23:58'), at('00:02'), at('23:59'), at('00:01')];
    const activity = makeActivity({ schedule: { frequency: 'DAILY', preferredTime: '08:00' } });
    const rec = byType(recommend(makeStats({ doneMinutes: minutes, missedMinutes: [at('08:00')] }), activity), 'TIMING');
    assert.ok(rec);
    assert.deepEqual(rec.suggested, { preferredTime: '00:00' });
  });

  test('confidence is capped at 0.95 and expected at 0.95', () => {
    const minutes = Array.from({ length: 40 }, () => at('07:30'));
    const rec = byType(recommend(makeStats({ doneMinutes: minutes, missedMinutes: [at('06:00')] }), makeActivity()), 'TIMING');
    assert.ok(rec);
    // 0.35 + 0.4 + 0.25 = 1.0 -> capped
    assert.equal(rec.confidence, 0.95);
    assert.ok((rec.expectedCompletionRate ?? 0) <= 0.95);
  });

  test('WEEKLY activities get TIMING recommendations too', () => {
    const activity = makeActivity({ schedule: { frequency: 'WEEKLY', daysOfWeek: [1, 3, 5], preferredTime: '06:00' } });
    assert.ok(byType(recommend(lateMorningStats(), activity), 'TIMING'));
  });

  test('thresholds can be tuned through opts', () => {
    const strict = recommend(lateMorningStats(), makeActivity(), { timingMinWindowShare: 0.95 });
    assert.equal(byType(strict, 'TIMING'), undefined);
  });
});

describe('FREQUENCY - DAILY -> WEEKLY', () => {
  // weekday success: Sat 4/0, Mon 3/1, Wed 3/1, Fri 2/2, Tue 1/3, Sun 1/3, Thu 0/4
  const dow = { 0: [1, 3], 1: [3, 1], 2: [1, 3], 3: [3, 1], 4: [0, 4], 5: [2, 2], 6: [4, 0] } as Record<number, [number, number]>;

  test('(d) 4 of 14 done in the last 14 days -> 3 strongest weekdays', () => {
    const rec = byType(recommend(makeStats({ dow, last14Done: 4, last14Missed: 10 }), makeActivity()), 'FREQUENCY');
    assert.ok(rec);
    // K = clamp(round(7 * 4/14) + 1, 3, 5) = 3 -> Saturday (.83), Monday and Wednesday (.67)
    assert.deepEqual(rec.suggested, { frequency: 'WEEKLY', daysOfWeek: [1, 3, 6] });
    assert.deepEqual(rec.current, { frequency: 'DAILY', daysOfWeek: [0, 1, 2, 3, 4, 5, 6] });
    assert.equal(rec.title, 'Make "Morning Run" a 3-day-a-week habit');
    assert.match(rec.message, /on 4 of the last 14 logged days \(29%\)/);
    assert.match(rec.message, /Monday, Wednesday and Saturday/);
    assert.equal(rec.currentCompletionRate, 0.29);
    // chosen days: 10 done / 2 missed -> Laplace 11/14 = 0.79
    assert.equal(rec.expectedCompletionRate, 0.79);
    // 0.40 + 0.30 * ((0.5 - 0.2857)/0.5) + 0.25 * 1 = 0.7786
    assert.equal(rec.confidence, 0.78);
    assert.deepEqual(rec.evidence.dowRates, [0.25, 0.75, 0.25, 0.75, 0, 0.5, 1]);
    assert.equal(rec.evidence.sampleSize, 28);
  });

  test('K grows with the recent rate: round(7 * rate14) + 1', () => {
    // 6/14 = 0.4286 -> round(3.0) + 1 = 4
    const four = byType(recommend(makeStats({ dow, last14Done: 6, last14Missed: 8 }), makeActivity()), 'FREQUENCY');
    assert.equal(four?.suggested.daysOfWeek?.length, 4);
    assert.deepEqual(four?.suggested.daysOfWeek, [1, 3, 5, 6]);
    // 1/14 -> round(0.5) + 1 = 2 -> clamped up to 3
    const three = byType(recommend(makeStats({ dow, last14Done: 1, last14Missed: 13 }), makeActivity()), 'FREQUENCY');
    assert.equal(three?.suggested.daysOfWeek?.length, 3);
  });

  test('K is clamped to at most 5 (with a relaxed threshold)', () => {
    const rec = byType(
      recommend(makeStats({ dow, last14Done: 9, last14Missed: 5 }), makeActivity(), { dailyMaxRate14: 0.8 }),
      'FREQUENCY',
    );
    // rate14 = 0.643 -> round(4.5) + 1 = 6 -> clamp 5
    assert.equal(rec?.suggested.daysOfWeek?.length, 5);
  });

  test('needs at least 7 logs in the last 14 days', () => {
    assert.equal(byType(recommend(makeStats({ dow, last14Done: 1, last14Missed: 5 }), makeActivity()), 'FREQUENCY'), undefined);
    assert.ok(byType(recommend(makeStats({ dow, last14Done: 1, last14Missed: 6 }), makeActivity()), 'FREQUENCY'));
  });

  test('a recent rate of 50 % or more is fine for a daily habit', () => {
    assert.equal(byType(recommend(makeStats({ dow, last14Done: 7, last14Missed: 7 }), makeActivity()), 'FREQUENCY'), undefined);
    assert.equal(byType(recommend(makeStats({ dow, last14Done: 12, last14Missed: 2 }), makeActivity()), 'FREQUENCY'), undefined);
  });

  test('ties between weekdays are broken Monday-first', () => {
    // no weekday data at all: every day scores 0.5 -> Monday, Tuesday, Wednesday
    const rec = byType(recommend(makeStats({ doneCount: 5, missedCount: 20, last14Done: 3, last14Missed: 11 }), makeActivity()), 'FREQUENCY');
    assert.deepEqual(rec?.suggested.daysOfWeek, [1, 2, 3]);
  });

  test('a WEEKLY schedule covering all 7 days counts as DAILY', () => {
    const activity = makeActivity({ schedule: { frequency: 'WEEKLY', daysOfWeek: [0, 1, 2, 3, 4, 5, 6] } });
    assert.ok(byType(recommend(makeStats({ dow, last14Done: 4, last14Missed: 10 }), activity), 'FREQUENCY'));
  });

  test('TIMING and FREQUENCY can both be proposed (one per type, TIMING first)', () => {
    const stats = lateMorningStats({ dow, last14Done: 4, last14Missed: 10 });
    const out = recommend(stats, makeActivity());
    assert.deepEqual(out.map((c) => c.type), ['TIMING', 'FREQUENCY']);
  });
});

describe('FREQUENCY - WEEKLY level up', () => {
  const weekly = () => makeActivity({ schedule: { frequency: 'WEEKLY', daysOfWeek: [1, 3, 5] } });
  // Mon 3/0, Wed 3/0, Fri 3/1, Sat 2/0 (an integration logged two runs) -> 11 done, 1 missed over 12 logs
  const dow = { 1: [3, 0], 3: [3, 0], 5: [3, 1], 6: [2, 0] } as Record<number, [number, number]>;

  test('(e) Mon/Wed/Fri at 92 % over 12 logs -> add the best unscheduled day', () => {
    const rec = byType(recommend(makeStats({ dow }), weekly()), 'FREQUENCY');
    assert.ok(rec);
    assert.deepEqual(rec.current, { frequency: 'WEEKLY', daysOfWeek: [1, 3, 5] });
    assert.deepEqual(rec.suggested, { frequency: 'WEEKLY', daysOfWeek: [1, 3, 5, 6] });
    assert.equal(rec.title, 'Level up "Morning Run": add Saturday');
    assert.match(rec.message, /92% of 12 scheduled sessions .* on Monday, Wednesday and Friday/);
    assert.match(rec.message, /Saturday is your strongest unscheduled day \(2 of 2 logs completed\)/);
    assert.equal(rec.currentCompletionRate, 0.92);
    assert.equal(rec.expectedCompletionRate, null);
    // 0.35 + 0.35 * ((0.9167 - 0.85)/0.15) + 0.25 * (12/20) = 0.655
    assert.equal(rec.confidence, 0.66);
    assert.ok(rec.confidence > 0 && rec.confidence <= 0.9);
    assert.equal(rec.evidence.dowRates?.[6], 1);
    assert.equal(rec.evidence.dowRates?.[2], null);
  });

  test('(e) 95 % over 20 logs also levels up', () => {
    const d = { 1: [7, 0], 3: [6, 1], 5: [6, 0] } as Record<number, [number, number]>;
    const rec = byType(recommend(makeStats({ dow: d }), weekly()), 'FREQUENCY');
    assert.ok(rec);
    // no history on the unscheduled days -> Monday-first tie-break picks Tuesday
    assert.deepEqual(rec.suggested.daysOfWeek, [1, 2, 3, 5]);
    assert.match(rec.message, /Tuesday is a fresh day/);
    assert.equal(rec.currentCompletionRate, 0.95);
  });

  test('needs >= 8 logs and a rate >= 85 %', () => {
    const d = (done: number, missed: number): Record<number, [number, number]> => ({ 1: [done, missed] });
    assert.equal(byType(recommend(makeStats({ dow: d(7, 0) }), weekly()), 'FREQUENCY'), undefined, '7 logs');
    assert.ok(byType(recommend(makeStats({ dow: d(7, 1) }), weekly()), 'FREQUENCY'), '8 logs, 87.5 %');
    assert.equal(byType(recommend(makeStats({ dow: d(21, 4) }), weekly()), 'FREQUENCY'), undefined, '84 %');
    assert.ok(byType(recommend(makeStats({ dow: d(17, 3) }), weekly()), 'FREQUENCY'), 'exactly 85 %');
  });

  test('adding the last missing day turns the schedule into DAILY', () => {
    const activity = makeActivity({ schedule: { frequency: 'WEEKLY', daysOfWeek: [1, 2, 3, 4, 5, 6] } });
    const rec = byType(recommend(makeStats({ dow: { 1: [10, 0], 0: [1, 0] } }), activity), 'FREQUENCY');
    assert.ok(rec);
    assert.deepEqual(rec.suggested, { frequency: 'DAILY', daysOfWeek: [0, 1, 2, 3, 4, 5, 6] });
  });

  test('never proposes a level up for DAILY schedules or low performers', () => {
    assert.equal(byType(recommend(makeStats({ dow: { 1: [20, 0] } }), makeActivity()), 'FREQUENCY'), undefined);
  });
});

describe('DAYS', () => {
  const weekly = () => makeActivity({ schedule: { frequency: 'WEEKLY', daysOfWeek: [1, 3, 5] } });

  test('(f) Fridays missed 4 of 4 -> swapped for the best unscheduled weekday', () => {
    // Mon 4/0, Wed 3/1, Fri 0/4, Sat 5/0 -> Saturday smoothed 6/7
    const dow = { 1: [4, 0], 3: [3, 1], 5: [0, 4], 6: [5, 0] } as Record<number, [number, number]>;
    const out = recommend(makeStats({ dow }), weekly());
    const rec = byType(out, 'DAYS');
    assert.ok(rec);
    assert.deepEqual(rec.current, { frequency: 'WEEKLY', daysOfWeek: [1, 3, 5] });
    assert.deepEqual(rec.suggested, { frequency: 'WEEKLY', daysOfWeek: [1, 3, 6] });
    assert.equal(rec.title, 'Swap Friday for Saturday on "Morning Run"');
    assert.match(rec.message, /You missed 4 of your 4 scheduled Fridays \(100%\)/);
    assert.match(rec.message, /Saturday has a better track record \(5 of 5 completed\)/);
    assert.match(rec.message, /Monday, Wednesday and Saturday/);
    // done 12, missed 5 -> logs 17 ; expected = (12 - 0 + 4 * 0.857) / 17 = 0.91
    assert.equal(rec.currentCompletionRate, 0.71);
    assert.equal(rec.expectedCompletionRate, 0.91);
    // 0.30 + 0.35 * 1 + 0.20 * (4/6) + 0.10 * 0.857 = 0.869
    assert.equal(rec.confidence, 0.87);
    assert.ok(rec.confidence <= 0.9);
    assert.deepEqual(rec.evidence.dowRates, [null, 1, null, 0.75, null, 0, 1]);
    assert.equal(byType(out, 'FREQUENCY'), undefined, 'a 71 % rate does not level up');
  });

  test('(f) without evidence elsewhere the swap prefers the weekday closest to the weak one', () => {
    const dow = { 1: [4, 0], 3: [3, 1], 5: [0, 4] } as Record<number, [number, number]>;
    const rec = byType(recommend(makeStats({ dow }), weekly()), 'DAYS');
    // Thursday (4) and Saturday (6) are both one day from Friday -> Monday-first order picks Thursday
    assert.deepEqual(rec?.suggested.daysOfWeek, [1, 3, 4]);
    assert.match(rec?.message ?? '', /no history on Thursday yet/);
  });

  test('(f) the weak weekday is dropped when no unscheduled weekday looks better', () => {
    // Every unscheduled day is a proven failure: Tue/Thu/Sat/Sun 0 of 3
    const dow = { 1: [4, 0], 3: [3, 1], 5: [0, 4], 2: [0, 3], 4: [0, 3], 6: [0, 3], 0: [0, 3] } as Record<number, [number, number]>;
    const rec = byType(recommend(makeStats({ dow }), weekly()), 'DAYS');
    assert.ok(rec);
    assert.deepEqual(rec.suggested, { frequency: 'WEEKLY', daysOfWeek: [1, 3] });
    assert.equal(rec.title, 'Drop Friday from "Morning Run"');
    assert.match(rec.message, /None of the unscheduled days looks any better/);
    // dropping Friday: (done 7) / (logs 24 - 4 = 20) = 0.35 vs current 7/24 = 0.29
    assert.equal(rec.currentCompletionRate, 0.29);
    assert.equal(rec.expectedCompletionRate, 0.35);
  });

  test('(f) a schedule is never emptied: a single weak weekday with no replacement yields nothing', () => {
    const activity = makeActivity({ schedule: { frequency: 'WEEKLY', daysOfWeek: [5] } });
    const dow = { 5: [0, 4], 1: [0, 3], 2: [0, 3], 3: [0, 3], 4: [0, 3], 6: [0, 3], 0: [0, 3] } as Record<number, [number, number]>;
    assert.equal(byType(recommend(makeStats({ dow }), activity), 'DAYS'), undefined);
    // but a single weak weekday WITH a replacement is swapped
    const swap = byType(recommend(makeStats({ dow: { 5: [0, 4] } }), activity), 'DAYS');
    assert.deepEqual(swap?.suggested.daysOfWeek, [4]);
  });

  test('weekday thresholds: >= 3 samples and >= 70 % misses', () => {
    const rec = (friday: [number, number]) => byType(recommend(makeStats({ dow: { 1: [5, 0], 3: [5, 0], 5: friday } }), weekly()), 'DAYS');
    assert.equal(rec([0, 2]), undefined, 'only 2 samples');
    assert.equal(rec([2, 2]), undefined, '50 % misses');
    assert.equal(rec([2, 3]), undefined, '60 % misses');
    assert.ok(rec([3, 7]), 'exactly 70 % misses over 10 samples');
    assert.ok(rec([0, 3]), 'exactly 3 samples, all missed');
  });

  test('the worst weekday is handled first, one change at a time', () => {
    // Monday 0/3 (100 %) and Friday 1/4 (80 %) are both weak -> Monday goes first
    const dow = { 1: [0, 3], 3: [6, 0], 5: [1, 4], 6: [4, 0] } as Record<number, [number, number]>;
    const rec = byType(recommend(makeStats({ dow }), weekly()), 'DAYS');
    assert.ok(rec);
    assert.match(rec.title, /^Swap Monday for Saturday/);
    assert.deepEqual(rec.suggested.daysOfWeek, [3, 5, 6]);
  });

  test('DAILY schedules never get a DAYS recommendation', () => {
    const dow = { 5: [0, 6] } as Record<number, [number, number]>;
    assert.equal(byType(recommend(makeStats({ dow }), makeActivity()), 'DAYS'), undefined);
  });

  test('only a WEEKLY activity gets a DAYS recommendation even when stats carry an older schedule', () => {
    // the activity-service schedule wins over the (possibly lagging) schedule inside the stats
    const staleStats = makeStats({ dow: { 1: [5, 0], 3: [5, 0], 5: [0, 4] }, schedule: null });
    assert.ok(byType(recommend(staleStats, weekly()), 'DAYS'));
  });
});

describe('engine contract', () => {
  test('returns at most one candidate per type and every candidate is internally consistent', () => {
    const stats = lateMorningStats({ dow: { 0: [1, 3], 1: [3, 1], 2: [1, 3], 3: [3, 1], 4: [0, 4], 5: [2, 2], 6: [4, 0] }, last14Done: 4, last14Missed: 10 });
    const out = recommend(stats, makeActivity());
    assert.equal(new Set(out.map((c) => c.type)).size, out.length);
    for (const c of out) {
      assert.ok(c.title.length > 0 && c.message.length > 0);
      assert.ok(c.confidence >= 0 && c.confidence <= 0.95);
      assert.equal(c.confidence, Math.round(c.confidence * 100) / 100, 'rounded to 2 decimals');
      if (c.expectedCompletionRate !== null) assert.ok(c.expectedCompletionRate >= 0 && c.expectedCompletionRate <= 0.95);
      assert.ok(Object.keys(c.suggested).length > 0);
      assert.deepEqual(Object.keys(c.current).sort(), Object.keys(c.suggested).sort(), 'current and suggested describe the same fields');
      assert.equal(c.evidence.hourDone.length, 24);
      assert.equal(c.evidence.dowDone.length, 7);
    }
  });

  test('tolerates malformed or short histograms from upstream', () => {
    const stats = makeStats({ doneMinutes: [at('07:30'), at('07:30'), at('07:30')], missedMinutes: [at('06:00')] });
    stats.hourDone = [1, 2];
    stats.dowMissed = [];
    const out = recommend(stats, makeActivity());
    assert.ok(byType(out, 'TIMING'));
    assert.equal(out[0].evidence.hourDone.length, 24);
    assert.equal(out[0].evidence.dowMissed.length, 7);
  });

  test('engine does not mutate its inputs', () => {
    const stats = lateMorningStats();
    const activity = makeActivity();
    const before = JSON.stringify([stats, activity]);
    recommend(stats, activity);
    assert.equal(JSON.stringify([stats, activity]), before);
  });
});

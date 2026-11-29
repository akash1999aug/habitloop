import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  addDays,
  dateRange,
  daysBetween,
  dowOf,
  isValidDate,
  isValidTimeZone,
  isoWeek,
  localParts,
  minutesToTime,
  roundMinutes,
  timeToMinutes,
  zonedTimeToUtc,
} from '../time.js';

test('localParts converts an instant into local calendar parts', () => {
  const p = localParts('2026-11-29T02:15:00Z', 'Asia/Kolkata'); // +05:30
  assert.equal(p.date, '2026-11-29');
  assert.equal(p.hour, 7);
  assert.equal(p.minute, 45);
  assert.equal(p.minuteOfDay, 465);
  assert.equal(p.dow, 0); // Sunday
});

test('localParts crosses the date line correctly', () => {
  const p = localParts('2026-11-29T23:30:00Z', 'Asia/Tokyo'); // +09:00 -> next day 08:30
  assert.equal(p.date, '2026-11-30');
  assert.equal(p.hour, 8);
  assert.equal(p.dow, 1);
});

test('zonedTimeToUtc is the inverse of localParts, including DST zones', () => {
  const d = zonedTimeToUtc('2026-11-29', '07:30', 'Asia/Kolkata');
  assert.equal(d.toISOString(), '2026-11-29T02:00:00.000Z');
  const ny = zonedTimeToUtc('2026-07-04', '09:00', 'America/New_York'); // EDT -04:00
  assert.equal(ny.toISOString(), '2026-07-04T13:00:00.000Z');
  const nyWinter = zonedTimeToUtc('2026-12-01', '09:00', 'America/New_York'); // EST -05:00
  assert.equal(nyWinter.toISOString(), '2026-12-01T14:00:00.000Z');
  const back = localParts(nyWinter, 'America/New_York');
  assert.equal(back.date, '2026-12-01');
  assert.equal(back.hour, 9);
});

test('date helpers', () => {
  assert.equal(addDays('2026-02-28', 1), '2026-03-01');
  assert.equal(addDays('2026-01-01', -1), '2025-12-31');
  assert.equal(daysBetween('2026-11-01', '2026-11-29'), 28);
  assert.deepEqual(dateRange('2026-11-27', '2026-11-29'), ['2026-11-27', '2026-11-28', '2026-11-29']);
  assert.equal(dowOf('2026-11-29'), 0);
  assert.equal(isoWeek('2026-11-29'), '2026-W48');
  assert.equal(isoWeek('2027-01-01'), '2026-W53');
  assert.equal(isValidDate('2026-02-30'), false);
  assert.equal(isValidDate('2026-02-28'), true);
});

test('time helpers', () => {
  assert.equal(timeToMinutes('07:30'), 450);
  assert.equal(minutesToTime(450), '07:30');
  assert.equal(minutesToTime(1440 + 15), '00:15');
  assert.equal(roundMinutes(457), 450);
  assert.equal(roundMinutes(458), 465);
  assert.throws(() => timeToMinutes('7:30'));
  assert.equal(isValidTimeZone('Europe/Berlin'), true);
  assert.equal(isValidTimeZone('Mars/Olympus'), false);
});

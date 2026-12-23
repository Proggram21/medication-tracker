'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const calc = require('../src/core/calc.js');

function med(overrides = {}) {
  const base = {
    id: 'm1',
    name: 'Test med',
    startAmount: 30,
    count: { amount: 10, date: '2026-03-01' },
    counts: [],
    schedule: { type: 'daily', dosesPerDay: 1, pillsPerDose: 1 },
    refill: { mode: 'days', value: 5 },
    events: {}
  };
  return Object.assign(base, overrides);
}

function range(med, start, end, today) {
  return calc.computeDays(med, start, end, today).days;
}

function lefts(med, start, end, today) {
  const days = range(med, start, end, today);
  const out = {};
  for (const d of Object.keys(days)) out[d] = days[d].left;
  return out;
}

// ---------- date helpers ----------

test('date helpers: add, diff, weekday, months', () => {
  assert.equal(calc.addDays('2026-12-31', 1), '2027-01-01');
  assert.equal(calc.addDays('2026-03-01', -1), '2026-02-28');
  assert.equal(calc.addDays('2028-02-28', 1), '2028-02-29');
  assert.equal(calc.addDays('2026-03-07', 1), '2026-03-08'); // spans US DST start
  assert.equal(calc.diffDays('2026-03-08', '2026-03-07'), 1);
  assert.equal(calc.weekday('2026-03-01'), 0); // Sunday
  assert.equal(calc.weekday('2026-03-02'), 1); // Monday
  assert.equal(calc.weekday('2026-03-07'), 6); // Saturday
  assert.equal(calc.addMonths('2026-12', 1), '2027-01');
  assert.equal(calc.addMonths('2026-01', -1), '2025-12');
  assert.equal(calc.daysInMonth('2028-02'), 29);
  assert.equal(calc.daysInMonth('2026-02'), 28);
  assert.equal(calc.isDateStr('2026-02-29'), false);
  assert.equal(calc.isDateStr('2028-02-29'), true);
  assert.equal(calc.isDateStr('2026-13-01'), false);
  assert.equal(calc.isDateStr(''), false);
});

test('monthSlots: calendar grid padding', () => {
  // 2026-02 starts on Sunday and has 28 days: exactly 4 rows.
  assert.equal(calc.monthSlots('2026-02').length, 28);
  assert.equal(calc.monthSlots('2026-02')[0], '2026-02-01');

  // 2026-03 starts on Sunday and has 31 days: 5 rows.
  const march = calc.monthSlots('2026-03');
  assert.equal(march.length, 35);
  assert.equal(march[30], '2026-03-31');
  assert.equal(march[34], null);

  // 2026-09 starts on Tuesday: 2 padding cells first, 35 cells in total.
  const sept = calc.monthSlots('2026-09');
  assert.equal(sept.length, 35);
  assert.deepEqual(sept.slice(0, 3), [null, null, '2026-09-01']);
  assert.equal(sept.filter(Boolean).length, 30);
});

// ---------- daily schedule ----------

test('daily schedule: pills left each day, run-out date, threshold by count', () => {
  const m = med({
    count: { amount: 10, date: '2026-03-01' },
    schedule: { type: 'daily', dosesPerDay: 2, pillsPerDose: 1 },
    refill: { mode: 'count', value: 3 }
  });
  const res = calc.computeDays(m, '2026-02-28', '2026-03-06', '2026-03-01');
  const d = res.days;

  // Before the count date: no bottle numbers, but the schedule is shown.
  assert.equal(d['2026-02-28'].beforeCount, true);
  assert.equal(d['2026-02-28'].left, null);
  assert.equal(d['2026-02-28'].doses, 2);
  assert.equal(d['2026-02-28'].pillsPlanned, 2);

  assert.deepEqual(
    ['2026-03-01', '2026-03-02', '2026-03-03', '2026-03-04', '2026-03-05', '2026-03-06'].map((k) => d[k].left),
    [8, 6, 4, 2, 0, 0]
  );
  assert.equal(d['2026-03-01'].pillsTaken, 2);
  assert.equal(d['2026-03-01'].doses, 2);
  assert.equal(d['2026-03-01'].assumed, true);
  assert.equal(d['2026-03-01'].isToday, true);
  assert.equal(d['2026-03-02'].isFuture, true);

  // Low when left <= 3 pills (count mode), empty from 03-05 on.
  assert.deepEqual(
    ['2026-03-01', '2026-03-02', '2026-03-03', '2026-03-04', '2026-03-05', '2026-03-06'].map((k) => d[k].low),
    [false, false, false, true, true, true]
  );
  assert.deepEqual(
    ['2026-03-03', '2026-03-04', '2026-03-05', '2026-03-06'].map((k) => d[k].empty),
    [false, false, true, true]
  );

  assert.equal(res.runOutDate, '2026-03-05');
  assert.equal(d['2026-03-05'].runOut, true);
  assert.equal(d['2026-03-04'].runOut, false);
});

test('daily schedule: multiple doses with multiple pills per dose', () => {
  const m = med({
    count: { amount: 21, date: '2026-04-01' },
    schedule: { type: 'daily', dosesPerDay: 3, pillsPerDose: 2 }
  });
  const days = range(m, '2026-04-01', '2026-04-04', '2026-04-01');
  assert.equal(days['2026-04-01'].doses, 3);
  assert.equal(days['2026-04-01'].pillsPlanned, 6);
  assert.equal(days['2026-04-01'].left, 15);
  assert.equal(days['2026-04-02'].left, 9);
  assert.equal(days['2026-04-03'].left, 3);
  assert.equal(days['2026-04-04'].left, 0); // 3 - 6 would be -3, clamped to 0
  assert.equal(calc.findRunOutDate(m), '2026-04-04');
});

// ---------- weekly schedule ----------

test('weekly schedule: only selected weekdays use pills', () => {
  // 2026-03-02 is a Monday.
  const m = med({
    count: { amount: 6, date: '2026-03-02' },
    schedule: { type: 'weekly', days: [1, 3, 5], pillsPerDose: 2 },
    refill: { mode: 'days', value: 3 }
  });
  const days = range(m, '2026-03-02', '2026-03-09', '2026-03-02');

  const expectedLeft = {
    '2026-03-02': 4, '2026-03-03': 4, '2026-03-04': 2, '2026-03-05': 2,
    '2026-03-06': 0, '2026-03-07': 0, '2026-03-08': 0, '2026-03-09': 0
  };
  for (const [date, left] of Object.entries(expectedLeft)) {
    assert.equal(days[date].left, left, `left on ${date}`);
  }

  // Doses only on Mon/Wed/Fri; 2 pills each.
  assert.equal(days['2026-03-02'].doses, 1);
  assert.equal(days['2026-03-02'].pillsPlanned, 2);
  assert.equal(days['2026-03-03'].doses, 0);
  assert.equal(days['2026-03-03'].pillsPlanned, 0);
  assert.equal(days['2026-03-03'].pillsTaken, 0);
  assert.equal(days['2026-03-04'].doses, 1);
  assert.equal(days['2026-03-05'].doses, 0);
  assert.equal(days['2026-03-06'].doses, 1);
  assert.equal(days['2026-03-07'].doses, 0);
  assert.equal(days['2026-03-08'].doses, 0);

  assert.equal(calc.findRunOutDate(m), '2026-03-06');

  // Days-of-supply threshold (3 days): run-out is 4 days after Mon 03-02 -> not low.
  // Wed 03-04: run-out is 2 days later -> low. Fri 03-06: empty -> low.
  assert.equal(days['2026-03-02'].daysOfSupply, 4);
  assert.equal(days['2026-03-02'].low, false);
  assert.equal(days['2026-03-04'].daysOfSupply, 2);
  assert.equal(days['2026-03-04'].low, true);
  assert.equal(days['2026-03-05'].low, true); // carries the same supply forward
  assert.equal(days['2026-03-06'].low, true);
  assert.equal(days['2026-03-06'].empty, true);
});

test('weekly schedule: skip a future dose', () => {
  const m = med({
    count: { amount: 6, date: '2026-03-02' },
    schedule: { type: 'weekly', days: [1, 3, 5], pillsPerDose: 2 },
    events: { '2026-03-04': 'missed' }
  });
  const days = range(m, '2026-03-02', '2026-03-10', '2026-03-02');
  assert.equal(days['2026-03-04'].left, 4); // skipped Wed: 4 pills stay
  assert.equal(days['2026-03-04'].pillsTaken, 0);
  assert.equal(days['2026-03-06'].left, 2);
  assert.equal(days['2026-03-09'].left, 0); // next Monday
  assert.equal(calc.findRunOutDate(m), '2026-03-09');
});

// ---------- interval schedule ----------

test('interval schedule: every 3 days, pills only on dose days', () => {
  const m = med({
    count: { amount: 5, date: '2026-04-01' },
    schedule: { type: 'interval', everyNDays: 3, pillsPerDose: 1, anchorDate: '2026-04-01' },
    refill: { mode: 'count', value: 2 }
  });
  const days = range(m, '2026-03-30', '2026-04-14', '2026-04-01');

  // 03-30 / 03-31 are before the count date.
  assert.equal(days['2026-03-31'].beforeCount, true);
  assert.equal(days['2026-03-31'].doses, 0);

  const doseDays = Object.values(days).filter((d) => d.doses > 0).map((d) => d.date);
  assert.deepEqual(doseDays, ['2026-04-01', '2026-04-04', '2026-04-07', '2026-04-10', '2026-04-13']);

  assert.equal(days['2026-04-01'].left, 4);
  assert.equal(days['2026-04-02'].left, 4);
  assert.equal(days['2026-04-03'].left, 4);
  assert.equal(days['2026-04-04'].left, 3);
  assert.equal(days['2026-04-07'].left, 2);
  assert.equal(days['2026-04-08'].left, 2);
  assert.equal(days['2026-04-10'].left, 1);
  assert.equal(days['2026-04-12'].left, 1);
  assert.equal(days['2026-04-13'].left, 0);
  assert.equal(days['2026-04-13'].empty, true);
  assert.equal(days['2026-04-14'].left, 0);
  assert.equal(calc.findRunOutDate(m), '2026-04-13');

  // Threshold by count (2 pills): low from 04-07 on.
  assert.equal(days['2026-04-06'].low, false);
  assert.equal(days['2026-04-07'].low, true);
  assert.equal(days['2026-04-14'].low, true);
});

test('interval schedule: phase continues from its anchor date', () => {
  // Anchor is 2026-03-31 (a dose day before the new count date of 04-02).
  const m = med({
    count: { amount: 4, date: '2026-04-02' },
    schedule: { type: 'interval', everyNDays: 2, pillsPerDose: 1, anchorDate: '2026-03-31' }
  });
  const days = range(m, '2026-03-30', '2026-04-07', '2026-04-02');
  const doseDays = Object.values(days).filter((d) => d.doses > 0).map((d) => d.date);
  assert.deepEqual(doseDays, ['2026-03-31', '2026-04-02', '2026-04-04', '2026-04-06']);
  // 03-31 is before the count date: dose shown, no bottle number.
  assert.equal(days['2026-03-31'].beforeCount, true);
  assert.equal(days['2026-03-31'].left, null);
  // Count starts on 04-02, which is a dose day.
  assert.equal(days['2026-04-02'].left, 3);
  assert.equal(days['2026-04-03'].left, 3);
  assert.equal(days['2026-04-04'].left, 2);
  assert.equal(days['2026-04-06'].left, 1);
  assert.equal(calc.findRunOutDate(m), '2026-04-08');
});

// ---------- marks: taken / missed ----------

test('past missed dose keeps its pills and moves the run-out date', () => {
  const base = med({
    count: { amount: 10, date: '2026-05-01' },
    schedule: { type: 'daily', dosesPerDay: 1, pillsPerDose: 1 }
  });
  // Today is 2026-05-05; 05-03 was missed.
  const m = calc.withStatus(base, '2026-05-03', 'missed');
  const days = range(m, '2026-05-01', '2026-05-12', '2026-05-05');

  assert.equal(days['2026-05-02'].left, 8);
  assert.equal(days['2026-05-03'].status, 'missed');
  assert.equal(days['2026-05-03'].pillsTaken, 0);
  assert.equal(days['2026-05-03'].left, 8);
  assert.equal(days['2026-05-03'].assumed, false);
  assert.equal(days['2026-05-04'].left, 7);
  assert.equal(days['2026-05-05'].left, 6);
  assert.equal(days['2026-05-05'].isToday, true);
  assert.equal(days['2026-05-06'].left, 5);
  assert.equal(days['2026-05-11'].left, 0);
  assert.equal(calc.findRunOutDate(m), '2026-05-11');
  assert.equal(calc.findRunOutDate(base), '2026-05-10');

  const s = calc.summarize(m, '2026-05-05');
  assert.equal(s.pillsLeft, 6);
  assert.equal(s.runOutDate, '2026-05-11');
  assert.equal(s.daysOfSupply, 6);
  assert.equal(s.empty, false);
  // Average: bottle is 5 days old, so the window is 05-01..05-07.
  // 05-01, 02, 04, 05, 06, 07 use 1 pill; 05-03 was missed -> 6 / 7 = 0.857.
  assert.equal(s.averagePerDay, 0.9);
});

test('marking taken is the same as the schedule assumption; clearing restores it', () => {
  const base = med({ count: { amount: 10, date: '2026-05-01' } });
  const taken = calc.withStatus(base, '2026-05-03', 'taken');
  const missed = calc.withStatus(base, '2026-05-03', 'missed');
  const cleared = calc.withStatus(missed, '2026-05-03', null);

  assert.equal(range(taken, '2026-05-03', '2026-05-03', '2026-05-05')['2026-05-03'].left, 7);
  assert.equal(range(missed, '2026-05-03', '2026-05-03', '2026-05-05')['2026-05-03'].left, 8);
  assert.equal(range(cleared, '2026-05-03', '2026-05-03', '2026-05-05')['2026-05-03'].left, 7);
  assert.equal(range(taken, '2026-05-03', '2026-05-03', '2026-05-05')['2026-05-03'].status, 'taken');
  assert.equal(range(cleared, '2026-05-03', '2026-05-03', '2026-05-05')['2026-05-03'].status, null);
  // The original object is not changed.
  assert.deepEqual(base.events, {});
  assert.equal(missed.events['2026-05-05'], undefined);
});

test('a daily mark also works on a 2-dose day: missed removes all pills for that day', () => {
  const base = med({
    count: { amount: 12, date: '2026-05-01' },
    schedule: { type: 'daily', dosesPerDay: 2, pillsPerDose: 1 }
  });
  const m = calc.withStatus(base, '2026-05-02', 'missed');
  const days = range(m, '2026-05-01', '2026-05-03', '2026-05-03');
  assert.equal(days['2026-05-01'].left, 10);
  assert.equal(days['2026-05-02'].left, 10);
  assert.equal(days['2026-05-02'].pillsTaken, 0);
  assert.equal(days['2026-05-03'].left, 8);
});

test('skipping a future dose keeps pills and moves the run-out date', () => {
  const base = med({ count: { amount: 4, date: '2026-05-01' } }); // 1 pill/day
  assert.equal(calc.findRunOutDate(base), '2026-05-04');
  const skipped = calc.withStatus(base, '2026-05-03', 'missed');
  assert.equal(calc.findRunOutDate(skipped), '2026-05-05');

  const days = range(skipped, '2026-05-01', '2026-05-05', '2026-05-01');
  assert.equal(days['2026-05-02'].left, 2);
  assert.equal(days['2026-05-03'].left, 2);
  assert.equal(days['2026-05-03'].isFuture, true);
  assert.equal(days['2026-05-05'].left, 0);
});

test('past misses stack up and can recover a bottle that was empty', () => {
  const base = med({ count: { amount: 2, date: '2026-05-01' } }); // 2 pills, 1/day
  assert.equal(calc.findRunOutDate(base), '2026-05-02');
  let m = calc.withStatus(base, '2026-05-02', 'missed');
  m = calc.withStatus(m, '2026-05-03', 'missed');
  const days = range(m, '2026-05-01', '2026-05-05', '2026-05-03');
  assert.equal(days['2026-05-01'].left, 1);
  assert.equal(days['2026-05-02'].left, 1);
  assert.equal(days['2026-05-03'].left, 1);
  assert.equal(days['2026-05-04'].left, 0);
  assert.equal(calc.findRunOutDate(m), '2026-05-04');

  const s = calc.summarize(m, '2026-05-03');
  assert.equal(s.pillsLeft, 1);
  assert.equal(s.runOutDate, '2026-05-04');
});

// ---------- re-counts ----------

test('re-count recalculates forward from the new count date', () => {
  const base = med({
    count: { amount: 20, date: '2026-06-01' },
    counts: [{ amount: 20, date: '2026-06-01' }],
    schedule: { type: 'daily', dosesPerDay: 2, pillsPerDose: 1 }
  });
  const recounted = calc.withCount(base, 9, '2026-06-05', '2026-06-05T10:00:00.000Z');

  // Starting fresh: 20 pills on 06-01 runs out 06-10.
  assert.equal(calc.findRunOutDate(base), '2026-06-10');
  // After the re-count: 9 pills on 06-05 runs out 06-09.
  assert.equal(calc.findRunOutDate(recounted), '2026-06-09');

  const days = range(recounted, '2026-06-01', '2026-06-10', '2026-06-05');
  // Days before the new count date have no bottle numbers.
  assert.equal(days['2026-06-01'].beforeCount, true);
  assert.equal(days['2026-06-01'].left, null);
  assert.equal(days['2026-06-04'].left, null);
  assert.equal(days['2026-06-04'].doses, 2);
  // Forward from the new count.
  assert.equal(days['2026-06-05'].left, 7);
  assert.equal(days['2026-06-06'].left, 5);
  assert.equal(days['2026-06-07'].left, 3);
  assert.equal(days['2026-06-08'].left, 1);
  assert.equal(days['2026-06-09'].left, 0);
  assert.equal(days['2026-06-09'].runOut, true);
  assert.equal(days['2026-06-10'].left, 0);

  // History keeps the old count and adds the new one.
  assert.deepEqual(
    recounted.counts.map((c) => [c.date, c.amount]),
    [['2026-06-01', 20], ['2026-06-05', 9]]
  );
  assert.deepEqual(recounted.count, { amount: 9, date: '2026-06-05' });

  const s = calc.summarize(recounted, '2026-06-05');
  assert.equal(s.pillsLeft, 7);
  assert.equal(s.runOutDate, '2026-06-09');
  assert.equal(s.daysOfSupply, 4);
});

test('re-count on the same date replaces the count instead of adding history', () => {
  const base = med({
    count: { amount: 20, date: '2026-06-01' },
    counts: [{ amount: 20, date: '2026-06-01' }],
    schedule: { type: 'daily', dosesPerDay: 2, pillsPerDose: 1 }
  });
  const recounted = calc.withCount(base, 15, '2026-06-01');
  assert.equal(recounted.count.amount, 15);
  assert.deepEqual(recounted.counts.map((c) => [c.date, c.amount]), [['2026-06-01', 15]]);
  assert.equal(calc.findRunOutDate(recounted), '2026-06-08');
});

test('re-count keeps older marks but ignores them before the new count date', () => {
  const base = med({
    count: { amount: 10, date: '2026-06-01' },
    counts: [{ amount: 10, date: '2026-06-01' }]
  });
  let m = calc.withStatus(base, '2026-06-02', 'missed');
  m = calc.withStatus(m, '2026-06-06', 'missed');
  m = calc.withCount(m, 6, '2026-06-05');

  assert.equal(m.events['2026-06-02'], 'missed');
  const days = range(m, '2026-06-01', '2026-06-09', '2026-06-05');
  // 06-02 is before the new count date: the old miss no longer changes numbers.
  assert.equal(days['2026-06-02'].beforeCount, true);
  assert.equal(days['2026-06-02'].left, null);
  assert.equal(days['2026-06-02'].status, 'missed');
  // 06-05: 6 pills counted, not yet used that day; 06-06 is a skip.
  assert.equal(days['2026-06-05'].left, 5);
  assert.equal(days['2026-06-06'].left, 5);
  assert.equal(days['2026-06-07'].left, 4);
  assert.equal(calc.findRunOutDate(m), '2026-06-11');
});

test('re-count of 0 pills empties the bottle on the count date', () => {
  const base = med({ count: { amount: 5, date: '2026-06-01' } });
  const m = calc.withCount(base, 0, '2026-06-03');
  assert.equal(calc.findRunOutDate(m), '2026-06-03');
  const days = range(m, '2026-06-03', '2026-06-04', '2026-06-03');
  assert.equal(days['2026-06-03'].left, 0);
  assert.equal(days['2026-06-03'].empty, true);
  assert.equal(days['2026-06-03'].low, true);
  const s = calc.summarize(m, '2026-06-03');
  assert.equal(s.pillsLeft, 0);
  assert.equal(s.empty, true);
  assert.equal(s.daysOfSupply, 0);
});

test('re-count back-dated before the previous count wipes forward numbers from that date', () => {
  // Counted 4 pills on 06-01, then the user corrects it to 10 pills on 05-30.
  const base = med({ count: { amount: 4, date: '2026-06-01' }, counts: [{ amount: 4, date: '2026-06-01' }] });
  const m = calc.withCount(base, 10, '2026-05-30');
  assert.equal(m.count.date, '2026-05-30');
  assert.deepEqual(m.counts.map((c) => [c.date, c.amount]), [['2026-05-30', 10], ['2026-06-01', 4]]);
  const days = range(m, '2026-05-30', '2026-06-02', '2026-06-01');
  assert.equal(days['2026-05-30'].left, 9);
  assert.equal(days['2026-05-31'].left, 8);
  assert.equal(days['2026-06-01'].left, 7);
  assert.equal(days['2026-06-02'].left, 6);
});

// ---------- mixed schedules ----------

test('mixed schedules on the same patient stay independent', () => {
  // Patient with three medications, different schedules, same date range.
  const daily = med({
    id: 'daily', name: 'Daily med',
    count: { amount: 30, date: '2026-07-01' },
    schedule: { type: 'daily', dosesPerDay: 2, pillsPerDose: 1 }
  });
  const weekly = med({
    id: 'weekly', name: 'Weekly med',
    count: { amount: 8, date: '2026-07-01' },
    schedule: { type: 'weekly', days: [3], pillsPerDose: 2 }, // Wednesdays: 07-01, 07-08, 07-15
    events: { '2026-07-08': 'missed' }
  });
  const interval = med({
    id: 'interval', name: 'Interval med',
    count: { amount: 4, date: '2026-07-01' },
    schedule: { type: 'interval', everyNDays: 5, pillsPerDose: 1, anchorDate: '2026-07-01' },
    events: { '2026-07-01': 'missed', '2026-07-06': 'taken' }
  });

  const patient = { id: 'p1', name: 'Pat', meds: [daily, weekly, interval] };
  const week = { start: '2026-07-01', end: '2026-07-10', today: '2026-07-01' };

  // Weekly: 07-01 (Wed) -> 6, 07-08 skipped -> stays 6, 07-15 -> 4.
  const w = range(patient.meds[1], week.start, '2026-07-16', week.today);
  assert.equal(w['2026-07-01'].left, 6);
  assert.equal(w['2026-07-02'].left, 6);
  assert.equal(w['2026-07-08'].left, 6);
  assert.equal(w['2026-07-08'].pillsTaken, 0);
  assert.equal(w['2026-07-15'].left, 4);
  assert.equal(calc.findRunOutDate(patient.meds[1]), '2026-07-29'); // 4th Wednesday

  // Interval: 07-01 skipped -> 4, 07-06 taken -> 3, 07-11 taken -> 2, 07-16 -> 1, 07-21 -> 0.
  const iv = range(patient.meds[2], week.start, '2026-07-22', week.today);
  assert.equal(iv['2026-07-01'].left, 4);
  assert.equal(iv['2026-07-05'].left, 4);
  assert.equal(iv['2026-07-06'].left, 3);
  assert.equal(iv['2026-07-11'].left, 2);
  assert.equal(iv['2026-07-16'].left, 1);
  assert.equal(calc.findRunOutDate(patient.meds[2]), '2026-07-21');

  // Daily: untouched by the other schedules.
  const d = range(patient.meds[0], week.start, week.end, week.today);
  assert.equal(d['2026-07-01'].left, 28);
  assert.equal(d['2026-07-10'].left, 10);

  // Summaries are per medication.
  assert.equal(calc.summarize(patient.meds[0], '2026-07-01').pillsLeft, 28);
  assert.equal(calc.summarize(patient.meds[1], '2026-07-01').pillsLeft, 6);
  assert.equal(calc.summarize(patient.meds[2], '2026-07-01').pillsLeft, 4);
  assert.equal(calc.summarize(patient.meds[0], '2026-07-01').averagePerDay, 2);
  assert.equal(calc.summarize(patient.meds[1], '2026-07-01').averagePerDay, 0.3); // 2 pills / 7 days
  assert.equal(calc.summarize(patient.meds[2], '2026-07-01').averagePerDay, 0.1); // 07-01 skipped, 07-06 taken -> 1 / 7
});

test('adding a second medication does not alter an existing medication', () => {
  const first = med({ count: { amount: 6, date: '2026-03-01' } });
  const snapshot = JSON.stringify(first);
  const before = calc.summarize(first, '2026-03-01');
  // New medication added to the same patient (not stored inside the first one).
  void med({ id: 'second', count: { amount: 99, date: '2026-03-03' }, schedule: { type: 'weekly', days: [2], pillsPerDose: 3 } });
  const after = calc.summarize(first, '2026-03-01');
  assert.deepEqual(after, before);
  assert.equal(JSON.stringify(first), snapshot);
});

// ---------- thresholds ----------

test('days-of-supply threshold marks the last N days of the bottle', () => {
  const m = med({
    count: { amount: 11, date: '2026-07-01' },
    schedule: { type: 'daily', dosesPerDay: 1, pillsPerDose: 1 },
    refill: { mode: 'days', value: 5 }
  });
  const days = range(m, '2026-07-01', '2026-07-12', '2026-07-01');
  // Runs out 07-11 (11 pills, 1 per day). Supply is 5 days or less from 07-06 on.
  assert.equal(days['2026-07-05'].left, 6);
  assert.equal(days['2026-07-05'].daysOfSupply, 6);
  assert.equal(days['2026-07-05'].low, false);
  assert.equal(days['2026-07-06'].left, 5);
  assert.equal(days['2026-07-06'].daysOfSupply, 5);
  assert.equal(days['2026-07-06'].low, true);
  assert.equal(days['2026-07-10'].low, true);
  assert.equal(days['2026-07-11'].empty, true);
  assert.equal(days['2026-07-11'].low, true);
  // After the run-out date the bottle is still empty and still highlighted.
  assert.equal(days['2026-07-12'].empty, true);
  assert.equal(days['2026-07-12'].low, true);
  assert.equal(days['2026-07-12'].runOut, false);
});

test('a days-of-supply threshold of 0 only highlights empty days; a count threshold works on pills', () => {
  const base = med({
    count: { amount: 4, date: '2026-07-01' },
    refill: { mode: 'days', value: 0 }
  });
  let days = range(base, '2026-07-01', '2026-07-05', '2026-07-01');
  assert.equal(days['2026-07-04'].low, true); // empty / run-out day
  assert.equal(days['2026-07-03'].low, false);

  const byCount = med({
    count: { amount: 4, date: '2026-07-01' },
    refill: { mode: 'count', value: 2 }
  });
  days = range(byCount, '2026-07-01', '2026-07-04', '2026-07-01');
  assert.equal(days['2026-07-01'].left, 3);
  assert.equal(days['2026-07-01'].low, false);
  assert.equal(days['2026-07-02'].left, 2);
  assert.equal(days['2026-07-02'].low, true);
  assert.equal(days['2026-07-03'].low, true);
});

test('summary low flag follows the chosen threshold', () => {
  const byDays = med({ count: { amount: 10, date: '2026-07-01' }, refill: { mode: 'days', value: 5 } });
  const s = calc.summarize(byDays, '2026-07-01'); // run-out in 10 days
  assert.equal(s.low, false);
  // 10 pills, 1/day from 07-01 runs out 07-10; on 07-06 only 4 days are left.
  assert.equal(calc.summarize(byDays, '2026-07-06').low, true);

  const byCount = med({ count: { amount: 10, date: '2026-07-01' }, refill: { mode: 'count', value: 5 } });
  assert.equal(calc.summarize(byCount, '2026-07-01').low, false); // 9 left
  assert.equal(calc.summarize(byCount, '2026-07-05').low, true); // 5 left
});

// ---------- summary edge cases ----------

test('summary: average per day for an older bottle uses the last 7 days', () => {
  const base = med({
    count: { amount: 120, date: '2026-04-01' },
    schedule: { type: 'daily', dosesPerDay: 2, pillsPerDose: 1 }
  });
  const m = calc.withStatus(base, '2026-05-04', 'missed'); // today 05-05
  const s = calc.summarize(m, '2026-05-05');
  // Window 04-29..05-05: 2, 2, 2, 2, 2, 0, 2 = 12 (05-04 was missed).
  assert.equal(s.averagePerDay, 1.7); // 12 / 7 = 1.714 -> 1.7
  // 04-01..05-05 is 35 days -> 70 pills planned, 2 not taken.
  assert.equal(s.pillsLeft, 120 - 68);
});

test('summary: bottle counted less than 7 days ago averages over the first 7 days', () => {
  const m = med({
    count: { amount: 20, date: '2026-07-01' },
    schedule: { type: 'weekly', days: [3], pillsPerDose: 3 }, // one Wednesday dose of 3 pills
    events: { '2026-07-08': 'missed' }
  });
  // 07-01..07-07 window includes 07-01 (Wed) only -> 3 / 7.
  assert.equal(calc.summarize(m, '2026-07-02').averagePerDay, 0.4);
});

test('future-dated count: no pills come off before the count date', () => {
  const m = med({
    count: { amount: 10, date: '2026-09-03' },
    schedule: { type: 'daily', dosesPerDay: 1, pillsPerDose: 1 }
  });
  const days = range(m, '2026-09-01', '2026-09-05', '2026-09-01');
  assert.equal(days['2026-09-01'].beforeCount, true);
  assert.equal(days['2026-09-01'].left, null);
  assert.equal(days['2026-09-02'].left, null);
  assert.equal(days['2026-09-03'].left, 9);
  assert.equal(days['2026-09-04'].left, 8);
  assert.equal(calc.findRunOutDate(m), '2026-09-12');

  const s = calc.summarize(m, '2026-09-01');
  assert.equal(s.pillsLeft, 10);
  assert.equal(s.runOutDate, '2026-09-12');
});

test('medication without a count date or without dose days: no run-out date, no crash', () => {
  const noCount = med({ count: { amount: 10, date: null } });
  assert.equal(calc.findRunOutDate(noCount), null);
  const days = range(noCount, '2026-08-01', '2026-08-02', '2026-08-01');
  assert.equal(days['2026-08-01'].beforeCount, true);
  assert.equal(days['2026-08-01'].left, null);
  assert.equal(days['2026-08-01'].doses, 1);
  const s = calc.summarize(noCount, '2026-08-01');
  assert.equal(s.runOutDate, null);
  assert.equal(s.pillsLeft, 10);
  assert.equal(s.daysOfSupply, null);
  assert.equal(s.low, false);

  const noDoseDays = med({ schedule: { type: 'weekly', days: [], pillsPerDose: 1 } });
  assert.equal(calc.scheduleHasDoses(noDoseDays), false);
  assert.equal(calc.findRunOutDate(noDoseDays), null);
  const nd = range(noDoseDays, '2026-03-01', '2026-03-03', '2026-03-01');
  assert.equal(nd['2026-03-01'].left, 10);
  assert.equal(nd['2026-03-01'].pillsPlanned, 0);
  assert.equal(nd['2026-03-03'].left, 10);
  const sn = calc.summarize(noDoseDays, '2026-03-01');
  assert.equal(sn.runOutDate, null);
  assert.equal(sn.averagePerDay, 0);
  assert.equal(sn.low, false);
});

test('zero-pill count is empty on the count date', () => {
  const m = med({ count: { amount: 0, date: '2026-08-01' } });
  assert.equal(calc.findRunOutDate(m), '2026-08-01');
  const days = range(m, '2026-07-31', '2026-08-02', '2026-08-01');
  assert.equal(days['2026-08-01'].empty, true);
  assert.equal(days['2026-08-01'].left, 0);
  assert.equal(days['2026-08-01'].low, true);
  assert.equal(days['2026-08-01'].runOut, true);
  assert.equal(days['2026-08-02'].empty, true);
  const s = calc.summarize(m, '2026-08-01');
  assert.equal(s.empty, true);
  assert.equal(s.pillsLeft, 0);
  assert.equal(s.daysOfSupply, 0);
});

test('range starting after the count date still gives correct pill counts', () => {
  const m = med({ count: { amount: 14, date: '2026-03-01' }, schedule: { type: 'daily', dosesPerDay: 2, pillsPerDose: 1 } });
  const days = range(m, '2026-03-03', '2026-03-05', '2026-03-01');
  assert.equal(days['2026-03-03'].left, 8);
  assert.equal(days['2026-03-04'].left, 6);
  assert.equal(days['2026-03-05'].left, 4);
});

test('computeDays handles an empty or reversed range and invalid dates', () => {
  const m = med({});
  assert.deepEqual(calc.computeDays(m, '2026-03-05', '2026-03-01', '2026-03-01').days, {});
  assert.equal(calc.computeDays(m, '', '2026-03-01', '2026-03-01').runOutDate, '2026-03-10');
});

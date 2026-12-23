/*
 * Medication Tracker - calculation core.
 *
 * Pure functions only: no DOM, no Node APIs, no clock access unless a date is
 * passed in. This file is loaded by the Electron renderer (as window.PillCalc)
 * and by the automated tests (with require()).
 *
 * A medication object looks like this:
 * {
 *   id: 'med-1',
 *   name: 'Metformin',
 *   startAmount: 60,                          // pills in a full bottle
 *   count: { amount: 42, date: '2026-12-20' },// latest bottle count
 *   counts: [{ amount: 60, date: '2026-12-01' }, ...], // count history (oldest first)
 *   schedule: {
 *     type: 'daily' | 'weekly' | 'interval',
 *     pillsPerDose: 1,
 *     dosesPerDay: 2,                         // daily only
 *     days: [1, 3, 5],                        // weekly only, 0 = Sunday
 *     everyNDays: 3,                          // interval only
 *     anchorDate: '2026-12-20'                // interval only, first dose day
 *   },
 *   refill: { mode: 'days' | 'count', value: 5 },
 *   events: { '2026-12-21': 'taken' | 'missed' }
 * }
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.PillCalc = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var DAY_MS = 86400000;
  var DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
  // Safety cap for the run-out search (~55 years).
  var MAX_SEARCH_DAYS = 20000;

  // ---------- date helpers (all dates are local calendar days as YYYY-MM-DD) ----------

  function pad2(n) {
    return String(n).padStart(2, '0');
  }

  function isDateStr(s) {
    if (typeof s !== 'string') return false;
    var m = DATE_RE.exec(s);
    if (!m) return false;
    var d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
    return (
      d.getUTCFullYear() === +m[1] &&
      d.getUTCMonth() === +m[2] - 1 &&
      d.getUTCDate() === +m[3]
    );
  }

  function parseDate(s) {
    var m = DATE_RE.exec(s);
    return new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
  }

  function formatDate(d) {
    return d.getUTCFullYear() + '-' + pad2(d.getUTCMonth() + 1) + '-' + pad2(d.getUTCDate());
  }

  function todayStr(now) {
    var d = now instanceof Date ? now : new Date();
    return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate());
  }

  function addDays(dateStr, n) {
    var d = parseDate(dateStr);
    d.setUTCDate(d.getUTCDate() + n);
    return formatDate(d);
  }

  // Whole days from b to a (a - b).
  function diffDays(a, b) {
    return Math.round((parseDate(a).getTime() - parseDate(b).getTime()) / DAY_MS);
  }

  // 0 = Sunday ... 6 = Saturday
  function weekday(dateStr) {
    return parseDate(dateStr).getUTCDay();
  }

  function monthOf(dateStr) {
    return dateStr.slice(0, 7);
  }

  function addMonths(monthStr, n) {
    var parts = monthStr.split('-');
    var d = new Date(Date.UTC(+parts[0], +parts[1] - 1 + n, 1));
    return d.getUTCFullYear() + '-' + pad2(d.getUTCMonth() + 1);
  }

  function daysInMonth(monthStr) {
    var parts = monthStr.split('-');
    return new Date(Date.UTC(+parts[0], +parts[1], 0)).getUTCDate();
  }

  // Calendar cells for a month, Sunday first. null = empty padding cell.
  function monthSlots(monthStr) {
    var first = monthStr + '-01';
    var lead = weekday(first);
    var total = daysInMonth(monthStr);
    var cells = [];
    var i;
    for (i = 0; i < lead; i++) cells.push(null);
    for (i = 1; i <= total; i++) cells.push(monthStr + '-' + pad2(i));
    while (cells.length % 7 !== 0) cells.push(null);
    return cells;
  }

  // ---------- schedule ----------

  function scheduleOf(med) {
    return (med && med.schedule) || { type: 'daily', dosesPerDay: 1, pillsPerDose: 1 };
  }

  function pillsPerDoseOf(med) {
    var n = Math.floor(Number(scheduleOf(med).pillsPerDose));
    return Number.isFinite(n) && n > 0 ? n : 0;
  }

  function scheduleHasDoses(med) {
    var s = scheduleOf(med);
    if (s.type === 'daily') return Math.floor(Number(s.dosesPerDay) || 0) > 0 && pillsPerDoseOf(med) > 0;
    if (s.type === 'weekly') return Array.isArray(s.days) && s.days.length > 0 && pillsPerDoseOf(med) > 0;
    if (s.type === 'interval') {
      var anchor = s.anchorDate || (med.count && med.count.date);
      return Math.floor(Number(s.everyNDays) || 0) >= 1 && pillsPerDoseOf(med) > 0 && isDateStr(anchor);
    }
    return false;
  }

  // Number of doses due on a date.
  function scheduledDoses(med, dateStr) {
    var s = scheduleOf(med);
    if (s.type === 'daily') {
      return Math.max(0, Math.floor(Number(s.dosesPerDay) || 0));
    }
    if (s.type === 'weekly') {
      if (!Array.isArray(s.days)) return 0;
      return s.days.map(Number).indexOf(weekday(dateStr)) !== -1 ? 1 : 0;
    }
    if (s.type === 'interval') {
      var n = Math.floor(Number(s.everyNDays) || 0);
      var anchor = s.anchorDate || (med.count && med.count.date);
      if (n < 1 || !isDateStr(anchor)) return 0;
      var d = diffDays(dateStr, anchor);
      return d >= 0 && d % n === 0 ? 1 : 0;
    }
    return 0;
  }

  // Pills due on a date (doses * pills per dose).
  function scheduledPills(med, dateStr) {
    return scheduledDoses(med, dateStr) * pillsPerDoseOf(med);
  }

  // ---------- marks ----------

  // 'taken', 'missed' or null. A mark on a future day means "planned skip".
  function statusOf(med, dateStr) {
    var v = med.events && med.events[dateStr];
    return v === 'taken' || v === 'missed' ? v : null;
  }

  // Pills that count as used on a day. Unmarked days follow the schedule.
  function consumedPills(med, dateStr, status) {
    var st = status === undefined ? statusOf(med, dateStr) : status;
    return st === 'missed' ? 0 : scheduledPills(med, dateStr);
  }

  // Returns a copy of the medication with one day's mark set ('taken' / 'missed')
  // or cleared (null / '').
  function withStatus(med, dateStr, status) {
    var events = Object.assign({}, med.events || {});
    if (status === 'taken' || status === 'missed') events[dateStr] = status;
    else delete events[dateStr];
    return Object.assign({}, med, { events: events });
  }

  // ---------- count / threshold ----------

  function countOf(med) {
    var c = (med && med.count) || {};
    var amount = Number(c.amount);
    return {
      amount: Number.isFinite(amount) && amount > 0 ? Math.floor(amount) : 0,
      date: isDateStr(c.date) ? c.date : null
    };
  }

  function refillOf(med) {
    var r = (med && med.refill) || {};
    var value = Number(r.value);
    return {
      mode: r.mode === 'count' ? 'count' : 'days',
      value: Number.isFinite(value) && value >= 0 ? value : 5
    };
  }

  // Records a new bottle count. Keeps the history list (oldest first) and makes
  // the new count the current one. A count on the same date replaces the old one.
  function withCount(med, amount, date, recordedAt) {
    var cleanAmount = Number.isFinite(amount) && amount > 0 ? Math.floor(amount) : 0;
    var history = Array.isArray(med.counts) ? med.counts.filter(function (c) {
      return c && c.date !== date;
    }) : [];
    if (med.count && isDateStr(med.count.date) && med.count.date !== date && typeof med.count.amount === 'number') {
      // Make sure the previous current count is kept even if history was missing.
      var hasPrev = history.some(function (c) { return c.date === med.count.date; });
      if (!hasPrev) history.push({ amount: med.count.amount, date: med.count.date });
    }
    history = history.map(function (c) { return Object.assign({}, c); });
    if (!history.some(function (c) { return c.date === date; })) {
      history.push({ amount: cleanAmount, date: date, recordedAt: recordedAt || null });
    } else {
      history = history.map(function (c) {
        return c.date === date ? Object.assign({}, c, { amount: cleanAmount }) : c;
      });
    }
    history.sort(function (a, b) { return a.date < b.date ? -1 : a.date > b.date ? 1 : 0; });
    return Object.assign({}, med, {
      count: { amount: cleanAmount, date: date },
      counts: history
    });
  }

  // ---------- timeline ----------

  // First day (on or after the count date) at the end of which the bottle is
  // empty, assuming every unmarked day follows the schedule.
  function findRunOutDate(med) {
    var count = countOf(med);
    if (!count.date) return null;
    if (count.amount <= 0) return count.date;
    if (!scheduleHasDoses(med)) return null;
    var raw = count.amount;
    var d = count.date;
    for (var i = 0; i < MAX_SEARCH_DAYS; i++) {
      raw -= consumedPills(med, d);
      if (raw <= 0) return d;
      d = addDays(d, 1);
    }
    return null;
  }

  /*
   * Day-by-day result for startDate..endDate (inclusive, any order-safe).
   * Each day:
   *   date, doses, pillsPlanned, status, pillsTaken,
   *   beforeCount, left (>= 0, or null before the count date), rawLeft,
   *   empty, low, runOut, daysOfSupply, isToday, isFuture, assumed
   */
  function computeDays(med, startDate, endDate, today) {
    var t = isDateStr(today) ? today : todayStr();
    var count = countOf(med);
    var runOutDate = findRunOutDate(med);
    var refill = refillOf(med);
    var days = {};

    if (!isDateStr(startDate) || !isDateStr(endDate) || diffDays(endDate, startDate) < 0) {
      return { days: days, runOutDate: runOutDate, today: t, threshold: refill, count: count };
    }

    var raw = count.amount;
    var cursor = count.date; // next day whose pills still need to come off `raw`

    for (var d = startDate; diffDays(endDate, d) >= 0; d = addDays(d, 1)) {
      var doses = scheduledDoses(med, d);
      var planned = doses * pillsPerDoseOf(med);
      var status = statusOf(med, d);
      var taken = status === 'missed' ? 0 : planned;
      var beforeCount = !count.date || diffDays(d, count.date) < 0;

      var day = {
        date: d,
        doses: doses,
        pillsPlanned: planned,
        status: status,
        pillsTaken: taken,
        assumed: status === null && planned > 0,
        beforeCount: beforeCount,
        left: null,
        rawLeft: null,
        empty: false,
        low: false,
        runOut: false,
        daysOfSupply: null,
        isToday: d === t,
        isFuture: diffDays(d, t) > 0
      };

      if (!beforeCount) {
        // Apply days before the requested range that have not been applied yet.
        while (diffDays(d, cursor) > 0) {
          raw -= consumedPills(med, cursor);
          cursor = addDays(cursor, 1);
        }
        raw -= taken;
        cursor = addDays(d, 1);

        day.rawLeft = raw;
        day.left = Math.max(0, raw);
        day.empty = raw <= 0;
        day.runOut = runOutDate !== null && d === runOutDate;
        var supply = runOutDate !== null ? diffDays(runOutDate, d) : null;
        day.daysOfSupply = supply;
        if (refill.mode === 'count') {
          day.low = day.left <= refill.value || day.empty;
        } else {
          day.low = day.empty || (supply !== null && supply <= refill.value);
        }
      }

      days[d] = day;
    }

    return { days: days, runOutDate: runOutDate, today: t, threshold: refill, count: count };
  }

  // Average pills per day. Uses the last 7 days up to today, or the first 7
  // days of a bottle that was counted less than 7 days ago.
  function averagePerDay(med, today) {
    var t = isDateStr(today) ? today : todayStr();
    var count = countOf(med);
    if (!count.date) return 0;
    var end = diffDays(t, count.date) >= 6 ? t : addDays(count.date, 6);
    var start = addDays(end, -6);
    var total = 0;
    for (var d = start; diffDays(end, d) >= 0; d = addDays(d, 1)) {
      if (diffDays(d, count.date) < 0) continue;
      total += consumedPills(med, d);
    }
    return total / 7;
  }

  // Top-of-screen numbers: pills left today, average per day, run-out date.
  function summarize(med, today) {
    var t = isDateStr(today) ? today : todayStr();
    var count = countOf(med);
    var runOutDate = findRunOutDate(med);
    var refill = refillOf(med);

    var pillsLeft = count.amount; // count dated in the future: nothing used yet
    if (count.date && diffDays(t, count.date) >= 0) {
      pillsLeft = computeDays(med, t, t, t).days[t].left;
    }

    var avg = averagePerDay(med, t);
    var supply = runOutDate !== null ? Math.max(0, diffDays(runOutDate, t)) : null;
    var empty = count.amount <= 0 || (runOutDate !== null && diffDays(t, runOutDate) >= 0);
    var low;
    if (refill.mode === 'count') low = empty || pillsLeft <= refill.value;
    else low = empty || (supply !== null && supply <= refill.value);

    return {
      today: t,
      pillsLeft: pillsLeft,
      averagePerDay: Math.round(avg * 10) / 10,
      runOutDate: runOutDate,
      daysOfSupply: empty ? 0 : supply,
      low: low,
      empty: empty,
      threshold: refill
    };
  }

  return {
    // dates
    isDateStr: isDateStr,
    todayStr: todayStr,
    addDays: addDays,
    diffDays: diffDays,
    weekday: weekday,
    monthOf: monthOf,
    addMonths: addMonths,
    daysInMonth: daysInMonth,
    monthSlots: monthSlots,
    // schedule
    scheduleHasDoses: scheduleHasDoses,
    scheduledDoses: scheduledDoses,
    scheduledPills: scheduledPills,
    pillsPerDoseOf: pillsPerDoseOf,
    // marks / counts
    statusOf: statusOf,
    consumedPills: consumedPills,
    withStatus: withStatus,
    countOf: countOf,
    refillOf: refillOf,
    withCount: withCount,
    // results
    findRunOutDate: findRunOutDate,
    computeDays: computeDays,
    averagePerDay: averagePerDay,
    summarize: summarize
  };
});

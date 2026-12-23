/* Medication Tracker - window logic (patients, medications, calendar, dialogs). */
(function () {
  'use strict';

  var C = window.PillCalc;
  var api = window.medTracker;
  var $ = function (sel, root) { return (root || document).querySelector(sel); };
  var $$ = function (sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); };

  var DAY_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  var WEEK_ORDER = [0, 1, 2, 3, 4, 5, 6];

  var state = {
    data: { version: 1, patients: [] },
    patientId: null,
    medId: null,
    month: C.monthOf(C.todayStr()),
    selectedDate: null
  };

  var editingPatientId = null;
  var editingMedId = null;

  // ---------- small helpers ----------

  function uid(prefix) {
    if (window.crypto && typeof window.crypto.randomUUID === 'function') {
      return prefix + '-' + window.crypto.randomUUID();
    }
    return prefix + '-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10);
  }

  function esc(value) {
    return String(value == null ? '' : value).replace(/[&<>"']/g, function (ch) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch];
    });
  }

  function plural(n, word) {
    return n + ' ' + word + (Number(n) === 1 ? '' : 's');
  }

  // Whole, non-negative number from an input field, or null.
  function toInt(value) {
    var s = String(value == null ? '' : value).trim();
    if (!/^\d+$/.test(s)) return null;
    var n = Number(s);
    return Number.isSafeInteger(n) ? n : null;
  }

  function fmtDate(dateStr, options) {
    var parts = dateStr.split('-').map(Number);
    var opts = Object.assign({ timeZone: 'UTC' }, options);
    return new Intl.DateTimeFormat('en-US', opts).format(new Date(Date.UTC(parts[0], parts[1] - 1, parts[2])));
  }
  function fmtLong(dateStr) {
    return fmtDate(dateStr, { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' });
  }
  function fmtShort(dateStr) {
    return fmtDate(dateStr, { month: 'short', day: 'numeric', year: 'numeric' });
  }
  function fmtMonth(monthStr) {
    return fmtDate(monthStr + '-01', { month: 'long', year: 'numeric' });
  }

  // ---------- data load / save ----------

  function normalizeData(raw) {
    var out = { version: 1, patients: [] };
    if (!raw || !Array.isArray(raw.patients)) return out;
    raw.patients.forEach(function (p) {
      if (!p || typeof p !== 'object') return;
      var meds = Array.isArray(p.medications) ? p.medications : [];
      out.patients.push({
        id: typeof p.id === 'string' && p.id ? p.id : uid('pat'),
        name: String(p.name || 'Unnamed patient'),
        note: String(p.note || ''),
        medications: meds.filter(function (m) { return m && typeof m === 'object'; }).map(normalizeMed)
      });
    });
    return out;
  }

  function normalizeMed(m) {
    var c = m.count && typeof m.count === 'object' ? m.count : {};
    var s = m.schedule && typeof m.schedule === 'object' ? m.schedule : {};
    var r = m.refill && typeof m.refill === 'object' ? m.refill : {};
    var amount = Number(c.amount);
    var countDate = C.isDateStr(c.date) ? c.date : null;
    var events = {};
    if (m.events && typeof m.events === 'object') {
      Object.keys(m.events).forEach(function (k) {
        if (C.isDateStr(k) && (m.events[k] === 'taken' || m.events[k] === 'missed')) events[k] = m.events[k];
      });
    }
    var refillValue = Number(r.value);
    return {
      id: typeof m.id === 'string' && m.id ? m.id : uid('med'),
      name: String(m.name || 'Unnamed medication'),
      startAmount: Number.isFinite(Number(m.startAmount)) ? Math.max(0, Math.floor(Number(m.startAmount))) : 0,
      count: {
        amount: Number.isFinite(amount) && amount > 0 ? Math.floor(amount) : 0,
        date: countDate
      },
      counts: Array.isArray(m.counts) ? m.counts.filter(function (x) {
        return x && C.isDateStr(x.date);
      }).map(function (x) {
        return {
          amount: Math.max(0, Math.floor(Number(x.amount) || 0)),
          date: x.date,
          recordedAt: x.recordedAt || null
        };
      }) : [],
      schedule: {
        type: s.type === 'weekly' || s.type === 'interval' ? s.type : 'daily',
        dosesPerDay: Math.max(1, Math.floor(Number(s.dosesPerDay) || 1)),
        days: Array.isArray(s.days) ? s.days.map(Number).filter(function (d) { return d >= 0 && d <= 6; }) : [],
        everyNDays: Math.max(1, Math.floor(Number(s.everyNDays) || 1)),
        anchorDate: C.isDateStr(s.anchorDate) ? s.anchorDate : countDate,
        pillsPerDose: Math.max(1, Math.floor(Number(s.pillsPerDose) || 1))
      },
      refill: {
        mode: r.mode === 'count' ? 'count' : 'days',
        value: Number.isFinite(refillValue) && refillValue >= 0 ? refillValue : 5
      },
      events: events
    };
  }

  var saveChain = Promise.resolve();
  function persist() {
    var status = $('#save-status');
    saveChain = saveChain.then(function () {
      return api.saveData(state.data);
    }).then(function () {
      if (status) status.textContent = 'Saved on this computer.';
    }).catch(function () {
      if (status) status.textContent = 'Could not save. Check the app data folder.';
    });
    return saveChain;
  }

  // ---------- selection ----------

  function patient() {
    var found = null;
    state.data.patients.forEach(function (p) { if (p.id === state.patientId) found = p; });
    return found;
  }

  function med() {
    var p = patient();
    if (!p) return null;
    var found = null;
    p.medications.forEach(function (m) { if (m.id === state.medId) found = m; });
    return found;
  }

  function ensureSelection() {
    if (!patient()) {
      state.patientId = state.data.patients.length ? state.data.patients[0].id : null;
    }
    var p = patient();
    if (!p) {
      state.medId = null;
      state.selectedDate = null;
      return;
    }
    if (!med()) state.medId = p.medications.length ? p.medications[0].id : null;
    if (!med()) state.selectedDate = null;
  }

  // Narrow screens (the Android app) open day details as a sheet that covers
  // the calendar, so the month starts with no day selected there.
  function isPhone() {
    return !!(window.matchMedia && window.matchMedia('(max-width: 760px)').matches);
  }

  function goToTodayView() {
    var today = C.todayStr();
    state.month = C.monthOf(today);
    state.selectedDate = isPhone() ? null : today;
  }

  // ---------- rendering ----------

  function render() {
    if (state.selectedDate && C.monthOf(state.selectedDate) !== state.month) {
      state.selectedDate = null;
    }
    ensureSelection();
    renderTopbar();

    var empty = $('#empty-state');
    var tracker = $('#tracker');
    var p = patient();
    var m = med();

    if (!p) {
      tracker.classList.add('hidden');
      empty.classList.remove('hidden');
      empty.innerHTML =
        '<h2>No patients yet</h2>' +
        '<p>Add a patient, then add each medication with its schedule and current bottle count.</p>' +
        '<button class="btn primary" type="button" data-action="add-patient">Add patient</button>';
      renderDayPanel(null);
      return;
    }

    if (!m) {
      tracker.classList.add('hidden');
      empty.classList.remove('hidden');
      empty.innerHTML =
        '<h2>No medications for ' + esc(p.name) + '</h2>' +
        '<p>Add a medication with its schedule and current bottle count to see the calendar.</p>' +
        '<button class="btn primary" type="button" data-action="add-med">Add medication</button>';
      renderDayPanel(null);
      return;
    }

    empty.classList.add('hidden');
    tracker.classList.remove('hidden');
    renderSummary(m);
    $('#month-label').textContent = fmtMonth(state.month);
    renderCalendar(m);
    renderDayPanel(m);
  }

  function renderTopbar() {
    var pSel = $('#patient-select');
    var mSel = $('#med-select');
    var patients = state.data.patients;

    pSel.innerHTML = patients.length
      ? patients.map(function (p) { return '<option value="' + esc(p.id) + '">' + esc(p.name) + '</option>'; }).join('')
      : '<option value="">No patients</option>';
    pSel.value = state.patientId || '';
    pSel.disabled = patients.length === 0;

    var p = patient();
    var meds = p ? p.medications : [];
    mSel.innerHTML = meds.length
      ? meds.map(function (m) { return '<option value="' + esc(m.id) + '">' + esc(m.name) + '</option>'; }).join('')
      : '<option value="">No medications</option>';
    mSel.value = state.medId || '';
    mSel.disabled = meds.length === 0;

    $('#btn-edit-patient').disabled = !p;
    $('#btn-add-med').disabled = !p;
    $('#btn-edit-med').disabled = !med();
    $('#btn-new-count').disabled = !med();
  }

  function renderSummary(m) {
    var s = C.summarize(m, C.todayStr());
    var refill = s.threshold;

    var leftClass = s.empty ? 'danger' : (s.low ? 'warn' : '');
    var leftSub = s.empty ? 'Bottle is empty' : 'at end of today';

    var runOutValue;
    var runOutSub;
    var runOutClass = '';
    if (s.runOutDate) {
      runOutValue = fmtShort(s.runOutDate);
      if (s.empty) {
        runOutSub = 'Bottle is empty now';
        runOutClass = 'danger';
      } else if (s.daysOfSupply === 0) {
        runOutSub = 'Runs out today';
        runOutClass = s.low ? 'warn' : '';
      } else {
        runOutSub = 'in ' + plural(s.daysOfSupply, 'day');
        runOutClass = s.low ? 'warn' : '';
      }
    } else {
      runOutValue = '\u2014';
      runOutSub = C.scheduleHasDoses(m) ? 'No count date set' : 'No doses scheduled';
    }

    $('#summary').innerHTML =
      '<div class="stat ' + leftClass + '">' +
        '<div class="label">Pills left today</div>' +
        '<div class="value">' + s.pillsLeft + '</div>' +
        '<div class="sub">' + esc(leftSub) + '</div>' +
      '</div>' +
      '<div class="stat">' +
        '<div class="label">Average per day</div>' +
        '<div class="value">' + s.averagePerDay.toFixed(1) + '</div>' +
        '<div class="sub">pills per day</div>' +
      '</div>' +
      '<div class="stat ' + runOutClass + '">' +
        '<div class="label">Runs out</div>' +
        '<div class="value date">' + esc(runOutValue) + '</div>' +
        '<div class="sub">' + esc(runOutSub) + '</div>' +
      '</div>';

    var alertHtml = '';
    if (s.empty) {
      alertHtml =
        '<div class="alert danger" role="status">Bottle is empty. Record a new count or plan a refill.' +
        '<button class="btn small" type="button" data-action="new-count">New count</button></div>';
    } else if (s.low) {
      var text;
      if (refill.mode === 'days') {
        text = 'Low supply: about ' + plural(s.daysOfSupply, 'day') + ' of pills left.';
      } else {
        text = 'Low supply: ' + plural(s.pillsLeft, 'pill') + ' left in the bottle.';
      }
      alertHtml =
        '<div class="alert" role="status">' + esc(text) +
        '<button class="btn small" type="button" data-action="new-count">New count</button></div>';
    }
    $('#alert-slot').innerHTML = alertHtml;
  }

  function renderLegend(m) {
    var r = C.refillOf(m);
    var label = r.mode === 'days'
      ? 'Low supply: ' + plural(r.value, 'day') + ' of supply or less'
      : 'Low supply: ' + plural(r.value, 'pill') + ' or fewer';
    $('#legend').innerHTML =
      '<span><span class="key low"></span>' + esc(label) + '</span>' +
      '<span><span class="key empty"></span>Bottle empty</span>' +
      '<span><span class="key today"></span>Today</span>';
  }

  function renderCalendar(m) {
    var today = C.todayStr();
    var slots = C.monthSlots(state.month);
    var start = state.month + '-01';
    var end = state.month + '-' + String(C.daysInMonth(state.month)).padStart(2, '0');
    var info = C.computeDays(m, start, end, today);
    var perDose = C.pillsPerDoseOf(m);

    var html = slots.map(function (date) {
      if (!date) return '<div class="pad" aria-hidden="true"></div>';
      var day = info.days[date];
      var classes = ['day-cell'];
      if (day.isToday) classes.push('today');
      if (day.beforeCount) classes.push('before');
      if (!day.beforeCount && day.empty) classes.push('empty');
      else if (day.low) classes.push('low');
      if (state.selectedDate === date) classes.push('selected');

      var dayNum = Number(date.slice(8, 10));
      var leftHtml = day.beforeCount
        ? '<div class="left none"><span class="num">\u2013</span><span class="unit">no count</span></div>'
        : '<div class="left"><span class="num">' + day.left + '</span><span class="unit">left</span></div>';

      var dosesHtml;
      if (day.doses > 0) {
        var pillsPart = perDose > 1 ? ' \u00b7 ' + plural(day.pillsPlanned, 'pill') : '';
        dosesHtml = '<div class="doses">' + plural(day.doses, 'dose') + esc(pillsPart) + '</div>';
      } else {
        dosesHtml = '<div class="doses none">No dose</div>';
      }

      var flagHtml = '';
      if (day.status === 'taken') flagHtml = '<span class="flag taken">Taken</span>';
      else if (day.status === 'missed') flagHtml = '<span class="flag missed">' + (day.isFuture ? 'Skipped' : 'Missed') + '</span>';
      else if (!day.beforeCount && day.empty) flagHtml = '<span class="flag empty">Empty</span>';
      else if (day.low) flagHtml = '<span class="flag low">Low</span>';

      var todayFlag = day.isToday ? '<span class="flag today">Today</span>' : '';

      var label = fmtLong(date) + '. ' +
        (day.beforeCount ? 'Before the bottle count.' : day.left + ' pills left.') + ' ' +
        (day.doses ? plural(day.doses, 'dose') + ' due.' : 'No dose.');

      return '<button type="button" class="' + classes.join(' ') + '" data-date="' + date + '"' +
        ' aria-label="' + esc(label) + '" aria-pressed="' + (state.selectedDate === date) + '">' +
        '<div class="top"><span class="daynum">' + dayNum + '</span>' + todayFlag + '</div>' +
        leftHtml +
        dosesHtml +
        '<div class="bottom">' + flagHtml + '</div>' +
      '</button>';
    }).join('');

    $('#grid').innerHTML = html;
    renderLegend(m);
  }

  function renderDayPanel(m) {
    var panel = $('#day-panel');
    if (!m || !state.selectedDate) {
      panel.classList.add('hidden');
      panel.innerHTML = '';
      return;
    }

    var today = C.todayStr();
    var date = state.selectedDate;
    var info = C.computeDays(m, date, date, today);
    var day = info.days[date];
    if (!day) {
      panel.classList.add('hidden');
      panel.innerHTML = '';
      return;
    }

    var perDose = C.pillsPerDoseOf(m);
    var count = C.countOf(m);
    panel.classList.remove('hidden');

    var chips = [];
    if (day.isToday) chips.push('<span class="chip today">Today</span>');
    if (day.beforeCount) chips.push('<span class="chip">Before count</span>');
    if (day.status === 'taken') chips.push('<span class="chip taken">Taken</span>');
    else if (day.status === 'missed') chips.push('<span class="chip missed">' + (day.isFuture ? 'Skipped' : 'Missed') + '</span>');
    if (day.empty) chips.push('<span class="chip empty">Bottle empty</span>');
    else if (day.low) chips.push('<span class="chip low">Low supply</span>');

    var leftText = day.beforeCount ? '\u2014' : plural(day.left, 'pill');

    var doseText = 'No dose scheduled';
    if (day.doses > 0) {
      doseText = perDose > 1
        ? plural(day.doses, 'dose') + ' (' + plural(day.pillsPlanned, 'pill') + ')'
        : plural(day.doses, 'dose');
    }

    var statusText;
    if (day.doses === 0) statusText = 'Nothing to take';
    else if (day.status === 'taken') statusText = 'Marked as taken';
    else if (day.status === 'missed') statusText = day.isFuture ? 'Skipped' : 'Marked as missed';
    else if (day.beforeCount) statusText = 'Not tracked';
    else if (day.isToday) statusText = 'Not marked yet';
    else if (day.isFuture) statusText = 'Planned';
    else statusText = 'Assumed taken';

    var actionsHtml = '';
    if (day.doses > 0 && !day.beforeCount) {
      var missedLabel = day.isFuture ? 'Skip this dose' : 'Mark as missed';
      // Only one button is highlighted: the current mark, or "taken" when unmarked.
      var takenClass = day.status === 'missed' ? '' : 'primary';
      var missedClass = day.status === 'missed' ? 'primary' : '';
      actionsHtml =
        '<div class="actions">' +
          '<button type="button" class="btn ' + takenClass + '" data-mark="taken">Mark as taken</button>' +
          '<button type="button" class="btn ' + missedClass + '" data-mark="missed">' + missedLabel + '</button>' +
          (day.status ? '<button type="button" class="btn" data-mark="">Clear mark</button>' : '') +
        '</div>';
    }

    var hint;
    if (day.beforeCount) {
      hint = 'This day is before the last bottle count' + (count.date ? ' (' + fmtShort(count.date) + ')' : '') +
        '. Days before the count do not show bottle amounts. Enter a count dated on or before this day to track it.';
    } else if (day.doses === 0) {
      hint = 'No dose is scheduled for this day.';
    } else if (day.status === null) {
      if (day.isFuture) hint = 'This dose is planned. If it is not taken, its pills stay in the bottle. Mark it as skipped to keep its pills in the numbers.';
      else if (day.isToday) hint = 'This dose counts as taken in the numbers until you mark it as missed.';
      else hint = 'Days without a mark count as taken. Mark the dose as missed if it was not taken.';
    } else if (day.status === 'missed') {
      hint = day.isFuture
        ? 'Skipped doses keep their pills in the bottle. The run-out date moves later.'
        : 'Missed doses keep their pills in the bottle. Days after this one use the pills that were not taken.';
    } else {
      hint = 'Taken doses come off the bottle on this day.';
    }

    panel.innerHTML =
      '<div class="panel-head">' +
        '<h3>' + esc(fmtLong(date)) + '</h3>' +
        '<button type="button" class="close-btn" data-panel-close aria-label="Close details">\u00d7</button>' +
      '</div>' +
      '<div class="chips">' + chips.join('') + '</div>' +
      '<dl class="facts">' +
        '<div class="row"><dt>Pills left at end of day</dt><dd>' + esc(leftText) + '</dd></div>' +
        '<div class="row"><dt>Doses due</dt><dd>' + esc(doseText) + '</dd></div>' +
        '<div class="row"><dt>What happened</dt><dd>' + esc(statusText) + '</dd></div>' +
        (!day.beforeCount && day.doses > 0
          ? '<div class="row"><dt>Pills taken this day</dt><dd>' + day.pillsTaken + ' of ' + day.pillsPlanned + '</dd></div>'
          : '') +
      '</dl>' +
      actionsHtml +
      '<p class="hint">' + esc(hint) + '</p>';
  }

  // ---------- actions ----------

  function markDay(date, mark) {
    var p = patient();
    var m = med();
    if (!p || !m) return;
    var idx = -1;
    p.medications.forEach(function (x, i) { if (x.id === m.id) idx = i; });
    if (idx < 0) return;
    p.medications[idx] = C.withStatus(m, date, mark || null);
    persist();
    render();
  }

  // ---------- dialogs ----------

  function openPatientDialog(id) {
    editingPatientId = id || null;
    var p = null;
    if (id) {
      state.data.patients.forEach(function (x) { if (x.id === id) p = x; });
    }
    $('#patient-dialog-title').textContent = p ? 'Edit patient' : 'Add patient';
    $('#patient-name').value = p ? p.name : '';
    $('#patient-note').value = p ? p.note : '';
    $('#patient-error').textContent = '';
    $('#patient-remove').classList.toggle('hidden', !p);
    $('#patient-dialog').showModal();
    $('#patient-name').focus();
  }

  function submitPatientForm(event) {
    event.preventDefault();
    var name = $('#patient-name').value.trim();
    var note = $('#patient-note').value.trim();
    if (!name) {
      $('#patient-error').textContent = 'Enter a name for the patient.';
      return;
    }
    if (editingPatientId) {
      state.data.patients.forEach(function (p) {
        if (p.id === editingPatientId) {
          p.name = name;
          p.note = note;
        }
      });
    } else {
      var created = { id: uid('pat'), name: name, note: note, medications: [] };
      state.data.patients.push(created);
      state.patientId = created.id;
      state.medId = null;
      state.selectedDate = null;
      state.month = C.monthOf(C.todayStr());
    }
    persist();
    $('#patient-dialog').close();
    render();
  }

  function removePatient() {
    var p = null;
    state.data.patients.forEach(function (x) { if (x.id === editingPatientId) p = x; });
    if (!p) return;
    var ok = window.confirm('Remove ' + p.name + ' and all of their medications? This cannot be undone.');
    if (!ok) return;
    state.data.patients = state.data.patients.filter(function (x) { return x.id !== p.id; });
    state.patientId = null;
    state.medId = null;
    state.selectedDate = null;
    persist();
    $('#patient-dialog').close();
    render();
  }

  function renderWeekdayPicker(selected) {
    $('#med-weekdays').innerHTML = WEEK_ORDER.map(function (d) {
      var on = selected.indexOf(d) !== -1;
      return '<label class="' + (on ? 'on' : '') + '">' +
        '<input type="checkbox" value="' + d + '"' + (on ? ' checked' : '') + '>' +
        DAY_SHORT[d] + '</label>';
    }).join('');
  }

  function toggleScheduleRows() {
    var type = $('#med-type').value;
    $('#row-daily').classList.toggle('hidden', type !== 'daily');
    $('#row-weekly').classList.toggle('hidden', type !== 'weekly');
    $('#row-interval').classList.toggle('hidden', type !== 'interval');
  }

  function updateRefillLabel() {
    $('#med-refill-label').textContent =
      $('#med-refill-mode').value === 'count' ? 'Pills left' : 'Days of supply';
  }

  function renderHistory(listSel, wrapSel, counts, current) {
    var wrap = $(wrapSel);
    var list = $(listSel);
    var sorted = (counts || []).slice().sort(function (a, b) {
      return a.date < b.date ? -1 : a.date > b.date ? 1 : 0;
    });
    if (!sorted.length) {
      wrap.classList.add('hidden');
      list.innerHTML = '';
      return;
    }
    wrap.classList.remove('hidden');
    list.innerHTML = sorted.map(function (c) {
      var isCurrent = current && c.date === current.date && Number(c.amount) === Number(current.amount);
      return '<li class="' + (isCurrent ? 'current' : '') + '">' +
        '<span>' + esc(fmtShort(c.date)) + '</span>' +
        '<span>' + esc(plural(c.amount, 'pill')) + (isCurrent ? ' \u00b7 current' : '') + '</span>' +
      '</li>';
    }).join('');
  }

  function openMedDialog(id) {
    var p = patient();
    if (!p) return;
    editingMedId = id || null;
    var m = null;
    if (id) p.medications.forEach(function (x) { if (x.id === id) m = x; });

    var today = C.todayStr();
    var countDate = m && C.isDateStr(m.count.date) ? m.count.date : today;
    var s = m ? m.schedule : {
      type: 'daily', dosesPerDay: 1, pillsPerDose: 1,
      days: [C.weekday(today)], everyNDays: 2, anchorDate: today
    };
    var r = m ? C.refillOf(m) : { mode: 'days', value: 5 };

    $('#med-dialog-title').textContent = m ? 'Edit medication' : 'Add medication';
    $('#med-name').value = m ? m.name : '';
    $('#med-start').value = m ? m.startAmount : 30;
    $('#med-count').value = m ? m.count.amount : 30;
    $('#med-count-date').value = countDate;
    $('#med-type').value = s.type;
    $('#med-pills-per-dose').value = s.pillsPerDose || 1;
    $('#med-doses-per-day').value = s.dosesPerDay || 1;
    $('#med-interval-days').value = s.everyNDays || 2;
    $('#med-anchor').value = C.isDateStr(s.anchorDate) ? s.anchorDate : countDate;
    renderWeekdayPicker(s.type === 'weekly' && s.days.length ? s.days : [C.weekday(countDate)]);
    $('#med-refill-mode').value = r.mode;
    $('#med-refill-value').value = r.value;
    $('#med-count-note').textContent = m
      ? 'Last count: ' + plural(m.count.amount, 'pill') + ' on ' + (m.count.date ? fmtShort(m.count.date) : 'no date') +
        '. Change it here to record a new count and recalculate from that date.'
      : 'The count date is the day the bottle had this many pills.';
    renderHistory('#med-history', '#med-history-wrap', m ? m.counts : [], m ? m.count : null);
    $('#med-remove').classList.toggle('hidden', !m);
    $('#med-error').textContent = '';
    toggleScheduleRows();
    updateRefillLabel();
    $('#med-dialog').showModal();
    $('#med-name').focus();
  }

  function submitMedForm(event) {
    event.preventDefault();
    var p = patient();
    if (!p) return;
    var err = $('#med-error');
    var fail = function (msg) { err.textContent = msg; };

    var name = $('#med-name').value.trim();
    var startAmount = toInt($('#med-start').value);
    var countAmount = toInt($('#med-count').value);
    var countDate = $('#med-count-date').value;
    var type = $('#med-type').value;
    var pillsPerDose = toInt($('#med-pills-per-dose').value);
    var dosesPerDay = toInt($('#med-doses-per-day').value);
    var intervalDays = toInt($('#med-interval-days').value);
    var anchorDate = $('#med-anchor').value;
    var refillMode = $('#med-refill-mode').value;
    var refillValue = toInt($('#med-refill-value').value);
    var days = type === 'weekly'
      ? $$('#med-weekdays input:checked').map(function (input) { return Number(input.value); })
      : [];

    if (!name) { fail('Enter a name for the medication.'); return; }
    if (pillsPerDose === null || pillsPerDose < 1) { fail('Pills per dose must be a whole number of 1 or more.'); return; }
    if (type === 'daily' && (dosesPerDay === null || dosesPerDay < 1)) { fail('Doses per day must be a whole number of 1 or more.'); return; }
    if (type === 'weekly' && days.length === 0) { fail('Pick at least one day of the week.'); return; }
    if (type === 'interval' && (intervalDays === null || intervalDays < 1)) { fail('Enter the number of days between doses (1 or more).'); return; }
    if (type === 'interval' && !C.isDateStr(anchorDate)) { fail('Enter a valid first dose date.'); return; }
    if (startAmount === null) { fail('Pills in a full bottle must be a whole number of 0 or more.'); return; }
    if (countAmount === null) { fail('Pills in the bottle now must be a whole number of 0 or more.'); return; }
    if (!C.isDateStr(countDate)) { fail('Enter a valid date for the bottle count.'); return; }
    if (refillValue === null) { fail('The low supply number must be a whole number of 0 or more.'); return; }

    var schedule;
    if (type === 'daily') schedule = { type: 'daily', dosesPerDay: dosesPerDay, pillsPerDose: pillsPerDose };
    else if (type === 'weekly') schedule = { type: 'weekly', days: days, pillsPerDose: pillsPerDose };
    else schedule = { type: 'interval', everyNDays: intervalDays, pillsPerDose: pillsPerDose, anchorDate: anchorDate };
    var refill = { mode: refillMode, value: refillValue };

    var existing = null;
    if (editingMedId) p.medications.forEach(function (x) { if (x.id === editingMedId) existing = x; });

    var savedId;
    if (existing) {
      var countChanged = existing.count.amount !== countAmount || existing.count.date !== countDate;
      var updated = Object.assign({}, existing, { name: name, startAmount: startAmount, schedule: schedule, refill: refill });
      if (countChanged) updated = C.withCount(updated, countAmount, countDate, new Date().toISOString());
      p.medications = p.medications.map(function (x) { return x.id === existing.id ? updated : x; });
      savedId = existing.id;
    } else {
      var created = {
        id: uid('med'),
        name: name,
        startAmount: startAmount,
        count: { amount: countAmount, date: countDate },
        counts: [{ amount: countAmount, date: countDate, recordedAt: new Date().toISOString() }],
        schedule: schedule,
        refill: refill,
        events: {}
      };
      p.medications.push(created);
      savedId = created.id;
      goToTodayView();
    }

    state.medId = savedId;
    persist();
    $('#med-dialog').close();
    render();
  }

  function removeMedication() {
    var p = patient();
    if (!p || !editingMedId) return;
    var target = null;
    p.medications.forEach(function (x) { if (x.id === editingMedId) target = x; });
    if (!target) return;
    var ok = window.confirm('Remove ' + target.name + '? Its schedule, marks and bottle count history will be deleted.');
    if (!ok) return;
    p.medications = p.medications.filter(function (x) { return x.id !== target.id; });
    state.medId = null;
    state.selectedDate = null;
    persist();
    $('#med-dialog').close();
    render();
  }

  function openCountDialog() {
    var m = med();
    if (!m) return;
    $('#count-amount').value = m.count.amount;
    $('#count-date').value = C.todayStr();
    $('#count-note').textContent = 'Last count: ' + plural(m.count.amount, 'pill') + ' on ' +
      (m.count.date ? fmtShort(m.count.date) : 'no date') + '. Enter the number of pills in the bottle now.';
    $('#count-error').textContent = '';
    renderHistory('#count-history', '#count-history-wrap', m.counts, m.count);
    $('#count-dialog').showModal();
    $('#count-amount').focus();
    $('#count-amount').select();
  }

  function submitCountForm(event) {
    event.preventDefault();
    var p = patient();
    var m = med();
    if (!p || !m) return;
    var errorel = $('#count-error');
    var amount = toInt($('#count-amount').value);
    var date = $('#count-date').value;
    if (amount === null) { errorel.textContent = 'Pills in the bottle must be a whole number of 0 or more.'; return; }
    if (!C.isDateStr(date)) { errorel.textContent = 'Enter a valid date.'; return; }

    var updated = C.withCount(m, amount, date, new Date().toISOString());
    p.medications = p.medications.map(function (x) { return x.id === m.id ? updated : x; });
    state.month = C.monthOf(date);
    state.selectedDate = date;
    persist();
    $('#count-dialog').close();
    render();
  }

  // ---------- events ----------

  function bindEvents() {
    $('#patient-select').addEventListener('change', function (e) {
      state.patientId = e.target.value || null;
      state.medId = null;
      ensureSelection();
      goToTodayView();
      render();
    });

    $('#med-select').addEventListener('change', function (e) {
      state.medId = e.target.value || null;
      goToTodayView();
      render();
    });

    $('#btn-add-patient').addEventListener('click', function () { openPatientDialog(null); });
    $('#btn-edit-patient').addEventListener('click', function () {
      if (patient()) openPatientDialog(state.patientId);
    });
    $('#btn-add-med').addEventListener('click', function () { openMedDialog(null); });
    $('#btn-edit-med').addEventListener('click', function () {
      if (med()) openMedDialog(state.medId);
    });
    $('#btn-new-count').addEventListener('click', openCountDialog);

    $('#btn-prev').addEventListener('click', function () {
      state.month = C.addMonths(state.month, -1);
      render();
    });
    $('#btn-next').addEventListener('click', function () {
      state.month = C.addMonths(state.month, 1);
      render();
    });
    $('#btn-today').addEventListener('click', function () {
      goToTodayView();
      render();
    });

    $('#grid').addEventListener('click', function (e) {
      var cell = e.target.closest ? e.target.closest('.day-cell') : null;
      if (!cell || !cell.dataset.date) return;
      state.selectedDate = cell.dataset.date;
      render();
    });

    $('#day-panel').addEventListener('click', function (e) {
      if (e.target.closest('[data-panel-close]')) {
        state.selectedDate = null;
        render();
        return;
      }
      var btn = e.target.closest('[data-mark]');
      if (btn && state.selectedDate) markDay(state.selectedDate, btn.dataset.mark);
    });

    // Delegated clicks: empty-state buttons, alert buttons and dialog close buttons.
    document.addEventListener('click', function (e) {
      var actionBtn = e.target.closest('[data-action]');
      if (actionBtn) {
        var action = actionBtn.dataset.action;
        if (action === 'add-patient') openPatientDialog(null);
        else if (action === 'add-med') openMedDialog(null);
        else if (action === 'new-count') openCountDialog();
        return;
      }
      var closeBtn = e.target.closest('[data-close]');
      if (closeBtn) {
        var dlg = document.getElementById(closeBtn.dataset.close);
        if (dlg && dlg.open) dlg.close();
      }
    });

    $('#patient-form').addEventListener('submit', submitPatientForm);
    $('#patient-remove').addEventListener('click', removePatient);
    $('#med-form').addEventListener('submit', submitMedForm);
    $('#med-remove').addEventListener('click', removeMedication);
    $('#count-form').addEventListener('submit', submitCountForm);

    $('#med-type').addEventListener('change', function () {
      toggleScheduleRows();
      if ($('#med-type').value === 'interval' && !$('#med-anchor').value) {
        $('#med-anchor').value = $('#med-count-date').value || C.todayStr();
      }
    });
    $('#med-refill-mode').addEventListener('change', updateRefillLabel);
    $('#med-weekdays').addEventListener('change', function (e) {
      var box = e.target;
      if (box && box.type === 'checkbox' && box.parentElement) {
        box.parentElement.classList.toggle('on', box.checked);
      }
    });
    $('#med-count-date').addEventListener('change', function () {
      // Keep a never-touched "first dose date" in step with the count date.
      var anchor = $('#med-anchor');
      if (anchor.dataset.touched !== '1') anchor.value = $('#med-count-date').value;
    });
    $('#med-anchor').addEventListener('input', function () {
      $('#med-anchor').dataset.touched = '1';
    });
  }

  // ---------- start ----------

  async function init() {
    bindEvents();

    try {
      state.data = normalizeData(await api.loadData());
    } catch (err) {
      state.data = { version: 1, patients: [] };
    }

    try {
      var info = await api.appInfo();
      if (info && info.dataPath) $('#footer-path').textContent = info.dataPath;
    } catch (err2) {
      /* footer path is optional */
    }

    ensureSelection();
    if (med()) goToTodayView();
    render();
  }

  init();
})();

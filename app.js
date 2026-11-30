// Full Cycle Laundry Repair — Work Order Creation page logic.
// Loaded by index.html after config.js.
// This page is a verbatim port of the "Create a Work Order" tab of the
// four-tab Full Cycle Plus Work Orders app (client/src/App.tsx, CreateView
// + DayScheduleNote in ~/workspace/ts-spaces/full-cycle-plus-work-orders-app).
// Same fields, same order, same labels and placeholders, same validation,
// same city -> ZIP autofill, same submit button, same day-schedule note.
// Differences from the tab, and only these: the page has no tab bar (it IS
// the Create tab), and on success it shows a short confirmation instead of
// opening the work-order detail (a public page has no detail view).
// No code is issued from this page — exactly like the tab, it passes empty
// code inputs, and the server creates the job unassigned with no code; a
// code is generated later from the work order detail / admin side.
// Pure functions are exposed on window.FCPCreate so they can be tested
// headlessly; DOM wiring only runs when `document` exists.
(function (global) {
  'use strict';

  var CFG = (global.FCP_CONFIG || {});

  function trim(v) { return (v === undefined || v === null) ? '' : String(v).trim(); }

  // --- City -> ZIP autofill, copied verbatim from the app's Create tab ----
  // Typing a known city autofills the state (MI) and ZIP. Always editable.
  // Only overwrites the ZIP while it's empty or still holding the last
  // autofill — never stomps a ZIP typed by hand.
  var CITY_ZIP = {
    'waterford': '48329', 'oxford': '48371', 'auburn hills': '48326',
    'pontiac': '48341', 'lake orion': '48362', 'clarkston': '48346',
    'rochester': '48307', 'rochester hills': '48309', 'troy': '48083',
    'bloomfield hills': '48304', 'west bloomfield': '48324',
    'farmington hills': '48336', 'novi': '48375', 'holly': '48442',
    'ortonville': '48462', 'davisburg': '48350', 'white lake': '48383',
    'milford': '48380', 'highland': '48356', 'grand blanc': '48439',
    'fenton': '48430', 'lapeer': '48446', 'almont': '48003',
    'romeo': '48065', 'utica': '48317', 'shelby township': '48315',
    'sterling heights': '48310', 'royal oak': '48067', 'birmingham': '48009',
    'clawson': '48017', 'berkley': '48072', 'ferndale': '48220',
    'hazel park': '48030', 'madison heights': '48071', 'southfield': '48075',
    'livonia': '48150', 'plymouth': '48170', 'canton': '48187',
    'northville': '48167', 'brighton': '48116', 'howell': '48843',
    'fowlerville': '48836'
  };

  var ZIP_CITY = {};
  Object.keys(CITY_ZIP).forEach(function (c) {
    var z = CITY_ZIP[c];
    if (!ZIP_CITY[z]) ZIP_CITY[z] = c.replace(/\b\w/g, function (m) { return m.toUpperCase(); });
  });
  // ZIP -> city name, or '' when the ZIP is not in the Michigan lookup.
  function zipToCity(zip) { return ZIP_CITY[trim(zip)] || ''; }

  // Returns { zip, state, autoZip } after a city change, given the current
  // zip and the last autofill value. Pure version of the tab's onCityChange.
  function cityChange(city, zip, autoZip) {
    var hit = CITY_ZIP[trim(city).toLowerCase()];
    if (!hit) return { zip: zip, state: null, autoZip: autoZip };
    var nextZip = zip;
    var nextAuto = autoZip;
    if (!zip || zip === autoZip) { nextZip = hit; nextAuto = hit; }
    return { zip: nextZip, state: 'MI', autoZip: nextAuto };
  }

  // --- "9:00 AM" -> minutes since midnight, or null. Verbatim from the app.
  function parseTimeToMinutes(t) {
    var m = trim(t).match(/^(\d{1,2})(?::(\d{2}))?\s*(AM|PM)?$/i);
    if (!m) return null;
    var h = parseInt(m[1] || '', 10);
    var mins = m[2] ? parseInt(m[2], 10) : 0;
    var ap = (m[3] || '').toUpperCase();
    if (isNaN(h) || isNaN(mins)) return null;
    if (ap === 'PM' && h < 12) h += 12;
    if (ap === 'AM' && h === 12) h = 0;
    return h * 60 + mins;
  }

  // A 2-hour block ("8:00-10:00 AM", or the backend v2.9 en-dash form
  // "9:00–11:00 AM") -> { start, end } minutes since midnight; a plain
  // time ("9:00 AM") -> { start, end: start + 120 }.
  function parseTimeBlock(t) {
    if (!trim(t)) return null;
    var parts = String(t).split(/[–—-]/);
    /* The AM/PM designator sits on the end half ("2:00-4:00 PM") — the
       start half inherits it, or the end inherits the start's. */
    var apOf = function (x) { var m = String(x).match(/([AP]M)\s*$/i); return m ? m[1].toUpperCase() : ''; };
    var startPart = parts[0], endPart = parts.length > 1 ? parts[1] : '';
    if (!apOf(startPart) && apOf(endPart)) startPart = startPart + ' ' + apOf(endPart);
    if (!apOf(endPart) && apOf(startPart)) endPart = endPart + ' ' + apOf(startPart);
    var start = parseTimeToMinutes(startPart);
    if (start === null) return null;
    var end = endPart ? parseTimeToMinutes(endPart) : null;
    return { start: start, end: (end !== null && end > start) ? end : start + 120 };
  }

  // ISO timestamp from the backend's calendar events -> "9:00 AM".
  // Calendar events are Michigan (Eastern) times: the Advanced path
  // returns dateTime with a -05:00/-04:00 offset and the CalendarApp
  // fallback returns UTC (.toISOString()). Either way the wall clock
  // that matters is Eastern, NOT the viewer's local timezone — the
  // old getHours() version shifted every block by the viewer's UTC
  // offset (a UTC viewer saw an 8 AM ET event as 1 PM, which broke
  // the day note / busy-block merge tests and would mis-block slots
  // for any customer outside ET). Format the instant in
  // America/Detroit so the result is identical in every timezone
  // (and EST/EDT is handled by the zone, not a hardcoded offset).
  function isoToTimeText(iso) {
    if (!iso) return '';
    var d = new Date(iso);
    if (isNaN(d.getTime())) return '';
    try {
      return new Intl.DateTimeFormat('en-US', {
        timeZone: 'America/Detroit', hour: 'numeric', minute: '2-digit', hour12: true
      }).format(d);
    } catch (e) {
      var h = d.getHours();
      var ap = h >= 12 ? 'PM' : 'AM';
      var h12 = h % 12; if (h12 === 0) h12 = 12;
      var mm = d.getMinutes();
      return h12 + ':' + (mm < 10 ? '0' : '') + mm + ' ' + ap;
    }
  }

  // --- Appointment block display (James, Nov 7, 2026) ----------------------
  // The customer books a 2-hour window, not a sharp arrival time, so
  // everywhere an appointment shows, display the block: start to
  // start+2h, e.g. "9:00–11:00 AM". Stored times are block starts
  // (8, 10, 12, 2, 4, 6); a time off a block boundary still shows
  // start–start+2h — never invent a different block. A value that is
  // already a block ("8:00-10:00 AM") renders as-is, normalised.
  function minutesToTimeText(mins) {
    var h = Math.floor(mins / 60) % 24;
    var m = mins % 60;
    var ap = h >= 12 ? 'PM' : 'AM';
    var h12 = h % 12; if (h12 === 0) h12 = 12;
    return h12 + ':' + (m < 10 ? '0' : '') + m + ' ' + ap;
  }
  function displayAppointmentBlock(t) {
    var s = trim(t);
    if (!s) return '';
    var blk = parseTimeBlock(s);
    if (!blk) return s;
    var startTxt = minutesToTimeText(blk.start);
    var endTxt = minutesToTimeText(blk.end);
    if (startTxt.slice(-2) === endTxt.slice(-2)) return startTxt.slice(0, -3) + '–' + endTxt;
    return startTxt + '–' + endTxt;
  }
  // "2026-11-07" (or any parseable date) -> "Sat, Nov 7, 2026".
  // Never the raw Date string. Unparseable input passes through.
  function formatApptDate(d) {
    var s = trim(d);
    if (!s) return '';
    var m = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
    var dt = m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : new Date(s);
    if (isNaN(dt.getTime())) return s;
    return dt.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' });
  }
  // Full appointment display: "Sat, Nov 7, 2026 9:00–11:00 AM".
  // Either half may be missing; '' when both are.
  function displayAppointment(dateText, timeText) {
    var d = formatApptDate(dateText);
    var t = displayAppointmentBlock(timeText);
    return [d, t].filter(function (x) { return x; }).join(' ');
  }

  // --- Validation ----------------------------------------------------------
  // Mandatory: first name, last name, phone, street address, city, state,
  // zip, problem. Email is optional — UNLESS Email is the preferred
  // contact (DD4 Problem 13, Track E): an email-pref order with no email
  // is a dead end, so submit is blocked with a clear message instead of
  // silently filing it or silently switching the customer to Text.
  // Returns the first failing message, or ''.
  function validateForm(d) {
    if (!trim(d.firstName) || !trim(d.lastName)) return 'First and last name are required.';
    if (!trim(d.phone)) return 'Phone number is required.';
    if (phoneDigits(d.phone).length < 10) return 'Enter a valid phone number with at least 10 digits.';
    if (!trim(d.street)) return 'Street address is required.';
    if (!trim(d.city)) return 'City is required.';
    if (!trim(d.state)) return 'State is required.';
    if (!trim(d.zip)) return 'Zip is required.';
    if (!trim(d.problem)) return 'Problem is required.';
    if (d.preferredContact === 'Email' && !trim(d.email)) return 'Add an email address, or switch your preferred contact to Text.';
    var schedErr = validateSchedule(d.scheduledDate, d.scheduledTime);
    if (schedErr) return schedErr;
    return '';
  }

  // Today's date in local time (YYYY-MM-DD) — whatever day the customer
  // opens the page, not a fixed date. Pure, so it can be tested headlessly.
  function todayLocalISO() {
    var n = new Date();
    var m = String(n.getMonth() + 1).padStart(2, '0');
    var d = String(n.getDate()).padStart(2, '0');
    return n.getFullYear() + '-' + m + '-' + d;
  }

  // Tomorrow's date in local time (YYYY-MM-DD). The earliest
  // bookable day (no same-day appointments, James, Nov 14, 2026) —
  // the date picker's min and default, so the calendar rolls forward.
  function tomorrowLocalISO() {
    var n = new Date();
    var t = new Date(n.getFullYear(), n.getMonth(), n.getDate() + 1);
    var m = String(t.getMonth() + 1).padStart(2, '0');
    var d = String(t.getDate()).padStart(2, '0');
    return t.getFullYear() + '-' + m + '-' + d;
  }

  // DD4 Problems 7/12/13 (Track E) — schedule + phone validation,
  // mirroring the server (woValidateSchedule / woPhoneDigits in Code.gs)
  // with the same messages. A date in the past is rejected, TODAY is
  // rejected outright (no same-day appointments — earliest bookable
  // day is tomorrow), and an empty date or time is rejected — so a
  // fully busy day can no longer submit with scheduledTime '' (the
  // time select is cleared by applyTimeOptions when every block is
  // busy, and validateForm now stops that submit).
  function phoneDigits(v) { return trim(v).replace(/[^0-9]/g, ''); }
  function validateSchedule(date, time, dateMsg) {
    var d = trim(date), t = trim(time);
    if (!d) return dateMsg || 'Pick a date.';
    if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) return 'Pick a valid date (YYYY-MM-DD).';
    if (d < todayLocalISO()) return 'That date is in the past — pick tomorrow or a later date.';
    if (d === todayLocalISO()) return 'Same-day appointments are not available — pick tomorrow or a later date.';
    if (!t) return 'Pick a 2-hour time block.';
    var blk = parseTimeBlock(t);
    if (!blk) return 'Pick a valid 2-hour time block.';
    return '';
  }
  // True when every 2-hour block that day is busy — the fully-busy day
  // the submit handler names explicitly instead of failing generically.
  function allBlocksBusy(busyBlocks) {
    var b = busyBlocks || {};
    return TIME_BLOCKS.every(function (blk) { return !!b[blk]; });
  }

  // --- Platform terms (audit item 26, Nov 8, 2026) -------------------------
  // Bookers have no signup and no login, so the Plus platform terms are
  // agreed HERE, on the creation form, alongside the job agreement (which
  // is signed separately on agreement.html after booking, via the
  // appointment confirmation link). Mirrors agreement.js exactly:
  // checkbox + typed name + drawn signature, all three, or nothing is
  // sent. Signature rules mirror the backend's woValidateSignatureImage
  // (PNG/JPEG data URL, non-empty payload, max 48,000 chars).
  // WORDING IS PROVISIONAL (audit item 27): the text on the form is drawn
  // from the current AGREEMENT-TEXT-v2026-11-06.txt and the decided
  // two-layer model; the final platform-terms wording lands with the
  // item-27 reword. The field names below are the contract for the
  // backend half: createWorkOrder must persist them — v2.13 ignores
  // unknown fields, so until the backend records them the consent travels
  // in the payload (and in the demo-mode local record) but is not stored
  // server-side. See connect-add-execution-2026-11-08.md.
  function validatePlatformSignatureImage(dataUrl, hasInk) {
    if (!hasInk) return { ok: false, error: 'Please sign in the signature box.' };
    if (!dataUrl || typeof dataUrl !== 'string') return { ok: false, error: 'Please sign in the signature box.' };
    if (dataUrl.length > 48000) return { ok: false, error: 'Signature image is too large. Please sign again with a smaller signature.' };
    if (!/^data:image\/(png|jpeg);base64,/.test(dataUrl)) return { ok: false, error: 'Signature image must be a PNG or JPEG.' };
    var payload = dataUrl.split(',')[1] || '';
    if (payload.length < 20) return { ok: false, error: 'Signature looks empty — please sign in the signature box.' };
    return { ok: true };
  }
  function validatePlatformTerms(input) {
    if (!input || input.platformTermsConsent !== true) return { ok: false, error: 'Please tick “I agree to the Full Cycle Laundry Repair platform terms” to continue.' };
    if (!trim(input.platformTermsSignatureName)) return { ok: false, error: 'Please type your full name to sign the platform terms.' };
    var sig = validatePlatformSignatureImage(input.platformTermsSignatureImage, !!input.platformTermsHasInk);
    if (!sig.ok) return sig;
    return { ok: true };
  }

  // --- Preferred contact method (v23: Text / Email tiles, one pick) ---
  // Two clickable tiles; the selected tile is orange, the other fades to
  // green. Tapping a tile picks that method. Default is Text.
  function setPrefTiles(v) {
    if (typeof document === 'undefined') return;
    var e = document.getElementById('preferred-contact-email');
    var t = document.getElementById('preferred-contact-text');
    if (!e || !t) return;
    if (v === 'Email') { e.className = 'contact-tile sel'; t.className = 'contact-tile'; }
    else { t.className = 'contact-tile sel'; e.className = 'contact-tile'; }
  }
  function preferredContactFromDom() {
    if (typeof document === 'undefined') return 'Text';
    var e = document.getElementById('preferred-contact-email');
    if (e && e.className && e.className.indexOf('sel') >= 0) return 'Email';
    return 'Text';
  }
  function wirePrefTiles() {
    if (typeof document === 'undefined') return;
    var e = document.getElementById('preferred-contact-email');
    var t = document.getElementById('preferred-contact-text');
    if (e) e.addEventListener('click', function () { setPrefTiles('Email'); });
    if (t) t.addEventListener('click', function () { setPrefTiles('Text'); });
  }

  // --- Payload for the backend createWorkOrder action ----------------------
  // Field names match the app's api.createWorkOrder call exactly, plus
  // `action` for the Apps Script backend (doPost dispatches on it).
  // Code inputs are empty, exactly like the tab: no code is issued from
  // this page — the job is created unassigned with no code.
  function buildPayload(d) {
    return {
      action: 'createWorkOrder',
      firstName: trim(d.firstName),
      lastName: trim(d.lastName),
      phone: trim(d.phone),
      email: trim(d.email),
      preferredContact: d.preferredContact === 'Email' ? 'Email' : 'Text',
      street: trim(d.street),
      city: trim(d.city),
      state: trim(d.state) || CFG.DEFAULT_STATE || 'MI',
      zip: trim(d.zip),
      accessNotes: trim(d.accessNotes),
      problem: trim(d.problem),
      applianceBrand: trim(d.applianceBrand),
      applianceModel: trim(d.applianceModel),
      applianceSerial: '', /* v22: serial no longer collected on create; stored serials on old records are untouched */
      scheduledDate: trim(d.scheduledDate),
      scheduledTime: trim(d.scheduledTime),
      /* v2.12 (bug pass L-10) — the customer's own local date, so the
       * server judges "past / today" against the customer's timezone,
       * not ET, near midnight. */
      clientToday: todayLocalISO(),
      codeSubtype: '',
      codeSource: '',
      codePropertyType: '',
      codePriority: '',
      /* Platform terms (item 26): agreed on this form, before submit.
         Sent with createWorkOrder for the backend to persist (v2.13
         ignores unknown fields — backend half still owed; see the note
         on validatePlatformTerms). Absent/empty when the caller did not
         collect them (e.g. headless tests on the old BASE shape). */
      platformTermsConsent: d.platformTermsConsent === true,
      platformTermsSignatureName: trim(d.platformTermsSignatureName),
      platformTermsSignatureImage: trim(d.platformTermsSignatureImage),
      platformTermsSignedAt: trim(d.platformTermsSignedAt)
    };
  }

  // --- localStorage (demo mode) ---------------------------------------------
  function loadSaved() {
    try {
      var raw = global.localStorage && global.localStorage.getItem(CFG.LOCAL_STORAGE_KEY || 'fcp_customer_work_orders');
      return raw ? JSON.parse(raw) : [];
    } catch (e) { return []; }
  }
  function saveLocal(record) {
    var all = loadSaved();
    all.push(record);
    try {
      global.localStorage.setItem(CFG.LOCAL_STORAGE_KEY || 'fcp_customer_work_orders', JSON.stringify(all));
    } catch (e) { /* storage unavailable — confirmation still shows */ }
    return all.length;
  }

  // --- Day schedule note, verbatim logic from the tab's DayScheduleNote ----
  // Takes the backend's getDaySchedule response (Apps Script shape:
  // workOrders[] with scheduledTime/displayId/customerName/problem, and
  // calendarEvents[] with ISO start/end, calendarSource 'host-side' or
  // 'CalendarApp') plus the picked time, and returns the HTML the tab
  // would show. Returns '' when there is nothing to show.
  var TIME_BLOCKS = ["8:00-10:00 AM", "10:00 AM-12:00 PM", "12:00-2:00 PM", "2:00-4:00 PM", "4:00-6:00 PM", "6:00-8:00 PM"];
  // --- Availability (PRIVACY — James, standing Nov 7, 2026) -----------------
  // NO personal calendar or personal information ever shows up in the Plus
  // work-order system. A scheduled date is an anonymous block of time:
  // availability comes only from the WORK calendar + booked work orders,
  // shown as anonymous free/busy 2-hour blocks — no titles, no details,
  // no names. The backend may return job/event details; this page NEVER
  // renders them. The personal calendar never collides with the business
  // calendar: only the WORK calendar (WO_CALENDAR_ID) feeds this.
  // Pure busy-block map for a getDaySchedule response: which 2-hour blocks
  // are taken by booked work orders or PERSONAL-calendar events. Free/Busy
  // ticker (James, standing Nov 7, 2026; source changed to personal calendar
  // Nov 12, 2026 — one calendar): an event marked Free never
  // blocks a slot. No titles, details or names are used here.
  function computeBusyBlocks(res) {
    var jobs = (res && res.workOrders) || [];
    var events = ((res && res.calendarEvents) || []).map(function (ev) {
      return {
        startText: ev.startText || isoToTimeText(ev.start),
        endText: ev.endText || isoToTimeText(ev.end),
        allDay: !!ev.allDay,
        free: !!ev.free
      };
    });
    var busyBlocks = {};
    TIME_BLOCKS.forEach(function (b) {
      var blk = parseTimeBlock(b);
      var busy = false;
      jobs.forEach(function (j) {
        // Backend v2.9: scheduledTime is now the block string
        // ("9:00–11:00 AM") and scheduledTimeStart carries the raw start
        // ("9:00 AM"). Prefer the start field; else take the block start
        // from the time value (parseTimeBlock handles hyphen and en-dash
        // forms). A plain start time still works as before.
        // Bug L7 (Nov 30, 2026): start-in-block only left a non-aligned
        // job's second hour showing Free (9:00–11:00 AM left 10:00 AM–
        // 12:00 PM open, server then refused DOUBLE_BOOKED) — use the
        // same [start, end) interval-overlap test as the events branch
        // below. parseTimeBlock gives a plain start time the +120 end
        // (a job is a 2-hour block), so the fallback only fires when
        // the time value itself is unparseable.
        var jb = parseTimeBlock(j.scheduledTime || '');
        var jt = parseTimeToMinutes(j.scheduledTimeStart || '');
        if (jt === null) jt = jb ? jb.start : null;
        var jEnd = jb ? jb.end : null;
        if (jt !== null && (jEnd !== null ? (jt < blk.end && jEnd > blk.start) : (jt >= blk.start && jt < blk.end))) busy = true;
      });
      events.forEach(function (e) {
        if (e.free) return;
        if (e.allDay) { busy = true; return; }
        var s = parseTimeToMinutes(e.startText || '');
        if (s === null) return;
        var en = parseTimeToMinutes(e.endText || '');
        if (en !== null ? (s < blk.end && en > blk.start) : (s >= blk.start && s < blk.end)) busy = true;
      });
      busyBlocks[b] = busy;
    });
    return busyBlocks;
  }

  // Merge consecutive busy 2-hour blocks into one display range
  // (James, Nov 13, 2026): a day-job stretch (8 AM–4 PM) shows as ONE
  // "8:00 AM–4:00 PM — Not available" block, not four separate blocked
  // 2-hour buttons. Free blocks stay individual 2-hour buttons; a lone
  // busy block renders as itself. Display-only — computeBusyBlocks
  // stays the canonical per-block busy map.
  function mergedDisplayBlocks(busyBlocks) {
    var busy = busyBlocks || {};
    var out = [];
    var i = 0;
    while (i < TIME_BLOCKS.length) {
      var b = TIME_BLOCKS[i];
      if (!busy[b]) { out.push({ label: b, busy: false, blocks: [b] }); i++; continue; }
      var j = i;
      while (j + 1 < TIME_BLOCKS.length && busy[TIME_BLOCKS[j + 1]]) j++;
      var startBlk = parseTimeBlock(TIME_BLOCKS[i]);
      var endBlk = parseTimeBlock(TIME_BLOCKS[j]);
      // A lone busy block keeps its original TIME_BLOCKS label
      // ("8:00-10:00 AM"); only a run of 2+ gets the merged range label.
      if (j === i) {
        out.push({ label: TIME_BLOCKS[i], busy: true, blocks: [TIME_BLOCKS[i]] });
        i = j + 1;
        continue;
      }
      var startTxt = minutesToTimeText(startBlk.start);
      var endTxt = minutesToTimeText(endBlk.end);
      var label = startTxt.slice(-2) === endTxt.slice(-2)
        ? startTxt.slice(0, -3) + '–' + endTxt
        : startTxt + '–' + endTxt;
      out.push({ label: label, busy: true, blocks: TIME_BLOCKS.slice(i, j + 1) });
      i = j + 1;
    }
    return out;
  }

  // Busy blocks are not selectable (James, Nov 7, 2026): disable the
  // time-select option for every busy block, and clear the pick if the
  // block just picked turned out busy. Free blocks stay selectable.
  function applyTimeOptions(res) {
    if (typeof document === 'undefined') return;
    var timeEl = document.getElementById('scheduled-time');
    if (!timeEl || !res || !res.ok) return;
    var busy = computeBusyBlocks(res);
    for (var i = 0; i < timeEl.options.length; i++) {
      var o = timeEl.options[i];
      if (!o.value) continue;
      o.disabled = !!busy[o.value];
    }
    if (timeEl.value && busy[timeEl.value]) timeEl.value = '';
  }

  // --- Available-times picker (Nov 12, 2026) --------------------------------
  // Tappable 2-hour blocks for the picked date, from the same busy-block
  // map as the day note. Free blocks are tappable; Busy blocks are
  // disabled and unpickable. Nothing is ever pre-selected — the customer
  // picks a block, and the pick fills the scheduled time field.
  // Pure HTML string so it can be tested headlessly; no names, problems,
  // or event details ever appear here, only Free/Busy per block.
  function blockPickerHtml(busyBlocks, selectedTime) {
    var busy = busyBlocks || {};
    var sel = trim(selectedTime);
    return mergedDisplayBlocks(busy).map(function (d) {
      var isSel = !d.busy && sel === d.label;
      var dataBlock = d.blocks.length === 1 ? d.blocks[0] : d.label;
      return '<button type="button" class="block-btn' + (isSel ? ' sel' : '') + '" data-block="' + dataBlock + '"' +
        (d.busy ? ' disabled' : '') + '>' + d.label + (d.busy ? ' — Not available' : '') + '</button>';
    }).join('');
  }

  // Renders the picker into #block-grid for a getDaySchedule response.
  // Hidden when there is no date yet or the schedule could not be read.
  function renderBlockPicker(res) {
    if (typeof document === 'undefined') return;
    var wrap = document.getElementById('block-picker');
    var grid = document.getElementById('block-grid');
    var timeEl = document.getElementById('scheduled-time');
    if (!wrap || !grid) return;
    if (!res || !res.ok) { wrap.style.display = 'none'; grid.innerHTML = ''; return; }
    grid.innerHTML = blockPickerHtml(computeBusyBlocks(res), timeEl ? timeEl.value : '');
    wrap.style.display = 'block';
  }

  function dayScheduleHtml(res, time) {
    if (!res || !res.ok) return '';
    var busyBlocks = computeBusyBlocks(res);
    var calendarConnected = res.calendarSource === 'CalendarApp' || res.calendarSource === 'Calendar (Advanced)';
    var anyBusy = TIME_BLOCKS.some(function (b) { return busyBlocks[b]; });
    var html = '';
    if (!anyBusy) {
      html += '<span class="ok">Nothing booked that day — all times are open.</span><br>';
    }
    html += '<div>' + mergedDisplayBlocks(busyBlocks).map(function (d) {
      return d.label + ' — ' + (d.busy ? 'Not available' : 'Free');
    }).join('<br>') + '</div>';
    if (!calendarConnected) {
      html += '<div class="muted">(Work calendar couldn\'t be read just now — showing booked work orders only.)</div>';
    }
    var block = parseTimeBlock(time || '');
    if (trim(time) && block !== null) {
      if (busyBlocks[trim(time)]) {
        html += '<div class="clash">⚠ That time is already booked — pick another time.</div>';
      } else {
        html += '<div class="ok">✓ You\'re open at ' + displayAppointmentBlock(time) + '.</div>';
      }
    }
    return html;
  }

  function fetchDaySchedule(dateStr) {
    var url = trim(CFG.BACKEND_URL) + '?action=getDaySchedule&date=' + encodeURIComponent(dateStr || '');
    if (CFG.WO_API_KEY) url += '&apiKey=' + encodeURIComponent(CFG.WO_API_KEY);
    return global.fetch(url).then(function (r) { return r.json(); });
  }

  // --- Submit ---------------------------------------------------------------
  // Returns a Promise resolving to a confirmation object. In demo mode the
  // submission is saved to localStorage, marked not-sent, and NO work-order
  // number or code is invented — the backend issues the number when the job
  // is filed. In live mode it POSTs createWorkOrder to the backend; the
  // backend's own displayId / creationCode / agreementToken are used as
  // returned (creationCode is null here — no code is issued from this page).
  // The Appointment Confirmation contact message is auto-sent by the
  // backend right after the job is filed (v21): by the customer's
  // preferred contact method. Email flips to sent only after MailApp
  // succeeds; a text comes back ready_text with the exact SMS body —
  // James sends it from his phone, and it is never marked sent by the
  // backend. v2.12 (bug pass H-1): this page used to POST
  // sendContactMessage for the same stage right after create, so
  // every email-preference customer got the confirmation twice. No
  // second send — the create response carries the confirmation's
  // final status (sendStatus) and whether it went out
  // (confirmationSent); that is the source of truth.
  function submitWorkOrder(d) {
    var err = validateForm(d);
    if (err) return Promise.resolve({ ok: false, error: err });
    /* Platform terms (item 26): enforced whenever the caller collected
       them — the form's submit handler always does (create mode). The
       check is conditional only so headless callers on the old shape
       (no platform-terms fields at all) keep their old behaviour; a
       caller that presents the fields must present them complete. */
    if (d.platformTermsConsent !== undefined || d.platformTermsSignatureName !== undefined || d.platformTermsSignatureImage !== undefined) {
      var pt = validatePlatformTerms(d);
      if (!pt.ok) return Promise.resolve({ ok: false, error: pt.error });
    }
    var payload = buildPayload(d);

    if (!trim(CFG.BACKEND_URL)) {
      var record = { payload: payload, savedAt: new Date().toISOString(), sentToBackend: false };
      saveLocal(record);
      return Promise.resolve({
        ok: true, mode: 'demo', displayId: null, creationCode: null, workOrderCode: null,
        agreementToken: null, sentToBackend: false,
        confirmationMessage: 'queued — ready, not sent yet',
        record: record
      });
    }

    var body = Object.assign({}, payload);
    if (CFG.WO_API_KEY) body.apiKey = CFG.WO_API_KEY;
    return global.fetch(trim(CFG.BACKEND_URL), {
      method: 'POST', headers: { 'Content-Type': 'text/plain' },
      body: JSON.stringify(body)
    }).then(function (r) { return r.json(); }).then(function (res) {
      if (!res || !res.ok) throw new Error((res && res.error) || 'Backend returned an error.');
      var wo = res.workOrder || {};
      var result = {
        ok: true, mode: 'live',
        displayId: wo.displayId || wo.id || null,
        creationCode: wo.creationCode || wo.creation_code || null,
        workOrderCode: wo.workOrderCode || wo.work_order_code || null,
        agreementToken: wo.agreementToken || wo.agreement_token || null,
        sentToBackend: true,
        confirmationMessage: 'queued — ready, not sent yet',
        sendStatus: null,
        record: wo
      };
      /* Code first: the confirmation must show the order by its code
         from the start — fill a missing code (re-read by lookup key)
         before the confirmation send/render below. */
      return fillMissingCode(result, result.displayId, result.agreementToken).then(function (filled) {
        result = filled;
        /* v2.12 (bug pass H-1) — no second send: the confirmation is
         * auto-sent by the backend DURING create. The create response
         * carries its final status — use that, never POST
         * sendContactMessage for this stage (that second send is what
         * emailed every email-preference customer twice). */
        result.sendStatus = res.sendStatus || null;
        result.confirmationSent = res.confirmationSent === true;
        if (result.sendStatus === 'sent') result.confirmationMessage = 'sent by email';
        else if (result.sendStatus === 'ready_text') result.confirmationMessage = 'text ready — James will send it from his phone';
        else if (result.sendStatus === 'pending_email') result.confirmationMessage = 'waiting for an email address';
        return result;
      });
    }).catch(function (e) {
      return { ok: false, error: 'Could not reach the backend: ' + e.message + ' — nothing was sent. Your details are still on this screen; try again.' };
    });
  }

  // --- Repair booking (v1.9, Parts Have Arrived button) ----------------------
  // The Parts Have Arrived message links here with ?workOrder=<id>&step=repair.
  // In that mode the page books the repair visit on the EXISTING work order
  // via setRepairAppointment — it must NEVER call createWorkOrder, or the
  // customer would file a duplicate job. Only a date + 2-hour block are
  // needed; the customer's details are already on file.
  function parseRepairQuery(search) {
    var s = trim(search || '');
    try {
      var q = new URLSearchParams(s);
      var id = trim(q.get('workOrder'));
      if (!id) return null;
      /* v2.4 (Track B): the repair link carries the per-order token
       * (?key=…) — setRepairAppointment is token-gated. The key is
       * included ONLY when present, so the no-key shape stays exactly
       * { workOrderId, step }. */
      var out = { workOrderId: id, step: trim(q.get('step')) || 'repair' };
      var k = trim(q.get('key'));
      if (k) out.key = k;
      return out;
    } catch (e) { /* no URLSearchParams (headless test sandbox) — manual parse below */ }
    if (s.charAt(0) === '?') s = s.slice(1);
    var out = {};
    s.split('&').forEach(function (pair) {
      var i = pair.indexOf('=');
      if (i < 0) return;
      out[pair.slice(0, i)] = pair.slice(i + 1).replace(/\+/g, ' ').replace(/%23/g, '#').replace(/%20/g, ' ');
    });
    var wid = trim(out.workOrder);
    if (!wid) return null;
    var repaired = { workOrderId: wid, step: trim(out.step) || 'repair' };
    if (trim(out.key)) repaired.key = trim(out.key);
    return repaired;
  }

  function submitRepairAppointment(workOrderId, scheduledDate, scheduledTime, token) {
    var date = trim(scheduledDate), time = trim(scheduledTime);
    var schedErr = validateSchedule(date, time, 'Pick a repair date.');
    if (schedErr) return Promise.resolve({ ok: false, error: schedErr });
    /* v2.4 (Track B): setRepairAppointment is token-gated — the
     * token comes from the repair link (?key=…) and is sent only
     * when the caller holds it, so the no-token call shape is
     * unchanged. */
    var tok = trim(token);
    var payload = { action: 'setRepairAppointment', workOrderId: trim(workOrderId), scheduledDate: date, scheduledTime: time };
    if (tok) payload.token = tok;
    if (!trim(CFG.BACKEND_URL)) {
      var record = { payload: payload, savedAt: new Date().toISOString(), sentToBackend: false };
      saveLocal(record);
      return Promise.resolve({ ok: true, mode: 'demo', displayId: trim(workOrderId), workOrderCode: codeOf(trim(workOrderId)) || null, creationCode: null, sentToBackend: false, confirmationMessage: 'queued — ready, not sent yet', record: record });
    }
    var body = { action: 'setRepairAppointment', workOrderId: trim(workOrderId), scheduledDate: date, scheduledTime: time };
    if (tok) body.token = tok;
    if (CFG.WO_API_KEY) body.apiKey = CFG.WO_API_KEY;
    return global.fetch(trim(CFG.BACKEND_URL), {
      method: 'POST', headers: { 'Content-Type': 'text/plain' },
      body: JSON.stringify(body)
    }).then(function (r) { return r.json(); }).then(function (res) {
      if (!res || !res.ok) throw new Error((res && res.error) || 'Backend returned an error.');
      var wo = res.workOrder || {};
      var out = { ok: true, mode: 'live', displayId: wo.displayId || wo.id || trim(workOrderId), workOrderCode: wo.workOrderCode || wo.work_order_code || null, creationCode: wo.creationCode || wo.creation_code || null, sentToBackend: true, confirmationMessage: 'Repair appointment set.', record: wo };
      return fillMissingCode(out, out.displayId, tok);
    }).catch(function (e) {
      return { ok: false, error: 'Could not reach the backend: ' + e.message + ' — nothing was booked. Your date and time are still on this screen; try again.' };
    });
  }


  // --- Work-order display number (James, Nov 13, 2026) --------------------
  // NEW simple system: every work order has ONE code, XXXX-001 (four
  // random uppercase alphanumerics, dash, 001 — James, employee 001).
  // The backend stores that full code in BOTH workOrderCode and
  // creationCode; proCode is always '' and is ignored entirely. The
  // display is the code exactly as the backend returns it, with a '#'
  // prefix. Old codes still resolve through the backend (bare 4-char
  // legacy code, Plus-style XXXX-XXXX, internal #MMDD-NN id) and are
  // passed through untouched — but an internal record id (#MMDD-NN
  // style) is NEVER visible text; it stays a lookup key only. codeOf
  // accepts any code string and rejects only the internal-id shape,
  // so no legacy format is ever rejected client-side. Returns '' when
  // no code is known for this order.
  function codeOf(v) {
    var c = trim(v).replace(/^#/, '').toUpperCase();
    if (!c) return '';
    if (/^\d{4}-\d{2}$/.test(c)) return ''; // internal record id, lookup key only
    return c;
  }
  function displayWorkOrderNumber(wo) {
    if (!wo) return '';
    var c = codeOf(wo.workOrderCode || wo.work_order_code)
      || codeOf(wo.creationCode || wo.creation_code)
      || codeOf(wo.displayId) || codeOf(wo.id);
    return c ? '#' + c : '';
  }
  function displayWorkOrderNumberFromResult(res) {
    if (!res) return '';
    return displayWorkOrderNumber(res) || displayWorkOrderNumber(res.record || null);
  }

  // --- Code-first confirmation (James, Nov 7, 2026) ----------------------
  // The code is issued at creation, before anything else touches the
  // order, and the confirmation must show the order by its code from
  // the start. If a create/set response somehow carries no code, re-read
  // the order by its internal lookup key (never displayed) BEFORE
  // anything renders, so no confirmation ever shows the order without
  // its code. Never rejects and never fails the filing: a failed
  // re-read just leaves the result as the backend returned it.
  function fetchCodeFor(workOrderId, token) {
    var url = trim(CFG.BACKEND_URL) + '?action=getWorkOrder&workOrderId=' + encodeURIComponent(trim(workOrderId));
    /* v2.4 (Track B): a bare internal id is no longer a public
     * lookup key — the token that came with the order proves the
     * link, so pass it when held. */
    if (trim(token)) url += '&key=' + encodeURIComponent(trim(token));
    if (CFG.WO_API_KEY) url += '&apiKey=' + encodeURIComponent(CFG.WO_API_KEY);
    try {
      return Promise.resolve(global.fetch(url)).then(function (r) { return r.json(); }).then(function (j) {
        var w = (j && j.ok && j.workOrder) || null;
        if (!w) return null;
        return { workOrderCode: w.workOrderCode || w.work_order_code || null, creationCode: w.creationCode || w.creation_code || null, record: w };
      }).catch(function () { return null; });
    } catch (e) { return Promise.resolve(null); }
  }
  function fillMissingCode(result, lookupId, token) {
    if (!result || result.workOrderCode || result.creationCode || !trim(lookupId) || !trim(CFG.BACKEND_URL)) return Promise.resolve(result);
    return fetchCodeFor(lookupId, token).then(function (c) {
      if (c) {
        if (c.workOrderCode) result.workOrderCode = c.workOrderCode;
        if (c.creationCode) result.creationCode = c.creationCode;
        if (c.record) result.record = c.record;
      }
      return result;
    });
  }
  // --- Repair-booking autofill (v2.1, James, Nov 7) ------------------------
  // When the customer comes back to ?workOrder=<id>&step=repair, the page
  // shows THEIR details read-only underneath — name, address, appliance,
  // problem, work order # — and they only pick a new date + 2-hour block.
  // Details are never re-asked and no new work order is ever created.
  function escHtml(v) {
    return String(v === undefined || v === null ? '' : v)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }
  // Demo-mode example (no backend yet): Rizk, the same example the Pay Now
  // page shows. City/state only — no street address, no gate code, no phone.
  var RIZK_EXAMPLE = {
    id: '#A7K2-001', displayId: '#A7K2-001', workOrderCode: 'A7K2-001', creationCode: 'A7K2-001', customerName: 'Rizk',
    firstName: '', lastName: 'Rizk', phone: '', email: '',
    street: '', city: 'Waterford', state: 'MI', zip: '',
    address: 'Waterford, MI', accessNotes: '',
    problem: 'Dryer — not heating',
    applianceBrand: '', applianceModel: '', applianceSerial: ''
  };
  function fetchWorkOrder(workOrderId) {
    if (!trim(CFG.BACKEND_URL)) return Promise.resolve(RIZK_EXAMPLE);
    var url = trim(CFG.BACKEND_URL) + '?action=getWorkOrder&workOrderId=' + encodeURIComponent(trim(workOrderId));
    if (CFG.WO_API_KEY) url += '&apiKey=' + encodeURIComponent(CFG.WO_API_KEY);
    return global.fetch(url).then(function (r) { return r.json(); }).then(function (res) {
      if (!res || !res.ok || !res.workOrder) return null;
      return res.workOrder;
    }).catch(function () { return null; });
  }
  function repairDetailsHtml(wo) {
    if (!wo) return '';
    var name = trim(wo.customerName) || [trim(wo.firstName), trim(wo.lastName)].join(' ').trim() || 'Not provided';
    var addr = trim(wo.address) || [trim(wo.street), trim(wo.city), trim(wo.state), trim(wo.zip)].filter(function (x) { return x; }).join(', ') || 'Not provided';
    var appl = [trim(wo.applianceBrand), trim(wo.applianceModel)].filter(function (x) { return x; }).join(' ') || 'Not provided';
    var rows = [
      ['Work order', displayWorkOrderNumber(wo) || 'Not provided'],
      ['Name', name],
      ['Address', addr],
      ['Appliance', appl],
      ['Problem', trim(wo.problem) || 'Not provided']
    ];
    var h = '<dl style="display:grid;grid-template-columns:130px 1fr;gap:4px 10px;font-size:15px;margin:0">';
    rows.forEach(function (r) {
      h += '<dt style="color:#bfcdc9">' + escHtml(r[0]) + '</dt><dd style="margin:0">' + escHtml(r[1]) + '</dd>';
    });
    return h + '</dl>';
  }
  function fillRepairInputs(wo) {
    if (!wo || typeof document === 'undefined') return;
    var set = function (id, v) { var el = document.getElementById(id); if (el) el.value = v || ''; };
    set('first-name', wo.firstName); set('last-name', wo.lastName);
    set('phone', wo.phone); set('email', wo.email);
    set('street', wo.street); set('city', wo.city);
    set('state', wo.state || 'MI'); set('zip', wo.zip);
    set('access-notes', wo.accessNotes); set('problem', wo.problem);
    set('appliance-brand', wo.applianceBrand); set('appliance-model', wo.applianceModel);
  }

  // --- DOM wiring (browser only) --------------------------------------------
  function wirePage() {
    var $ = function (id) { return document.getElementById(id); };
    var form = $('wo-form');
    if (!form) return;
    wirePrefTiles();

    /* Platform terms signature pad (item 26) — mirrors agreement.js:
       pointer drawing, DPR sizing, clear button, live validation line.
       The section lives inside .grid, so repair-booking mode hides it
       with the rest of the create fields (the original agreement stands
       there); the pad wiring itself is harmless when hidden. */
    var ptCheck = $('pt-agree-check'), ptName = $('pt-sig-name'),
        ptCanvas = $('pt-sig-pad'), ptHint = $('pt-sig-hint'),
        ptClear = $('pt-sig-clear'), ptMissing = $('pt-missing');
    var ptHasInk = false, ptDrawing = false, ptSized = false, ptLast = null;
    function ptSizeCanvas() {
      if (ptSized || !ptCanvas) return;
      var r = ptCanvas.getBoundingClientRect();
      if (!r.width) return;
      var dpr = global.devicePixelRatio || 1;
      ptCanvas.width = Math.round(r.width * dpr);
      ptCanvas.height = Math.round(r.height * dpr);
      var ctx = ptCanvas.getContext('2d');
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.lineWidth = 2.4; ctx.lineCap = 'round'; ctx.lineJoin = 'round'; ctx.strokeStyle = '#1c2421';
      ptSized = true;
    }
    function ptPos(e) {
      var r = ptCanvas.getBoundingClientRect();
      return { x: e.clientX - r.left, y: e.clientY - r.top };
    }
    function ptTermsInput() {
      var sigImage = '';
      try { sigImage = ptCanvas ? ptCanvas.toDataURL('image/png') : ''; } catch (e) { sigImage = ''; }
      return { platformTermsConsent: !!(ptCheck && ptCheck.checked), platformTermsSignatureName: ptName ? ptName.value : '', platformTermsSignatureImage: sigImage, platformTermsHasInk: ptHasInk };
    }
    function ptUpdate() {
      if (!ptMissing) return;
      var v = validatePlatformTerms(ptTermsInput());
      if (v.ok) { ptMissing.classList.add('ready'); ptMissing.textContent = 'Platform terms agreed — ready to create your work order.'; }
      else { ptMissing.classList.remove('ready'); ptMissing.textContent = 'Still needed: ' + v.error.replace(/^Please /, '').replace(/\.$/, '') + '.'; }
    }
    function ptClearPad() {
      if (!ptCanvas) return;
      var ctx = ptCanvas.getContext('2d');
      if (ctx) ctx.clearRect(0, 0, ptCanvas.width, ptCanvas.height);
      ptHasInk = false;
      if (ptHint) ptHint.classList.remove('off');
      ptUpdate();
    }
    if (ptCanvas) {
      ptCanvas.style.touchAction = 'none';
      ptCanvas.addEventListener('touchmove', function (e) { e.preventDefault(); }, { passive: false });
      ptCanvas.addEventListener('pointerdown', function (e) {
        ptSizeCanvas();
        ptDrawing = true;
        ptLast = ptPos(e);
        try { ptCanvas.setPointerCapture(e.pointerId); } catch (err) {}
        e.preventDefault();
      });
      ptCanvas.addEventListener('pointermove', function (e) {
        if (!ptDrawing) return;
        var ctx = ptCanvas.getContext('2d');
        var p = ptPos(e);
        ctx.beginPath(); ctx.moveTo(ptLast.x, ptLast.y); ctx.lineTo(p.x, p.y); ctx.stroke();
        ptLast = p;
        if (!ptHasInk) { ptHasInk = true; if (ptHint) ptHint.classList.add('off'); ptUpdate(); }
        e.preventDefault();
      });
      var ptEndDraw = function () {
        if (ptDrawing && ptLast) {
          var ctx = ptCanvas.getContext('2d');
          ctx.beginPath(); ctx.arc(ptLast.x, ptLast.y, 1.2, 0, Math.PI * 2); ctx.fillStyle = '#1c2421'; ctx.fill();
          if (!ptHasInk) { ptHasInk = true; if (ptHint) ptHint.classList.add('off'); }
        }
        ptDrawing = false;
        ptUpdate();
      };
      ptCanvas.addEventListener('pointerup', ptEndDraw);
      ptCanvas.addEventListener('pointercancel', ptEndDraw);
    }
    if (ptClear) ptClear.addEventListener('click', ptClearPad);
    if (ptCheck) ptCheck.addEventListener('change', ptUpdate);
    if (ptName) ptName.addEventListener('input', ptUpdate);
    /* Terms of Service toggle: the legal text is collapsed by default;
     * the button opens it. The checkbox + typed name + signature stay
     * visible outside the collapsed area. */
    var termsBtn = document.getElementById('terms-toggle-btn');
    var termsBody = document.getElementById('terms-body');
    if (termsBtn && termsBody) termsBtn.addEventListener('click', function () {
      var open = termsBody.hasAttribute('hidden');
      if (open) termsBody.removeAttribute('hidden'); else termsBody.setAttribute('hidden', '');
      termsBtn.setAttribute('aria-expanded', open ? 'true' : 'false');
      termsBtn.textContent = open ? 'Hide Terms of Service' : 'Read Terms of Service';
    });
    ptUpdate();

    /* Repair-booking mode (v1.9): ?workOrder=<id>&step=repair from the Parts
     * Have Arrived message. Banner + heading + button say so, and submit
     * books the repair on the EXISTING job — it never creates a new one. */
    var repairMode = null;
    try { repairMode = parseRepairQuery(global.location ? global.location.search : ''); } catch (e) { repairMode = null; }
    if (repairMode) {
      var panelH2 = document.querySelector('#create-panel h2');
      if (panelH2) panelH2.textContent = 'Set your repair appointment';
      var banner = document.createElement('div');
      banner.id = 'repair-note';
      banner.setAttribute('role', 'note');
      banner.style.cssText = 'background:#1d2623;border-left:4px solid #35917f;padding:10px 12px;margin-bottom:16px;font-size:15px;';
      banner.textContent = 'Your parts have arrived. Please pick an appointment date and time.';
      form.parentNode.insertBefore(banner, form);
      var repairBtn = $('submit-btn');
      if (repairBtn) repairBtn.textContent = 'Set repair appointment';
      /* v2.1: autofill — hide every create field except the date + time
         picker, and show the customer's details read-only underneath.
         They only pick a date + 2-hour block; nothing is re-asked. */
      var grid = form.querySelector('.grid');
      var dateEl0 = $('scheduled-date');
      var dtWrap = dateEl0;
      while (dtWrap && dtWrap.parentNode && dtWrap.parentNode !== grid) dtWrap = dtWrap.parentNode;
      if (grid) {
        var kids = grid.children || [];
        for (var gi = 0; gi < kids.length; gi++) {
          if (kids[gi] !== dtWrap) kids[gi].style.display = 'none';
        }
      }
      var details = document.createElement('div');
      details.id = 'repair-details';
      details.setAttribute('aria-label', 'Your work order details');
      details.style.cssText = 'background:#171e1b;border:1px solid #33413d;border-radius:10px;padding:12px;margin-bottom:16px;';
      details.innerHTML = '<p style="margin:0 0 8px;color:#bfcdc9;font-size:14px">Loading your details…</p>';
      form.parentNode.insertBefore(details, form);
      fetchWorkOrder(repairMode.workOrderId).then(function (wo) {
        if (wo) { details.innerHTML = repairDetailsHtml(wo); fillRepairInputs(wo); }
        else { var fb = codeOf(repairMode.workOrderId); details.innerHTML = '<p style="margin:0;color:#bfcdc9;font-size:14px">' + (fb ? 'Work order #' + escHtml(fb) + ' — pick a date and time below.' : 'Pick a date and time below.') + '</p>'; }
      });
    }

    var cityEl = $('city'), stateEl = $('state'), zipEl = $('zip');
    var autoZip = '';
    if (cityEl) cityEl.addEventListener('input', function () {
      var r = cityChange(cityEl.value, zipEl ? zipEl.value : '', autoZip);
      autoZip = r.autoZip;
      if (r.state && stateEl) stateEl.value = r.state;
      if (zipEl && r.zip !== zipEl.value) zipEl.value = r.zip;
    });
    var autoCity = '';
    if (zipEl) zipEl.addEventListener('input', function () {
      var c = zipToCity(zipEl.value);
      if (c && cityEl && (!cityEl.value || cityEl.value === autoCity)) { cityEl.value = c; autoCity = c; }
      if (c && stateEl) stateEl.value = 'MI';
    });

    var dateEl = $('scheduled-date'), timeEl = $('scheduled-time'), noteEl = $('day-note');
    var lastDayRes = null;
    function refreshDayNote() {
      if (!dateEl || !noteEl) return;
      var d = trim(dateEl.value);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) { noteEl.innerHTML = ''; lastDayRes = null; renderBlockPicker(null); return; }
      if (!trim(CFG.BACKEND_URL)) { noteEl.innerHTML = ''; lastDayRes = null; renderBlockPicker(null); return; }
      noteEl.innerHTML = '<span class="muted">Checking your calendar…</span>';
      fetchDaySchedule(d).then(function (res) {
        lastDayRes = res;
        noteEl.innerHTML = dayScheduleHtml(res, timeEl ? timeEl.value : '');
        applyTimeOptions(res);
        renderBlockPicker(res);
      }).catch(function () { noteEl.innerHTML = ''; lastDayRes = null; renderBlockPicker(null); });
    }
    if (dateEl) dateEl.addEventListener('change', refreshDayNote);
    if (timeEl) timeEl.addEventListener('change', refreshDayNote);

    /* Default the date to tomorrow, shown washed out until the
     * customer picks another day — tomorrow is whatever day follows
     * the day they open the page (no same-day appointments, James,
     * Nov 14, 2026). DD4 Problem 7 (Track E): min is set in JS, not
     * in index.html, because "tomorrow" moves every day — a literal
     * min="..." in the HTML would go stale the next morning. The
     * native picker blocks today and past dates; validateForm is the
     * backstop for typed ones. */
    if (dateEl) dateEl.min = tomorrowLocalISO();
    if (dateEl && !dateEl.value) {
      dateEl.value = tomorrowLocalISO();
      dateEl.classList.add('date-default');
      refreshDayNote();
    }
    if (dateEl) dateEl.addEventListener('change', function () { dateEl.classList.remove('date-default'); });
    /* Tapping a free block fills the scheduled time field (and the
       select stays the value that is submitted). A busy block is
       disabled in the picker, so it cannot be picked. */
    var blockGrid = $('block-grid');
    if (blockGrid) blockGrid.addEventListener('click', function (ev) {
      var t = ev.target || ev.srcElement;
      while (t && t !== blockGrid && !(t.getAttribute && t.getAttribute('data-block'))) t = t.parentNode;
      if (!t || t === blockGrid) return;
      var block = t.getAttribute('data-block');
      if (!block || t.disabled) return;
      if (timeEl) timeEl.value = block;
      if (lastDayRes) {
        noteEl.innerHTML = dayScheduleHtml(lastDayRes, block);
        applyTimeOptions(lastDayRes);
        renderBlockPicker(lastDayRes);
      }
    });

    form.addEventListener('submit', function (ev) {
      ev.preventDefault();
      var btn = $('submit-btn'), errEl = $('form-error');
      if (repairMode) {
        var rDate = dateEl ? dateEl.value : '', rTime = timeEl ? timeEl.value : '';
        /* DD4 Problem 7 (Track E): a fully busy day clears the pick and
           must not submit silently — name the day, don't just fail. */
        if (!trim(rTime) && rDate >= tomorrowLocalISO() && lastDayRes && lastDayRes.ok && allBlocksBusy(computeBusyBlocks(lastDayRes))) {
          if (errEl) errEl.textContent = 'No times are free on ' + formatApptDate(rDate) + ' — pick another date.';
          return;
        }
        if (btn) { btn.disabled = true; btn.textContent = 'Setting…'; }
        if (errEl) errEl.textContent = '';
        submitRepairAppointment(repairMode.workOrderId, rDate, rTime, repairMode.key).then(function (res) {
          if (btn) { btn.disabled = false; btn.textContent = 'Set repair appointment'; }
          if (!res.ok) {
            if (errEl) errEl.textContent = res.error || 'Could not book it — try again.';
            return;
          }
          showConfirmation(res, { scheduledDate: rDate, scheduledTime: rTime }, true);
        });
        return;
      }
      var data = {
        firstName: $('first-name').value, lastName: $('last-name').value,
        phone: $('phone').value, email: $('email').value,
        preferredContact: preferredContactFromDom(),
        street: $('street').value, city: cityEl ? cityEl.value : '',
        state: stateEl ? stateEl.value : '', zip: zipEl ? zipEl.value : '',
        accessNotes: $('access-notes').value, problem: $('problem').value,
        applianceBrand: $('appliance-brand').value,
        applianceModel: $('appliance-model').value,
        applianceSerial: '', /* v22: serial no longer collected */
        scheduledDate: dateEl ? dateEl.value : '',
        scheduledTime: timeEl ? timeEl.value : ''
      };
      /* Platform terms (item 26): agreed BEFORE submit — checkbox +
         typed name + drawn signature, all three, or nothing is sent.
         Repair mode never reaches here (it returns above), so the
         original agreement stands there. */
      var pt = ptTermsInput();
      var ptv = validatePlatformTerms(pt);
      if (!ptv.ok) {
        if (errEl) errEl.textContent = ptv.error;
        if (ptMissing) { ptMissing.classList.remove('ready'); ptMissing.textContent = ptv.error; }
        return;
      }
      data.platformTermsConsent = true;
      data.platformTermsSignatureName = pt.platformTermsSignatureName;
      data.platformTermsSignatureImage = pt.platformTermsSignatureImage;
      data.platformTermsHasInk = true;
      data.platformTermsSignedAt = new Date().toISOString();
      /* DD4 Problem 7 (Track E): fully busy day — same explicit message
         as repair mode, before the generic validateForm backstop. */
      if (!trim(data.scheduledTime) && data.scheduledDate >= tomorrowLocalISO() && lastDayRes && lastDayRes.ok && allBlocksBusy(computeBusyBlocks(lastDayRes))) {
        if (errEl) errEl.textContent = 'No times are free on ' + formatApptDate(data.scheduledDate) + ' — pick another date.';
        return;
      }
      if (btn) { btn.disabled = true; btn.textContent = 'Creating…'; }
      if (errEl) errEl.textContent = '';
      submitWorkOrder(data).then(function (res) {
        if (btn) { btn.disabled = false; btn.textContent = 'Create work order'; }
        if (!res.ok) {
          if (errEl) errEl.textContent = res.error || 'Could not create it — try again.';
          return;
        }
        showConfirmation(res, data);
      });
    });

    var again = $('new-request-btn');
    if (again) again.addEventListener('click', function () {
      $('confirmation').style.display = 'none';
      $('create-panel').style.display = 'block';
      form.reset();
      setPrefTiles('Text');
      ptClearPad();
      if (stateEl) stateEl.value = CFG.DEFAULT_STATE || 'MI';
      if (noteEl) noteEl.innerHTML = '';
      autoZip = '';
      window.scrollTo(0, 0);
    });
  }

  // What the confirmation says about the send, by how the appointment
  // confirmation actually went out. The customer gets ONE confirmation
  // (email thread "Work order A7K2-001 — Full Cycle Laundry Repair",
  // or a text) with the work order code + track link — no payment ask,
  // no receipt, nothing due yet. The diagnostic is paid after the visit.
  // DD4 Problem 13 (Track E): never say "your work order number is
  // above" when no number was actually displayed (the Problem 1 case).
  // hasNumber defaults to true so old one-arg callers keep the old
  // wording; showConfirmation passes whether a number was shown.
  function confirmationSentText(res, hasNumber) {
    var m = (res && res.confirmationMessage) || '';
    var shown = hasNumber !== false;
    if (m === 'sent by email') return shown ? 'Your confirmation email has your work order number and a link to track it.' : 'Your confirmation email has a link to track it.';
    if (m.indexOf('James will send it') >= 0) return shown ? 'Your confirmation text has your work order number and a link to track it.' : 'Your confirmation text has a link to track it.';
    if (m === 'waiting for an email address') return shown ? 'Your work order number is above — keep it to track your order.' : 'We could not send your confirmation yet — add an email address, or choose Text, so we can send your work order number.';
    return shown ? 'Your work order number is above — your confirmation has a link to track it.' : 'Your confirmation has a link to track it — your work order number will be in your email or text.';
  }

  function showConfirmation(res, data, isRepair) {
    var panel = document.getElementById('create-panel');
    var conf = document.getElementById('confirmation');
    if (panel) panel.style.display = 'none';
    if (!conf) return;
    conf.style.display = 'block';
    var set = function (id, txt) { var el = document.getElementById(id); if (el) el.textContent = txt; };
    var numLine = document.getElementById('conf-number-line');
    var dispNum = displayWorkOrderNumberFromResult(res);
    if (dispNum) {
      if (numLine) numLine.style.display = 'block';
      set('conf-number', dispNum);
    } else if (numLine) { numLine.style.display = 'none'; }
    if (isRepair) {
      var confH2 = document.querySelector('#confirmation h2');
      if (res.sentToBackend) {
        if (confH2) confH2.textContent = 'Repair appointment set';
        set('conf-code-note', 'Your repair visit is booked on this work order — no new work order was created.');
        set('conf-sent', 'Repair appointment set for ' + (displayAppointment(data.scheduledDate, data.scheduledTime) || '—') + '.');
        set('conf-agreement', 'No new agreement needed — your original agreement still stands. We\'ll confirm your repair appointment.');
      } else {
        // Demo mode (no backend wired): the pick was only saved on this
        // device — never say it was booked or set.
        if (confH2) confH2.textContent = 'Repair appointment picked';
        set('conf-code-note', 'No new work order was created — this is for your existing work order.');
        set('conf-sent', 'Repair appointment picked for ' + (displayAppointment(data.scheduledDate, data.scheduledTime) || '—') + '.');
        set('conf-agreement', 'No new agreement needed — your original agreement still stands.');
      }
      window.scrollTo(0, 0);
      return;
    }
    /* v25 (James): no name / when / contact recap below the Create button —
       the confirmation keeps only the work-order number, code note, sent
       status and agreement line. The number is shown ONLY as
       "Work order #A7K2-001" — never "work order code", never a bare
       fragment of the code. */
    if (dispNum) {
      set('conf-code-note', 'Work order ' + dispNum);
    }
    /* Confirmation points at the email thread + track link, never at a
       payment up front: the job starts at the diagnostic, and the
       diagnostic ($50) and any parts are paid after the visit. */
    var trackLine = document.getElementById('conf-track-line');
    var trackLink = document.getElementById('conf-track-link');
    if (dispNum) {
      var code = dispNum.replace(/^#/, '');
      if (trackLink) trackLink.href = 'track.html?workOrder=' + encodeURIComponent(code);
      if (trackLine) trackLine.style.display = 'block';
    } else if (trackLine) { trackLine.style.display = 'none'; }
    set('conf-sent', res.sentToBackend
      ? confirmationSentText(res, !!dispNum)
      : 'Your work order is saved on this device only.');
    set('conf-agreement', res.agreementToken
      ? 'Your service agreement is on your track page — open your work order link to view it (agreement ref: ' + res.agreementToken + ').'
      : 'Your service agreement is on your track page — open your work order link to view it.');
    /* v2.4 (Track B): the agreement link the customer opens from
     * here carries the per-order token, which is what authorises
     * the signature — without it the agreement page can show the
     * agreement but cannot sign it. Turn this line into the link
     * (and stop printing the raw token on screen). */
    if (res.agreementToken && dispNum) {
      var confAgree = document.getElementById('conf-agreement');
      if (confAgree) {
        confAgree.textContent = '';
        var agreeA = document.createElement('a');
        agreeA.href = 'agreement.html?workOrder=' + encodeURIComponent(dispNum.replace(/^#/, '')) + '&key=' + encodeURIComponent(res.agreementToken);
        agreeA.textContent = 'View and agree to your service agreement →';
        agreeA.style.color = '#7cc4b2';
        confAgree.appendChild(agreeA);
      }
    }
    /* Platform terms (item 26): the booker agreed them on the form,
       before submit — say so plainly on the confirmation. */
    set('conf-platform-terms', res.sentToBackend
      ? 'Platform terms agreed — signed by ' + (data.platformTermsSignatureName || '') + '.'
      : 'Platform terms agreed — signed by ' + (data.platformTermsSignatureName || '') + '.');
    window.scrollTo(0, 0);
  }

  if (typeof document !== 'undefined') {
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', wirePage);
    else wirePage();
  }

  global.FCPCreate = {
    CITY_ZIP: CITY_ZIP, cityChange: cityChange,
    parseTimeToMinutes: parseTimeToMinutes, isoToTimeText: isoToTimeText,
    validateForm: validateForm, buildPayload: buildPayload,
    validateSchedule: validateSchedule, phoneDigits: phoneDigits,
    allBlocksBusy: allBlocksBusy,
    validatePlatformTerms: validatePlatformTerms,
    validatePlatformSignatureImage: validatePlatformSignatureImage,
    preferredContactFromDom: preferredContactFromDom,
    zipToCity: zipToCity, parseTimeBlock: parseTimeBlock, TIME_BLOCKS: TIME_BLOCKS,
    dayScheduleHtml: dayScheduleHtml, computeBusyBlocks: computeBusyBlocks,
    mergedDisplayBlocks: mergedDisplayBlocks,
    blockPickerHtml: blockPickerHtml, confirmationSentText: confirmationSentText,
    setPrefTiles: setPrefTiles, submitWorkOrder: submitWorkOrder,
    parseRepairQuery: parseRepairQuery,
    submitRepairAppointment: submitRepairAppointment,
    fetchWorkOrder: fetchWorkOrder, displayWorkOrderNumber: displayWorkOrderNumber,
    displayAppointmentBlock: displayAppointmentBlock, formatApptDate: formatApptDate,
    displayAppointment: displayAppointment,
    repairDetailsHtml: repairDetailsHtml,
    RIZK_EXAMPLE: RIZK_EXAMPLE,
    loadSaved: loadSaved,
    todayLocalISO: todayLocalISO,
    tomorrowLocalISO: tomorrowLocalISO
  };
})(typeof window !== 'undefined' ? window : globalThis);

// ==UserScript==
// @name         Spoolman: print label on the SpoolmanScale
// @namespace    spoolmanscale-bridge
// @version      3.0
// @description  Adds a button to Spoolman, FilaMan and BamBuddy that prints the spool's label on the SpoolmanScale (bridge firmware), directly over HTTP.
// @match        http://10.0.0.8:7912/*
// @match        http://3d-raspi-server.local:7912/*
// @match        http://3d-raspi-server.local:8000/*
// @match        http://3d-raspi-server.local:8002/*
// @match        http://10.0.0.31:7912/*
// @match        http://10.0.0.31:8000/*
// @match        http://10.0.0.31:8002/*
// @match        http://10.0.20.179:7912/*
// @match        http://10.0.20.179:8000/*
// @match        http://10.0.20.179:8002/*
// @grant        GM_xmlhttpRequest
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM_deleteValue
// @connect      10.0.20.250
// ==/UserScript==

(function () {
  'use strict';

  const SCALE = 'http://10.0.20.250';
  const USER = 'scale';            // any user name works, the scale checks the password only
  const PIN_KEY = 'scale_pin';     // kept in the userscript manager, not in this file
  const POLL_MS = 500;             // all three UIs are single page apps: URL and page change without a reload
  const RESULT_POLL_MS = 1500;     // the print takes about 9 s after the scale took the job
  const RESULT_TRIES = 20;
  const SHOW_MS = 5000;
  const TONE = { idle: '', work: '#9aa0a6', ok: '#6fcf97', info: '#56ccf2', bad: '#eb5757' };
  const MARK = 'sm-scale-label-btn';

  // ---- Backend adapters ---------------------------------------------------------------------------------
  // Each adapter finds the spools on the current page: targets() returns [{ id, anchor }]. The button is
  // placed right behind "anchor" (the backend's own print button). Without an anchor a single button
  // floats at the bottom right (only adapters with single: true do that).

  function textAnchor(texts) {
    const nodes = document.querySelectorAll('button, a');
    for (let i = 0; i < nodes.length; i++) {
      if (!nodes[i].classList.contains(MARK) && texts.indexOf((nodes[i].textContent || '').trim()) >= 0) return nodes[i];
    }
    return null;
  }

  const ADAPTERS = {
    // Spoolman: the selected spool is in the address bar as ?sel=spool:<id> (a scanned old QR code is redirected there).
    spoolman: {
      single: true,
      compact: false,
      targets: function () {
        const m = /^spool:(\d+)$/.exec(new URLSearchParams(location.search).get('sel') || '');
        if (!m) return [];
        return [{ id: m[1], anchor: textAnchor(['Beschriftung drucken', 'Print labels', 'Print label']) }];
      }
    },

    // FilaMan: the spool page is /spools/<id>, its own print button has the fixed id "btn-print-label".
    filaman: {
      single: true,
      compact: false,
      targets: function () {
        const m = /^\/spools\/(\d+)\/?$/.exec(location.pathname);
        if (!m) return [];
        return [{ id: m[1], anchor: document.getElementById('btn-print-label') }];
      }
    },

    // BamBuddy: the inventory lists many spools (table rows or cards), each with a printer icon button for its
    // label. One small button is added behind every one of them, the id is read from the row or card.
    bambuddy: {
      single: false,
      compact: true,
      targets: function () {
        if (!/^\/inventory\/?$/.test(location.pathname)) return [];
        // The label button is found by its tooltip (English, German) or by its Lucide printer icon, so a
        // translation not listed here still works. Header and bulk bar buttons have no spool id and drop out.
        const titles = ['Print label for this spool', 'Etikett für diese Spule drucken'];
        const out = [];
        const nodes = document.querySelectorAll('button');
        for (let i = 0; i < nodes.length; i++) {
          const b = nodes[i];
          if (b.classList.contains(MARK)) continue;
          const label = b.getAttribute('title') || b.getAttribute('aria-label') || '';
          if (titles.indexOf(label) < 0 && !b.querySelector('svg.lucide-printer')) continue;
          const id = bambuddyId(b);
          if (id) out.push({ id: id, anchor: b });
        }
        return out;
      }
    }
  };

  // Card view: a "#<id>" badge sits next to the print button. Table view: the "#" column of the same row.
  function bambuddyId(printBtn) {
    const spans = printBtn.parentElement ? printBtn.parentElement.querySelectorAll('span') : [];
    for (let i = 0; i < spans.length; i++) {
      const m = /^#(\d+)$/.exec((spans[i].textContent || '').trim());
      if (m) return m[1];
    }
    const row = printBtn.closest('tr');
    const table = row && row.closest('table');
    if (!table) return null;
    const heads = table.querySelectorAll('thead th');
    for (let i = 0; i < heads.length; i++) {
      if ((heads[i].textContent || '').trim() === '#' && row.children[i]) {
        const m = /^(\d+)$/.exec((row.children[i].textContent || '').trim());
        return m ? m[1] : null;
      }
    }
    return null;   // the "#" column is hidden in the column settings
  }

  const BACKEND_BY_PORT = { '7912': 'spoolman', '8002': 'filaman', '8000': 'bambuddy' };
  const adapter = ADAPTERS[BACKEND_BY_PORT[location.port]];
  if (!adapter) return;

  // ---- Buttons ------------------------------------------------------------------------------------------

  let busy = false;                // the scale prints one label at a time, so one lock for all buttons
  let single = null;               // the one button of the single-spool adapters (kept across re-renders)
  const pool = new WeakMap();      // anchor -> button for the multi-spool adapter
  let toastEl = null;

  function idleText(id) { return adapter.compact ? 'Waage' : 'Auf Waage drucken (#' + id + ')'; }

  function idleTitle(id) { return 'Etikett von Spule #' + id + ' auf der Waage drucken'; }

  function makeButton() {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = MARK;
    b.addEventListener('click', onClick);
    return b;
  }

  function setTone(b, tone) {
    if (b.dataset.mode === 'floating') {
      b.style.background = tone ? '#2b2f33' : '#1f3d36';
      b.style.color = TONE[tone] || '#fff';
    } else {
      b.style.color = TONE[tone];
    }
  }

  function floatingStyle(b) {
    b.className = MARK;
    b.removeAttribute('style');
    Object.assign(b.style, {
      position: 'fixed', right: '20px', bottom: '60px', zIndex: '2147483647',
      padding: '10px 16px', borderRadius: '8px', border: '1px solid #4a9',
      background: '#1f3d36', color: '#fff', font: '600 14px sans-serif',
      cursor: 'pointer', boxShadow: '0 2px 8px rgba(0,0,0,.4)'
    });
  }

  // The small BamBuddy buttons have no room for sentences: the verdict goes to a toast at the bottom right.
  function toast(text, tone) {
    if (!toastEl) {
      toastEl = document.createElement('div');
      Object.assign(toastEl.style, {
        position: 'fixed', right: '20px', bottom: '20px', zIndex: '2147483647', maxWidth: '360px',
        padding: '10px 14px', borderRadius: '8px', background: '#2b2f33', font: '600 13px sans-serif',
        boxShadow: '0 2px 8px rgba(0,0,0,.4)'
      });
    }
    toastEl.textContent = text;
    toastEl.style.color = TONE[tone] || '#fff';
    document.body.appendChild(toastEl);
    clearTimeout(toast.timer);
    toast.timer = setTimeout(function () { toastEl.remove(); }, SHOW_MS);
  }

  // Puts the button where it belongs. The UIs re-render their panels and rows and drop foreign nodes with
  // them, so this runs on every poll and puts the button back.
  function place(b, anchor) {
    if (anchor) {
      if (b.dataset.mode !== 'native' || b.previousElementSibling !== anchor) {
        b.className = anchor.className + ' ' + MARK;   // takes over the look of the backend's own buttons
        b.removeAttribute('style');
        b.style.marginLeft = adapter.compact ? '4px' : '8px';
        if (adapter.compact) b.style.fontSize = '12px';
        anchor.after(b);
        b.dataset.mode = 'native';
      }
    } else if (b.dataset.mode !== 'floating' || !b.isConnected) {
      floatingStyle(b);
      document.body.appendChild(b);
      b.dataset.mode = 'floating';
    }
  }

  function refresh() {
    const targets = adapter.targets();
    const used = new Set();
    for (let i = 0; i < targets.length; i++) {
      const t = targets[i];
      let b;
      if (adapter.single) {
        if (!single) single = makeButton();
        b = single;
      } else {
        b = pool.get(t.anchor);
        if (!b) { b = makeButton(); pool.set(t.anchor, b); }
      }
      if (!t.anchor && !adapter.single) continue;
      place(b, t.anchor);
      if (b.dataset.spool !== t.id) {
        b.dataset.spool = t.id;
        if (!busy) { b.textContent = idleText(t.id); b.title = idleTitle(t.id); }
      } else if (!busy && b.textContent !== idleText(t.id)) {
        b.textContent = idleText(t.id);
      }
      used.add(b);
      if (adapter.single) break;
    }
    document.querySelectorAll('.' + MARK).forEach(function (b) { if (!used.has(b)) b.remove(); });
    if (adapter.single && !used.size && single) single.dataset.mode = '';
  }

  function show(b, text, tone) {
    if (adapter.compact) {
      b.textContent = tone === 'bad' ? 'Fehler' : tone === 'work' ? '...' : 'OK';
      toast(text, tone);
    } else {
      b.textContent = text;
    }
    setTone(b, tone);
  }

  function release(b) {
    busy = false;
    setTone(b, 'idle');
    if (b.dataset.spool) { b.textContent = idleText(b.dataset.spool); b.title = idleTitle(b.dataset.spool); }
  }

  function finish(b, text, tone) {
    show(b, text, tone);
    setTimeout(function () { release(b); }, SHOW_MS);
  }

  // ---- Scale bridge -------------------------------------------------------------------------------------

  function request(method, path, pin, cb) {
    GM_xmlhttpRequest({
      method: method,
      url: SCALE + path,
      headers: { Authorization: 'Basic ' + btoa(USER + ':' + pin) },
      timeout: 8000,
      onload: cb,
      onerror: function () { cb({ status: 0, responseText: 'Waage nicht erreichbar (Tiefschlaf? Display antippen)' }); },
      ontimeout: function () { cb({ status: 0, responseText: 'Zeitüberschreitung' }); }
    });
  }

  // After the scale took the job its verdict shows up in "lastPrint": null until the print is through.
  function waitForResult(b, pin, id, tries) {
    request('GET', '/api/label', pin, function (r) {
      let last = null;
      try { last = JSON.parse(r.responseText).lastPrint; } catch (e) { /* keep waiting */ }
      if (last) { finish(b, 'Waage: ' + last, 'info'); return; }
      if (tries <= 1) { finish(b, 'An Waage geschickt (#' + id + ')', 'ok'); return; }
      setTimeout(function () { waitForResult(b, pin, id, tries - 1); }, RESULT_POLL_MS);
    });
  }

  function failText(r) {
    const t = (r.responseText || '').trim();
    switch (r.status) {
      case 400: return 'Ungültige Spulen-ID';
      case 401: return 'PIN falsch';
      case 403: return 'Web-Konfiguration der Waage ist aus';
      case 409: return t === 'busy' ? 'Waage belegt (Tag auf dem Reader oder Auftrag läuft)' : 'Waage: ' + t;
      default:  return t || ('Fehler: HTTP ' + r.status);
    }
  }

  function onClick(ev) {
    ev.preventDefault();
    ev.stopPropagation();          // a click on a BamBuddy card or row would also open its edit dialog
    const b = ev.currentTarget;
    const id = b.dataset.spool;
    if (busy || !id) return;
    let pin = GM_getValue(PIN_KEY, '');
    if (!pin) {
      pin = (prompt('PIN der Waage (Web-Passwort):') || '').trim();
      if (!pin) return;
      GM_setValue(PIN_KEY, pin);
    }
    busy = true;
    show(b, 'Sende ...', 'work');
    request('POST', '/api/label/print?spool=' + encodeURIComponent(id), pin, function (r) {
      if (r.status === 202) { waitForResult(b, pin, id, RESULT_TRIES); return; }
      if (r.status === 401) GM_deleteValue(PIN_KEY);   // asked for again on the next click
      finish(b, failText(r), 'bad');
    });
  }

  setInterval(refresh, POLL_MS);
  refresh();
})();

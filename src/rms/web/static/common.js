/* Rasoi Flow — Shared Accessible UI, API & Realtime Utility Layer */
(function () {
  'use strict';

  var SVG_BASE = 'class="icon{cls}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"';

  var ICON_PATHS = {
    menu: '<path d="M4 6h16M4 12h16M4 18h16"/>',
    utensils: '<path d="M3 2v7c0 1.1.9 2 2 2h4a2 2 0 0 0 2-2V2"/><path d="M7 2v20"/><path d="M21 15V2a5 5 0 0 0-5 5v6c0 1.1.9 2 2 2h3Zm0 0v7"/>',
    receipt: '<path d="M4 2v20l2-1 2 1 2-1 2 1 2-1 2 1 2-1 2 1V2l-2 1-2-1-2 1-2-1-2 1-2-1-2 1Z"/><path d="M8 7h8M8 11h8M8 15h5"/>',
    bell: '<path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9"/><path d="M10.3 21a1.94 1.94 0 0 0 3.4 0"/>',
    clock: '<circle cx="12" cy="12" r="10"/><path d="M12 6v6l4 2"/>',
    cart: '<circle cx="8" cy="21" r="1"/><circle cx="19" cy="21" r="1"/><path d="M2.05 2.05h2l2.66 12.42a2 2 0 0 0 2 1.58h9.78a2 2 0 0 0 1.95-1.57l1.65-7.43H5.12"/>',
    search: '<circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/>',
    check: '<path d="M20 6 9 17l-5-5"/>',
    x: '<path d="M18 6 6 18M6 6l12 12"/>',
    plus: '<path d="M12 5v14M5 12h14"/>',
    minus: '<path d="M5 12h14"/>',
    alert: '<path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3Z"/><path d="M12 9v4M12 17h.01"/>',
    droplet: '<path d="M12 2.69l5.66 5.66a8 8 0 1 1-11.31 0z"/>',
    sparkles: '<path d="m12 3-1.9 5.8a2 2 0 0 1-1.3 1.3L3 12l5.8 1.9a2 2 0 0 1 1.3 1.3L12 21l1.9-5.8a2 2 0 0 1 1.3-1.3L21 12l-5.8-1.9a2 2 0 0 1-1.3-1.3Z"/>',
    grid: '<rect width="7" height="7" x="3" y="3" rx="1"/><rect width="7" height="7" x="14" y="3" rx="1"/><rect width="7" height="7" x="14" y="14" rx="1"/><rect width="7" height="7" x="3" y="14" rx="1"/>',
    chart: '<path d="M3 3v18h18"/><path d="M7 16v-5M12 16V8M17 16v-3"/>',
    flame: '<path d="M8.5 14.5A2.5 2.5 0 0 0 11 12c0-1.38-.5-2-1-3-1.072-2.143-.224-4.054 2-6 .5 2.5 2 4.9 4 6.5 2 1.6 3 3.5 3 5.5a7 7 0 1 1-14 0c0-1.153.433-2.294 1-3a2.5 2.5 0 0 0 2.5 2.5z"/>',
    users: '<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/>',
    wallet: '<path d="M21 12V7H5a2 2 0 0 1 0-4h14v4"/><path d="M3 5v14a2 2 0 0 0 2 2h16v-5"/><path d="M18 12a2 2 0 0 0 0 4h4v-4Z"/>',
    settings: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1Z"/>',
    book: '<path d="M4 19.5v-15A2.5 2.5 0 0 1 6.5 2H20v20H6.5a2.5 2.5 0 0 1 0-5H20"/>',
    shield: '<path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/>',
    qr: '<rect width="5" height="5" x="3" y="3" rx="1"/><rect width="5" height="5" x="16" y="3" rx="1"/><rect width="5" height="5" x="3" y="16" rx="1"/><path d="M21 16h-3a2 2 0 0 0-2 2v3M21 21v.01M12 7v3a2 2 0 0 1-2 2H7M3 12h.01M12 3h.01M12 16v.01M16 12h1M21 12v.01M12 21v-1"/>',
    pos: '<rect width="20" height="14" x="2" y="3" rx="2"/><path d="M8 21h8M12 17v4"/>',
    door: '<path d="M13 4h3a2 2 0 0 1 2 2v14"/><path d="M2 20h3M13 20h9M10 12v.01"/><path d="M13 4.562v16.157a1 1 0 0 1-1.242.97L5 20V5.562a2 2 0 0 1 1.515-1.94l4-1A2 2 0 0 1 13 4.561Z"/>',
    logout: '<path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><polyline points="16 17 21 12 16 7"/><line x1="21" x2="9" y1="12" y2="12"/>',
    volume: '<polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><path d="M15.54 8.46a5 5 0 0 1 0 7.07"/><path d="M19.07 4.93a10 10 0 0 1 0 14.14"/>',
    mute: '<polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><line x1="23" x2="17" y1="9" y2="15"/><line x1="17" x2="23" y1="9" y2="15"/>',
    copy: '<rect width="14" height="14" x="8" y="8" rx="2" ry="2"/><path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"/>',
    download: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" x2="12" y1="15" y2="3"/>',
    refresh: '<path d="M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8"/><path d="M21 3v5h-5"/><path d="M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16"/><path d="M8 16H3v5"/>',
    arrowRight: '<path d="M5 12h14"/><path d="m12 5 7 7-7 7"/>',
    external: '<path d="M15 3h6v6"/><path d="M10 14 21 3"/><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/>',
    print: '<polyline points="6 9 6 2 18 2 18 9"/><path d="M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2"/><rect width="12" height="8" x="6" y="14"/>',
    napkin: '<rect x="3" y="3" width="18" height="18" rx="2"/><path d="M3 12h18"/>',
    star: '<polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/>',
  };

  function icon(name, size) {
    var cls = size ? ' icon-' + size : '';
    var path = ICON_PATHS[name] || ICON_PATHS.bell;
    return '<svg ' + SVG_BASE.replace('{cls}', cls) + '>' + path + '</svg>';
  }

  function esc(val) {
    if (val === null || val === undefined) return '';
    return String(val)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function money(minor, currency) {
    var c = currency || 'INR';
    var sym = c === 'INR' ? '₹' : c === 'USD' ? '$' : c + ' ';
    var n = Number(minor || 0);
    var neg = n < 0 ? '-' : '';
    n = Math.abs(n);
    if (n % 100 === 0) {
      return neg + sym + (n / 100).toLocaleString('en-IN');
    }
    return neg + sym + (n / 100).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  }

  function isVeg(tags) {
    if (!Array.isArray(tags)) return false;
    return tags.indexOf('VEG') >= 0 || tags.indexOf('VEGAN') >= 0;
  }

  function dietMark(tags) {
    var veg = isVeg(tags);
    var label = veg ? 'Vegetarian' : 'Non-vegetarian';
    return '<span class="diet-dot ' + (veg ? '' : 'nonveg') + '" role="img" aria-label="' + label + '" title="' + label + '"></span>';
  }

  function tagLabel(tag) {
    var map = {
      VEG: 'Veg',
      VEGAN: 'Vegan',
      GLUTEN_FREE: 'Gluten-Free',
      SPICY: 'Spicy',
      CONTAINS_NUTS: 'Contains Nuts',
    };
    return map[tag] || tag.replace(/_/g, ' ');
  }

  function minutesSince(iso) {
    if (!iso) return 0;
    var ms = Date.now() - new Date(iso).getTime();
    return Math.max(0, Math.floor(ms / 60000));
  }

  function timeAgo(iso) {
    if (!iso) return '';
    var sec = Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 1000));
    if (sec < 45) return 'just now';
    var min = Math.floor(sec / 60);
    if (min < 60) return min + 'm ago';
    var hr = Math.floor(min / 60);
    if (hr < 24) return hr + 'h ago';
    return Math.floor(hr / 24) + 'd ago';
  }

  function formatTime(iso) {
    if (!iso) return '';
    try {
      return new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    } catch (e) {
      return '';
    }
  }

  function slaCountdown(dueIso) {
    if (!dueIso) return { text: '', late: false };
    var diffSec = Math.round((new Date(dueIso).getTime() - Date.now()) / 1000);
    if (diffSec < 0) {
      var over = Math.abs(diffSec);
      return { text: 'Overdue ' + Math.floor(over / 60) + 'm ' + (over % 60) + 's', late: true };
    }
    return { text: Math.floor(diffSec / 60) + 'm ' + String(diffSec % 60).padStart(2, '0') + 's left', late: false };
  }

  async function api(url, opts) {
    opts = opts || {};
    var headers = Object.assign({}, opts.headers || {});
    var body = opts.body;
    if (body !== undefined && typeof body !== 'string' && !(body instanceof FormData)) {
      headers['Content-Type'] = 'application/json';
      body = JSON.stringify(body);
    }
    var token = window.__rfAuthToken;
    if (token && !headers.Authorization) {
      headers.Authorization = 'Bearer ' + token;
    }
    var resp = await fetch(url, {
      method: opts.method || 'GET',
      headers: headers,
      body: body,
      credentials: 'same-origin',
    });
    var text = await resp.text();
    var data = null;
    try {
      data = text ? JSON.parse(text) : {};
    } catch (e) {
      data = { raw: text };
    }
    if (!resp.ok) {
      var msg = (data && data.error && data.error.message) || (data && data.detail) || ('Request failed (' + resp.status + ')');
      if (Array.isArray(msg)) msg = msg.map(function (m) { return m.msg || String(m); }).join(', ');
      var err = new Error(msg);
      err.status = resp.status;
      err.code = data && data.error && data.error.code;
      err.data = data;
      throw err;
    }
    return data;
  }

  // Toast container
  function ensureToastStack() {
    var el = document.getElementById('rf-toast-stack');
    if (!el) {
      el = document.createElement('div');
      el.id = 'rf-toast-stack';
      el.className = 'toast-stack';
      el.setAttribute('aria-live', 'polite');
      el.setAttribute('aria-atomic', 'false');
      document.body.appendChild(el);
    }
    return el;
  }

  function toast(message, tone) {
    var stack = ensureToastStack();
    var t = document.createElement('div');
    t.className = 'toast ' + (tone || 'ok');
    t.setAttribute('role', tone === 'err' ? 'alert' : 'status');
    var span = document.createElement('span');
    span.textContent = message;
    var btn = document.createElement('button');
    btn.className = 'toast-close';
    btn.type = 'button';
    btn.setAttribute('aria-label', 'Dismiss notification');
    btn.textContent = '×';
    btn.onclick = function () { t.remove(); };
    t.appendChild(span);
    t.appendChild(btn);
    stack.appendChild(t);
    setTimeout(function () { if (t.parentNode) t.remove(); }, 4200);
  }

  // Accessible Modal manager
  var _lastFocus = null;
  var _onModalClose = null;

  function closeModal() {
    var bd = document.getElementById('rf-modal-backdrop');
    if (bd) bd.remove();
    if (_onModalClose) {
      var cb = _onModalClose;
      _onModalClose = null;
      cb();
    }
    if (_lastFocus && typeof _lastFocus.focus === 'function') {
      try { _lastFocus.focus(); } catch (e) {}
    }
    _lastFocus = null;
  }

  function openModal(opts) {
    closeModal();
    _lastFocus = document.activeElement;
    _onModalClose = opts.onClose || null;

    var bd = document.createElement('div');
    bd.id = 'rf-modal-backdrop';
    bd.className = 'modal-backdrop';
    bd.addEventListener('click', function (ev) {
      if (ev.target === bd && opts.dismissible !== false) closeModal();
    });

    var dialog = document.createElement('div');
    dialog.className = 'modal ' + (opts.size === 'lg' ? 'modal-lg' : '');
    dialog.setAttribute('role', 'dialog');
    dialog.setAttribute('aria-modal', 'true');
    dialog.setAttribute('aria-labelledby', 'rf-modal-title');
    dialog.tabIndex = -1;

    var head = document.createElement('div');
    head.className = 'modal-head';
    head.innerHTML =
      '<h2 id="rf-modal-title" style="font-size:1.15rem;">' + esc(opts.title || '') + '</h2>' +
      '<button type="button" class="close-btn" id="rf-modal-close" aria-label="Close dialog">&times;</button>';

    var body = document.createElement('div');
    body.className = 'modal-body';
    if (typeof opts.body === 'string') {
      body.innerHTML = opts.body;
    } else if (opts.body instanceof Node) {
      body.appendChild(opts.body);
    }

    dialog.appendChild(head);
    dialog.appendChild(body);

    if (opts.footer) {
      var foot = document.createElement('div');
      foot.className = 'modal-foot';
      if (typeof opts.footer === 'string') {
        foot.innerHTML = opts.footer;
      } else if (opts.footer instanceof Node) {
        foot.appendChild(opts.footer);
      }
      dialog.appendChild(foot);
    }

    bd.appendChild(dialog);
    document.body.appendChild(bd);
    document.getElementById('rf-modal-close').addEventListener('click', closeModal);
    setTimeout(function () {
      var firstInput = dialog.querySelector('input:not([type=hidden]), select, textarea, button:not(#rf-modal-close)');
      if (firstInput) firstInput.focus();
      else dialog.focus();
    }, 20);
    return dialog;
  }

  document.addEventListener('keydown', function (ev) {
    if (ev.key === 'Escape' && document.getElementById('rf-modal-backdrop')) {
      closeModal();
    }
  });

  function confirmDialog(opts) {
    return new Promise(function (resolve) {
      var settled = false;
      function done(val) {
        if (settled) return;
        settled = true;
        closeModal();
        resolve(val);
      }
      var foot = document.createElement('div');
      foot.className = 'row';
      var cancelBtn = document.createElement('button');
      cancelBtn.type = 'button';
      cancelBtn.className = 'btn btn-secondary';
      cancelBtn.textContent = opts.cancelLabel || 'Cancel';
      cancelBtn.onclick = function () { done(false); };
      var okBtn = document.createElement('button');
      okBtn.type = 'button';
      okBtn.className = 'btn ' + (opts.danger ? 'btn-danger-solid' : '');
      okBtn.textContent = opts.confirmLabel || 'Confirm';
      okBtn.onclick = function () { done(true); };
      foot.appendChild(cancelBtn);
      foot.appendChild(okBtn);
      openModal({
        title: opts.title || 'Please confirm',
        body: '<p class="muted">' + esc(opts.message || '') + '</p>',
        footer: foot,
        onClose: function () { if (!settled) { settled = true; resolve(false); } },
      });
    });
  }

  // Resilient WebSocket client
  function connectWS(opts) {
    var rooms = opts.rooms || ['global'];
    var onEvent = opts.onEvent || function () {};
    var onStatus = opts.onStatus || function () {};
    var closedManually = false;
    var retryMs = 1000;
    var ws = null;
    var timer = null;

    function setPill(state, label) {
      var dot = document.getElementById('ws-dot');
      var lbl = document.getElementById('ws-label');
      if (dot) {
        dot.className = 'live-dot' + (state === 'online' ? ' pulse' : state === 'error' ? ' error' : ' offline');
      }
      if (lbl) lbl.textContent = label;
      onStatus(state, label);
    }

    function open() {
      if (closedManually) return;
      var proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
      var url = proto + '//' + location.host + '/ws?rooms=' + encodeURIComponent(rooms.join(','));
      try {
        ws = new WebSocket(url);
      } catch (e) {
        setPill('offline', 'Reconnecting');
        timer = setTimeout(open, retryMs);
        return;
      }
      ws.onopen = function () {
        retryMs = 1000;
        setPill('online', 'Live Sync');
      };
      ws.onmessage = function (ev) {
        try {
          var data = JSON.parse(ev.data);
          if (data && data.event && data.event !== 'system.connected') {
            onEvent(data.event, data.payload || {}, data);
          }
        } catch (e) {}
      };
      ws.onclose = function () {
        if (closedManually) return;
        setPill('offline', 'Reconnecting');
        timer = setTimeout(open, retryMs);
        retryMs = Math.min(10000, Math.round(retryMs * 1.6));
      };
      ws.onerror = function () {
        setPill('offline', 'Offline');
      };
    }

    open();
    return {
      subscribe: function (newRooms) {
        if (ws && ws.readyState === 1) {
          ws.send(JSON.stringify({ action: 'subscribe', rooms: newRooms }));
        }
      },
      close: function () {
        closedManually = true;
        if (timer) clearTimeout(timer);
        if (ws) ws.close();
      },
    };
  }

  // Gentle Web Audio chime (for kitchen orders & urgent alerts)
  function chime(urgent) {
    try {
      var AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      var ctx = new AC();
      var osc = ctx.createOscillator();
      var gain = ctx.createGain();
      osc.type = urgent ? 'triangle' : 'sine';
      osc.frequency.setValueAtTime(urgent ? 880 : 660, ctx.currentTime);
      osc.frequency.setValueAtTime(urgent ? 1046 : 880, ctx.currentTime + 0.14);
      gain.gain.setValueAtTime(0.001, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.14, ctx.currentTime + 0.03);
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.36);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start();
      osc.stop(ctx.currentTime + 0.38);
    } catch (e) {}
  }

  function debounce(fn, ms) {
    var t = null;
    return function () {
      var args = arguments;
      var self = this;
      if (t) clearTimeout(t);
      t = setTimeout(function () { fn.apply(self, args); }, ms || 180);
    };
  }

  async function copyText(text, label) {
    try {
      await navigator.clipboard.writeText(text);
      toast((label || 'Copied') + ' to clipboard.', 'ok');
    } catch (e) {
      var ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      try {
        document.execCommand('copy');
        toast((label || 'Copied') + ' to clipboard.', 'ok');
      } catch (err) {
        toast('Could not copy automatically.', 'warn');
      }
      ta.remove();
    }
  }

  function tableStateBadge(state) {
    var map = {
      AVAILABLE: { cls: 'badge-success', label: 'Available' },
      OCCUPIED: { cls: 'badge-info', label: 'Occupied' },
      BILL_REQUESTED: { cls: 'badge-warning', label: 'Bill Requested' },
      CLEANING: { cls: 'badge-danger', label: 'Cleaning' },
      RESERVED: { cls: 'badge-purple', label: 'Reserved' },
      OUT_OF_SERVICE: { cls: '', label: 'Out of Service' },
    };
    var m = map[state] || { cls: '', label: state };
    return '<span class="badge ' + m.cls + '">' + esc(m.label) + '</span>';
  }

  function orderStatusBadge(status) {
    var map = {
      PENDING: { cls: 'badge-info', label: 'Pending' },
      ACCEPTED: { cls: 'badge-info', label: 'Accepted' },
      PREPARING: { cls: 'badge-warning', label: 'Preparing' },
      READY: { cls: 'badge-success', label: 'Ready' },
      SERVED: { cls: 'badge-success', label: 'Served' },
      COMPLETED: { cls: '', label: 'Completed' },
      CANCELLED: { cls: 'badge-danger', label: 'Cancelled' },
    };
    var m = map[status] || { cls: '', label: status };
    return '<span class="badge ' + m.cls + '">' + esc(m.label) + '</span>';
  }

  function idemKey(prefix) {
    return (prefix || 'id') + '_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 9);
  }

  window.RF = {
    icon: icon,
    esc: esc,
    money: money,
    isVeg: isVeg,
    dietMark: dietMark,
    tagLabel: tagLabel,
    minutesSince: minutesSince,
    timeAgo: timeAgo,
    formatTime: formatTime,
    slaCountdown: slaCountdown,
    api: api,
    toast: toast,
    openModal: openModal,
    closeModal: closeModal,
    confirm: confirmDialog,
    connectWS: connectWS,
    chime: chime,
    debounce: debounce,
    copyText: copyText,
    tableStateBadge: tableStateBadge,
    orderStatusBadge: orderStatusBadge,
    idemKey: idemKey,
  };
})();

/* Rasoi Flow — Unified Restaurant Operations Console Controller */
(function () {
  'use strict';
  var RF = window.RF;
  var esc = RF.esc;
  var money = RF.money;

  var NAV_ITEMS = [
    { group: 'Operations', id: 'overview', label: 'Overview', icon: 'chart', sub: 'Live KPIs, revenue, SLA & guest feedback' },
    { group: 'Operations', id: 'floor', label: 'Floor Map', icon: 'grid', sub: 'Tables, zones, QR standees & transfers' },
    { group: 'Operations', id: 'pos', label: 'POS Counter', icon: 'pos', sub: 'Fast dine-in & takeaway order entry' },
    { group: 'Operations', id: 'kds', label: 'Kitchen KDS', icon: 'flame', sub: 'Station queues, bump & recall tickets' },
    { group: 'Operations', id: 'requests', label: 'Service Bell', icon: 'bell', sub: 'Priority guest requests & SLA timers' },
    { group: 'Management', id: 'billing', label: 'Billing & Pay', icon: 'wallet', sub: 'Cashier confirm, discounts, invoices & refunds' },
    { group: 'Management', id: 'menu', label: 'Menu & 86', icon: 'book', sub: 'Categories, dishes, stock & instant sold-out' },
    { group: 'Management', id: 'host', label: 'Host & Entry', icon: 'door', sub: 'Occupancy, waitlist tokens & reservations' },
    { group: 'Admin', id: 'settings', label: 'Team & Settings', icon: 'settings', sub: 'Staff PINs, taxes, UPI & promo codes' },
    { group: 'Admin', id: 'audit', label: 'Audit Log', icon: 'shield', sub: 'Security, voids, refunds & activity trail' },
  ];

  var state = {
    staff: null,
    view: 'overview',
    branch: null,
    currency: 'INR',
    soundOn: true,
    analytics: null,
    occupancy: null,
    zones: [],
    tables: [],
    categories: [],
    items: [],
    orders: [],
    requests: [],
    bills: [],
    pendingPayments: [],
    waitlist: [],
    reservations: [],
    entryEvents: [],
    staffList: [],
    feedback: [],
    auditLogs: [],
    // Filters & local UI state
    kdsStation: 'ALL',
    kdsShowServed: false,
    reqShowHistory: false,
    menuSearch: '',
    menuCat: 'ALL',
    posMode: 'DINE_IN',
    posTableId: '',
    posGuestName: '',
    posSearch: '',
    posCat: 'ALL',
    posCart: [],
    pinValue: '',
    ws: null,
    tickTimer: null,
  };

  function announce(msg) {
    var el = document.getElementById('ops-sr-status');
    if (el) el.textContent = msg;
  }

  function defaultViewForRole(role) {
    if (role === 'KITCHEN') return 'kds';
    if (role === 'CASHIER') return 'billing';
    if (role === 'RUNNER') return 'requests';
    return 'overview';
  }

  // ---------- PIN GATE ----------
  function renderPinDots() {
    var dots = document.querySelectorAll('#pin-dots .pin-dot');
    dots.forEach(function (d, i) {
      d.classList.toggle('filled', i < state.pinValue.length);
    });
  }

  function setPinError(msg) {
    var el = document.getElementById('pin-error');
    el.textContent = msg || '';
    el.classList.toggle('hidden', !msg);
  }

  async function submitPin(pinOverride) {
    var pin = (pinOverride !== undefined ? pinOverride : state.pinValue).trim();
    if (pin.length < 4) {
      setPinError('Please enter at least 4 digits.');
      return;
    }
    setPinError('');
    try {
      var res = await RF.api('/v1/auth/staff/login', { method: 'POST', body: { pin: pin } });
      window.__rfAuthToken = res.token;
      state.staff = res.staff;
      state.pinValue = '';
      renderPinDots();
      enterConsole();
    } catch (e) {
      state.pinValue = '';
      renderPinDots();
      setPinError(e.message || 'Unrecognized PIN');
    }
  }

  async function checkExistingSession() {
    try {
      var res = await RF.api('/v1/auth/me');
      if (res.claims && res.claims.role && res.claims.role !== 'GUEST') {
        state.staff = {
          id: res.claims.sub,
          name: res.claims.name || res.claims.role,
          role: res.claims.role,
        };
        enterConsole();
        return;
      }
    } catch (e) {}
    document.getElementById('pin-gate').classList.remove('hidden');
    document.getElementById('ops-shell').classList.add('hidden');
  }

  async function enterConsole() {
    document.getElementById('pin-gate').classList.add('hidden');
    document.getElementById('ops-shell').classList.remove('hidden');
    document.getElementById('staff-badge-name').textContent = state.staff.name || state.staff.role;
    state.view = defaultViewForRole(state.staff.role);
    await refreshAll();
    renderNav();
    renderView();
    connectRealtime();
    if (!state.tickTimer) {
      state.tickTimer = setInterval(function () {
        if (state.view === 'kds' || state.view === 'requests') renderView();
      }, 15000);
    }
  }

  // ---------- DATA LOADING ----------
  async function refreshAll() {
    var results = await Promise.all([
      RF.api('/v1/analytics/summary'),
      RF.api('/v1/tables'),
      RF.api('/v1/menu?includeInactive=true'),
      RF.api('/v1/orders'),
      RF.api('/v1/requests?includeHistory=true'),
      RF.api('/v1/bills'),
      RF.api('/v1/entry/occupancy'),
      RF.api('/v1/reservations'),
      RF.api('/v1/auth/staff/list'),
      RF.api('/v1/feedback'),
      RF.api('/v1/settings'),
      RF.api('/v1/audit?limit=100'),
    ]);

    state.analytics = results[0].summary;
    state.occupancy = results[0].occupancy;
    state.zones = results[1].zones || [];
    state.tables = results[1].tables || [];
    state.categories = results[2].categories || [];
    state.items = results[2].items || [];
    state.orders = results[3].orders || [];
    state.requests = results[4].requests || [];
    state.bills = results[5].bills || [];
    state.pendingPayments = results[5].pendingPayments || [];
    state.entryEvents = results[6].recentEvents || [];
    state.waitlist = results[6].waitlist || [];
    state.reservations = results[7].reservations || [];
    state.staffList = results[8].staff || [];
    state.feedback = results[9].feedback || [];
    state.branch = results[10].branch;
    state.currency = (state.branch && state.branch.currency) || 'INR';
    state.auditLogs = results[11].logs || [];

    if (!state.posTableId && state.tables.length) {
      var occ = state.tables.find(function (t) { return t.state === 'OCCUPIED'; });
      state.posTableId = (occ || state.tables[0]).id;
    }

    updateTopBar();
    renderNav();
  }

  function updateTopBar() {
    if (state.branch) {
      document.getElementById('ops-branch-name').textContent = state.branch.name;
      var open = !(state.branch.settings && state.branch.settings.serviceOpen === false);
      var btn = document.getElementById('btn-service-toggle');
      btn.textContent = open ? 'Ordering Open' : 'Ordering Paused';
      btn.className = 'btn btn-sm ' + (open ? 'btn-success' : 'btn-danger-solid');
    }
    var snd = document.getElementById('btn-sound-toggle');
    snd.textContent = state.soundOn ? 'Sound On' : 'Muted';
    snd.setAttribute('aria-pressed', state.soundOn ? 'true' : 'false');
  }

  function navBadge(id) {
    if (id === 'kds') {
      var n = state.orders.filter(function (o) { return ['PENDING', 'ACCEPTED', 'PREPARING'].indexOf(o.status) >= 0; }).length;
      return n ? { count: n, cls: '' } : null;
    }
    if (id === 'requests') {
      var open = state.requests.filter(function (r) { return ['RESOLVED', 'CANCELLED'].indexOf(r.status) < 0; });
      var urgent = open.some(function (r) { return r.priority === 'URGENT' || r.status === 'ESCALATED'; });
      return open.length ? { count: open.length, cls: urgent ? 'danger' : '' } : null;
    }
    if (id === 'billing') {
      var p = state.pendingPayments.length;
      return p ? { count: p, cls: 'success' } : null;
    }
    if (id === 'host') {
      return state.waitlist.length ? { count: state.waitlist.length, cls: '' } : null;
    }
    if (id === 'menu') {
      var out = state.items.filter(function (i) { return !i.isAvailable; }).length;
      return out ? { count: out, cls: 'danger' } : null;
    }
    return null;
  }

  function renderNav() {
    var nav = document.getElementById('ops-nav');
    var lastGroup = '';
    var html = '';
    NAV_ITEMS.forEach(function (item) {
      if (item.group !== lastGroup) {
        lastGroup = item.group;
        html += '<div class="ops-nav-label">' + esc(item.group) + '</div>';
      }
      var b = navBadge(item.id);
      var active = state.view === item.id;
      html += '<button type="button" class="ops-nav-btn ' + (active ? 'active' : '') + '" data-nav="' + item.id + '" ' + (active ? 'aria-current="page"' : '') + '>' +
        '<span class="nav-left">' + RF.icon(item.icon, 'sm') + '<span>' + esc(item.label) + '</span></span>' +
        (b ? '<span class="ops-nav-badge ' + b.cls + '">' + b.count + '</span>' : '') +
      '</button>';
    });
    nav.innerHTML = html;
    nav.querySelectorAll('[data-nav]').forEach(function (btn) {
      btn.onclick = function () {
        state.view = btn.dataset.nav;
        closeSidebar();
        renderNav();
        renderView();
      };
    });
  }

  function closeSidebar() {
    document.getElementById('ops-sidebar').classList.remove('open');
    document.getElementById('ops-backdrop').classList.remove('open');
    document.getElementById('btn-sidebar-toggle').setAttribute('aria-expanded', 'false');
  }

  function renderView() {
    var meta = NAV_ITEMS.find(function (n) { return n.id === state.view; }) || NAV_ITEMS[0];
    document.getElementById('ops-view-title').textContent = meta.label;
    document.getElementById('ops-view-sub').textContent = meta.sub;
    var main = document.getElementById('ops-main-content');

    switch (state.view) {
      case 'overview': renderOverview(main); break;
      case 'floor': renderFloor(main); break;
      case 'pos': renderPOS(main); break;
      case 'kds': renderKDS(main); break;
      case 'requests': renderRequests(main); break;
      case 'billing': renderBilling(main); break;
      case 'menu': renderMenu(main); break;
      case 'host': renderHost(main); break;
      case 'settings': renderSettings(main); break;
      case 'audit': renderAudit(main); break;
    }
  }

  // ---------- 1. OVERVIEW ----------
  function renderOverview(el) {
    var a = state.analytics || {};
    var occ = state.occupancy || {};
    var cur = state.currency;
    var maxRev = Math.max(100, ...(a.hourlyFootfall || []).map(function (b) { return b.revenueMinor || 0; }));
    var maxCat = Math.max(100, ...(a.categoryBreakdown || []).map(function (c) { return c.revenueMinor || 0; }));

    var urgentReqs = state.requests.filter(function (r) {
      return (r.priority === 'URGENT' || r.status === 'ESCALATED') && ['RESOLVED', 'CANCELLED'].indexOf(r.status) < 0;
    });

    el.innerHTML =
      (urgentReqs.length ? '<div class="callout-banner danger" role="alert"><div><strong>' + urgentReqs.length + ' Urgent / Escalated Guest Request(s)</strong><div class="small">Tables: ' + esc(urgentReqs.map(function (r) { return r.tableCode; }).join(', ')) + '</div></div><button type="button" class="btn btn-danger-solid btn-sm" id="ov-go-reqs">Handle Now</button></div>' : '') +

      '<div class="grid-4">' +
        '<div class="card kpi-card"><span class="kpi-label">Gross Order Value</span><span class="kpi-value">' + money(a.revenueMinor, cur) + '</span><span class="kpi-meta">' + (a.totalOrders || 0) + ' orders • ' + (a.activeOrders || 0) + ' active</span></div>' +
        '<div class="card kpi-card"><span class="kpi-label">Collected Payments</span><span class="kpi-value text-success">' + money(a.collectedRevenueMinor, cur) + '</span><span class="kpi-meta">Open dues: ' + money(a.openDuesMinor, cur) + '</span></div>' +
        '<div class="card kpi-card"><span class="kpi-label">Request SLA</span><span class="kpi-value">' + (a.slaCompliancePct !== undefined ? a.slaCompliancePct : 100) + '%</span><span class="kpi-meta">' + (a.escalatedRequests || 0) + ' escalated • ' + (a.openRequests || 0) + ' open</span></div>' +
        '<div class="card kpi-card"><span class="kpi-label">Floor Occupancy</span><span class="kpi-value">' + (occ.utilizationPct || 0) + '%</span><span class="kpi-meta">' + (occ.tablesAvailable || 0) + ' open • ' + (occ.tablesCleaning || 0) + ' cleaning</span></div>' +
      '</div>' +

      '<div class="grid-2">' +
        '<section class="card stack-sm">' +
          '<div class="row-between"><h2 style="font-size:1.05rem;">Hourly Revenue (Last 6 Hours)</h2><div class="row"><a class="btn btn-secondary btn-xs" href="/v1/analytics/export/orders.csv">Orders CSV</a><a class="btn btn-secondary btn-xs" href="/v1/analytics/export/bills.csv">Bills CSV</a></div></div>' +
          '<div class="bar-chart" role="img" aria-label="Hourly revenue chart">' +
            (a.hourlyFootfall || []).map(function (b) {
              var h = Math.max(4, Math.round(((b.revenueMinor || 0) / maxRev) * 100));
              return '<div class="bar-col"><span class="xs mono muted">' + (b.orders || 0) + 'o</span><div class="bar-fill" style="height:' + h + '%;" title="' + esc(b.hour + ': ' + money(b.revenueMinor, cur)) + '"></div><span class="xs mono muted">' + esc(b.hour) + '</span></div>';
            }).join('') +
          '</div>' +
        '</section>' +

        '<section class="card stack-sm">' +
          '<h2 style="font-size:1.05rem;">Revenue by Category</h2>' +
          ((a.categoryBreakdown || []).length ? (a.categoryBreakdown || []).map(function (c) {
            var pct = Math.max(4, Math.round((c.revenueMinor / maxCat) * 100));
            return '<div class="stack-xs"><div class="row-between small"><strong>' + esc(c.name) + '</strong><span class="mono">' + money(c.revenueMinor, cur) + ' (' + c.quantity + ')</span></div><div class="progress-track"><div class="progress-fill" style="width:' + pct + '%;"></div></div></div>';
          }).join('') : '<p class="muted small">Sales breakdown appears as orders come in.</p>') +
        '</section>' +
      '</div>' +

      '<div class="grid-3">' +
        '<section class="card stack-sm">' +
          '<h2 style="font-size:1.05rem;">Top Selling Dishes</h2>' +
          ((a.topItems || []).map(function (ti) {
            return '<div class="row-between small" style="border-bottom:1px solid var(--border);padding-bottom:6px;"><span>' + esc(ti.name) + ' <span class="muted">(' + ti.quantity + ')</span></span><strong class="mono">' + money(ti.revenueMinor, cur) + '</strong></div>';
          }).join('') || '<p class="muted small">No sales yet.</p>') +
        '</section>' +

        '<section class="card stack-sm">' +
          '<h2 style="font-size:1.05rem;">Kitchen Station Load</h2>' +
          ['HOT', 'GRILL', 'COLD', 'BAR'].map(function (st) {
            var q = (a.stationQueue || {})[st] || 0;
            return '<div class="row-between small"><span class="mono bold">' + st + '</span><span class="badge ' + (q > 4 ? 'badge-danger' : q > 0 ? 'badge-warning' : 'badge-success') + '">' + q + ' queued</span></div>';
          }).join('') +
          '<hr class="divider" />' +
          '<h3 style="font-size:0.95rem;">Payment Mix</h3>' +
          ((a.paymentBreakdown || []).map(function (p) {
            return '<div class="row-between small"><span>' + esc(p.provider) + ' (' + p.count + ')</span><strong class="mono">' + money(p.amountMinor, cur) + '</strong></div>';
          }).join('') || '<span class="xs muted">No settled payments yet.</span>') +
        '</section>' +

        '<section class="card stack-sm">' +
          '<div class="row-between"><h2 style="font-size:1.05rem;">Guest Feedback</h2><span class="badge badge-warning">' + (a.avgRating || '—') + ' ★ (' + (a.feedbackCount || 0) + ')</span></div>' +
          (state.feedback.slice(0, 4).map(function (f) {
            return '<div style="padding:8px;border-radius:8px;background:var(--surface-2);" class="stack-xs"><div class="row-between xs"><strong>Table ' + esc(f.tableCode) + '</strong><span class="mono bold">' + '★'.repeat(f.rating) + '</span></div>' + (f.comment ? '<span class="small muted">“' + esc(f.comment) + '”</span>' : '') + '</div>';
          }).join('') || '<p class="muted small">No feedback submitted yet.</p>') +
        '</section>' +
      '</div>';

    var goReqs = document.getElementById('ov-go-reqs');
    if (goReqs) goReqs.onclick = function () { state.view = 'requests'; renderNav(); renderView(); };
  }

  // ---------- 2. FLOOR MAP ----------
  function renderFloor(el) {
    var occ = state.occupancy || {};
    var html =
      '<div class="row-between">' +
        '<div class="row">' +
          '<span class="badge badge-success">' + (occ.tablesAvailable || 0) + ' Available</span>' +
          '<span class="badge badge-info">' + (occ.tablesOccupied || 0) + ' Occupied</span>' +
          '<span class="badge badge-danger">' + (occ.tablesCleaning || 0) + ' Cleaning</span>' +
          '<span class="badge badge-purple">' + (occ.tablesReserved || 0) + ' Reserved</span>' +
        '</div>' +
        '<div class="row">' +
          '<button type="button" class="btn btn-secondary btn-sm" id="btn-add-zone">+ Zone</button>' +
          '<button type="button" class="btn btn-sm" id="btn-add-table">+ Add Table</button>' +
        '</div>' +
      '</div>';

    state.zones.forEach(function (z) {
      var zTables = state.tables.filter(function (t) { return t.zoneId === z.id; });
      html += '<section class="card stack-sm">' +
        '<div class="row-between"><h2 style="font-size:1.05rem;">' + esc(z.name) + '</h2><span class="xs muted">' + zTables.length + ' tables</span></div>' +
        '<div class="floor-grid">' +
          zTables.map(function (t) {
            return '<button type="button" class="tbl-card st-' + t.state + '" data-tbl="' + esc(t.id) + '">' +
              '<div class="row-between"><strong class="mono" style="font-size:1.2rem;">' + esc(t.code) + '</strong>' + RF.tableStateBadge(t.state) + '</div>' +
              '<div class="xs muted">' + t.capacity + ' seats' + (t.elapsedMinutes ? ' • ' + t.elapsedMinutes + 'm' : '') + '</div>' +
              '<div class="row" style="gap:4px;">' +
                (t.readyOrdersCount ? '<span class="badge badge-success">' + t.readyOrdersCount + ' Ready</span>' : '') +
                (t.openRequestsCount ? '<span class="badge ' + (t.hasUrgentRequest ? 'badge-danger' : 'badge-warning') + '">' + t.openRequestsCount + ' Bell</span>' : '') +
                (t.activeBillTotalMinor > 0 ? '<span class="mono xs bold">' + money(t.activeBillTotalMinor, state.currency) + '</span>' : '') +
              '</div>' +
            '</button>';
          }).join('') +
        '</div>' +
      '</section>';
    });

    el.innerHTML = html;
    el.querySelectorAll('[data-tbl]').forEach(function (btn) {
      btn.onclick = function () {
        var t = state.tables.find(function (x) { return x.id === btn.dataset.tbl; });
        if (t) openTableModal(t);
      };
    });
    document.getElementById('btn-add-zone').onclick = openAddZoneModal;
    document.getElementById('btn-add-table').onclick = openAddTableModal;
  }

  function openTableModal(t) {
    var openTables = state.tables.filter(function (x) { return x.id !== t.id && (x.state === 'AVAILABLE' || x.state === 'RESERVED'); });
    var body = document.createElement('div');
    body.className = 'stack';
    body.innerHTML =
      '<div class="row-between"><div class="row">' + RF.tableStateBadge(t.state) + '<span class="small muted">' + t.capacity + ' seats • QR v' + t.qrSecretVersion + '</span></div>' +
        '<a class="btn btn-secondary btn-xs" href="/customer?table=' + encodeURIComponent(t.code) + '&qr=' + encodeURIComponent(t.qrToken) + '" target="_blank" rel="noopener">Open Guest View ↗</a>' +
      '</div>' +
      '<div class="row" style="gap:16px;align-items:center;">' +
        '<div class="qr-box"><img src="/v1/qr/table/' + encodeURIComponent(t.id) + '?size=140" width="140" height="140" alt="QR code for Table ' + esc(t.code) + '" /></div>' +
        '<div class="stack-sm grow">' +
          '<div class="small muted">Guests scan this QR to check in straight to Table ' + esc(t.code) + '.</div>' +
          '<div class="row">' +
            '<button type="button" class="btn btn-secondary btn-sm" id="tm-rotate-qr">Rotate QR</button>' +
            '<button type="button" class="btn btn-secondary btn-sm" id="tm-pos">Take POS Order</button>' +
          '</div>' +
        '</div>' +
      '</div>' +
      '<hr class="divider" />' +
      '<div class="stack-sm">' +
        '<span class="small bold">Change Table State</span>' +
        '<div class="row">' +
          ['AVAILABLE', 'OCCUPIED', 'BILL_REQUESTED', 'CLEANING', 'RESERVED', 'OUT_OF_SERVICE'].map(function (st) {
            return '<button type="button" class="btn btn-sm ' + (t.state === st ? '' : 'btn-secondary') + '" data-tstate="' + st + '" ' + (t.state === st ? 'disabled' : '') + '>' + st.replace(/_/g, ' ') + '</button>';
          }).join('') +
        '</div>' +
      '</div>' +
      (t.currentSessionId && openTables.length ?
        '<div class="stack-sm"><span class="small bold">Transfer Active Session To</span><div class="row">' +
          '<select id="tm-transfer-target" class="select grow">' + openTables.map(function (x) { return '<option value="' + esc(x.id) + '">' + esc(x.code) + ' (' + x.capacity + ' seats)</option>'; }).join('') + '</select>' +
          '<button type="button" class="btn btn-secondary btn-sm" id="tm-transfer-btn">Transfer</button>' +
        '</div></div>' : '');

    RF.openModal({ title: 'Table ' + t.code, body: body });

    body.querySelectorAll('[data-tstate]').forEach(function (b) {
      b.onclick = async function () {
        try {
          await RF.api('/v1/tables/' + encodeURIComponent(t.id) + '/state', { method: 'PATCH', body: { state: b.dataset.tstate } });
          RF.toast('Table ' + t.code + ' → ' + b.dataset.tstate.replace(/_/g, ' '), 'ok');
          RF.closeModal();
          await refreshAll();
          renderView();
        } catch (e) { RF.toast(e.message, 'err'); }
      };
    });
    document.getElementById('tm-rotate-qr').onclick = async function () {
      try {
        await RF.api('/v1/tables/' + encodeURIComponent(t.id) + '/rotate-qr', { method: 'POST' });
        RF.toast('QR code rotated for Table ' + t.code, 'ok');
        RF.closeModal();
        await refreshAll();
        renderView();
      } catch (e) { RF.toast(e.message, 'err'); }
    };
    document.getElementById('tm-pos').onclick = function () {
      state.posMode = 'DINE_IN';
      state.posTableId = t.id;
      state.view = 'pos';
      RF.closeModal();
      renderNav();
      renderView();
    };
    var trBtn = document.getElementById('tm-transfer-btn');
    if (trBtn) {
      trBtn.onclick = async function () {
        var targetId = document.getElementById('tm-transfer-target').value;
        try {
          await RF.api('/v1/tables/' + encodeURIComponent(t.id) + '/transfer', { method: 'POST', body: { targetTableId: targetId } });
          RF.toast('Session transferred!', 'ok');
          RF.closeModal();
          await refreshAll();
          renderView();
        } catch (e) { RF.toast(e.message, 'err'); }
      };
    }
  }

  function openAddZoneModal() {
    var body = '<div class="field"><label class="field-label" for="nz-name">Zone Name</label><input id="nz-name" class="input" placeholder="e.g. Rooftop Terrace" /></div>';
    var foot = '<button type="button" class="btn" id="nz-save">Create Zone</button>';
    RF.openModal({ title: 'Add Dining Zone', body: body, footer: foot });
    document.getElementById('nz-save').onclick = async function () {
      var name = document.getElementById('nz-name').value.trim();
      if (!name) return;
      try {
        await RF.api('/v1/tables/zones', { method: 'POST', body: { name: name } });
        RF.toast('Zone created', 'ok');
        RF.closeModal();
        await refreshAll();
        renderView();
      } catch (e) { RF.toast(e.message, 'err'); }
    };
  }

  function openAddTableModal() {
    var body =
      '<div class="field"><label class="field-label" for="nt-code">Table Code</label><input id="nt-code" class="input" placeholder="e.g. T5" /></div>' +
      '<div class="field"><label class="field-label" for="nt-cap">Seat Capacity</label><input id="nt-cap" type="number" min="1" max="24" value="4" class="input" /></div>' +
      '<div class="field"><label class="field-label" for="nt-zone">Zone</label><select id="nt-zone" class="select">' +
        state.zones.map(function (z) { return '<option value="' + esc(z.id) + '">' + esc(z.name) + '</option>'; }).join('') +
      '</select></div>';
    var foot = '<button type="button" class="btn" id="nt-save">Add Table</button>';
    RF.openModal({ title: 'Add Table', body: body, footer: foot });
    document.getElementById('nt-save').onclick = async function () {
      try {
        await RF.api('/v1/tables', {
          method: 'POST',
          body: {
            code: document.getElementById('nt-code').value.trim(),
            capacity: Number(document.getElementById('nt-cap').value || 4),
            zoneId: document.getElementById('nt-zone').value,
          },
        });
        RF.toast('Table added', 'ok');
        RF.closeModal();
        await refreshAll();
        renderView();
      } catch (e) { RF.toast(e.message, 'err'); }
    };
  }

  // ---------- 3. POS COUNTER ----------
  function renderPOS(el) {
    var q = state.posSearch.toLowerCase();
    var items = state.items.filter(function (i) {
      if (!i.isAvailable) return false;
      if (state.posCat !== 'ALL' && i.categoryId !== state.posCat) return false;
      if (q && i.name.toLowerCase().indexOf(q) < 0) return false;
      return true;
    });
    var sub = state.posCart.reduce(function (acc, c) { return acc + c.unitPriceMinor * c.quantity; }, 0);
    var taxBps = (state.branch && state.branch.taxRateBps) || 500;
    var tax = Math.round((sub * taxBps) / 10000);

    el.innerHTML =
      '<div class="pos-split">' +
        '<div class="stack">' +
          '<div class="row">' +
            '<div class="search-wrap"><svg class="icon icon-sm" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/></svg><input id="pos-search" class="input" placeholder="Search dishes…" value="' + esc(state.posSearch) + '" /></div>' +
          '</div>' +
          '<div class="cat-scroll">' +
            '<button type="button" class="chip chip-accent ' + (state.posCat === 'ALL' ? 'active' : '') + '" data-pcat="ALL">All</button>' +
            state.categories.map(function (c) {
              return '<button type="button" class="chip chip-accent ' + (state.posCat === c.id ? 'active' : '') + '" data-pcat="' + esc(c.id) + '">' + esc(c.name) + '</button>';
            }).join('') +
          '</div>' +
          '<div class="grid-3">' +
            items.map(function (i) {
              return '<button type="button" class="card card-tight stack-xs" style="text-align:left;cursor:pointer;font-family:inherit;" data-padd="' + esc(i.id) + '">' +
                '<div class="row-between">' + RF.dietMark(i.dietaryTags) + '<span class="mono xs muted">' + esc(i.station) + '</span></div>' +
                '<strong class="small">' + esc(i.name) + '</strong>' +
                '<strong class="mono small text-accent">' + money(i.priceMinor, state.currency) + '</strong>' +
              '</button>';
            }).join('') +
          '</div>' +
        '</div>' +

        '<aside class="card stack" style="position:sticky;top:74px;">' +
          '<h2 style="font-size:1.1rem;">Current Ticket</h2>' +
          '<div class="row">' +
            '<button type="button" class="chip ' + (state.posMode === 'DINE_IN' ? 'active' : '') + '" id="pos-mode-dine">Dine-In</button>' +
            '<button type="button" class="chip ' + (state.posMode === 'TAKEAWAY' ? 'active' : '') + '" id="pos-mode-take">Takeaway</button>' +
          '</div>' +
          (state.posMode === 'DINE_IN' ?
            '<select id="pos-table-sel" class="select">' + state.tables.map(function (t) { return '<option value="' + esc(t.id) + '" ' + (t.id === state.posTableId ? 'selected' : '') + '>Table ' + esc(t.code) + ' (' + t.state.replace(/_/g, ' ') + ')</option>'; }).join('') + '</select>' :
            '<input id="pos-guest-name" class="input" placeholder="Guest name" value="' + esc(state.posGuestName) + '" />') +
          '<div class="stack-xs">' +
            (state.posCart.map(function (c, idx) {
              return '<div class="row-between small" style="border-bottom:1px solid var(--border);padding-bottom:6px;">' +
                '<span class="grow"><strong>' + c.quantity + '×</strong> ' + esc(c.name) + '</span>' +
                '<div class="row" style="gap:4px;">' +
                  '<button type="button" class="btn btn-secondary btn-xs" data-pdec="' + idx + '">−</button>' +
                  '<button type="button" class="btn btn-secondary btn-xs" data-pinc="' + idx + '">+</button>' +
                '</div>' +
                '<span class="mono">' + money(c.unitPriceMinor * c.quantity, state.currency) + '</span>' +
              '</div>';
            }).join('') || '<p class="muted small">Tap dishes on the left to add them to this ticket.</p>') +
          '</div>' +
          '<div class="stack-xs small">' +
            '<div class="row-between"><span class="muted">Subtotal</span><span class="mono">' + money(sub, state.currency) + '</span></div>' +
            '<div class="row-between"><span class="muted">GST</span><span class="mono">' + money(tax, state.currency) + '</span></div>' +
            '<div class="row-between bold" style="font-size:1.05rem;"><span>Total</span><span class="mono">' + money(sub + tax, state.currency) + '</span></div>' +
          '</div>' +
          '<button type="button" class="btn btn-lg btn-block" id="pos-fire" ' + (!state.posCart.length ? 'disabled' : '') + '>Fire to Kitchen</button>' +
        '</aside>' +
      '</div>';

    document.getElementById('pos-search').oninput = function (e) { state.posSearch = e.target.value; renderPOS(el); };
    el.querySelectorAll('[data-pcat]').forEach(function (b) { b.onclick = function () { state.posCat = b.dataset.pcat; renderPOS(el); }; });
    el.querySelectorAll('[data-padd]').forEach(function (b) {
      b.onclick = function () {
        var mi = state.items.find(function (x) { return x.id === b.dataset.padd; });
        if (!mi) return;
        var ex = state.posCart.find(function (c) { return c.menuItemId === mi.id; });
        if (ex) ex.quantity += 1;
        else state.posCart.push({ menuItemId: mi.id, name: mi.name, unitPriceMinor: mi.priceMinor, quantity: 1 });
        renderPOS(el);
      };
    });
    el.querySelectorAll('[data-pdec]').forEach(function (b) {
      b.onclick = function () {
        var i = Number(b.dataset.pdec);
        state.posCart[i].quantity -= 1;
        if (state.posCart[i].quantity <= 0) state.posCart.splice(i, 1);
        renderPOS(el);
      };
    });
    el.querySelectorAll('[data-pinc]').forEach(function (b) {
      b.onclick = function () { state.posCart[Number(b.dataset.pinc)].quantity += 1; renderPOS(el); };
    });
    document.getElementById('pos-mode-dine').onclick = function () { state.posMode = 'DINE_IN'; renderPOS(el); };
    document.getElementById('pos-mode-take').onclick = function () { state.posMode = 'TAKEAWAY'; renderPOS(el); };
    var tSel = document.getElementById('pos-table-sel');
    if (tSel) tSel.onchange = function (e) { state.posTableId = e.target.value; };
    var gInp = document.getElementById('pos-guest-name');
    if (gInp) gInp.oninput = function (e) { state.posGuestName = e.target.value; };
    document.getElementById('pos-fire').onclick = async function () {
      try {
        var res = await RF.api('/v1/orders', {
          method: 'POST',
          body: {
            type: state.posMode,
            tableId: state.posMode === 'DINE_IN' ? state.posTableId : undefined,
            guestName: state.posMode === 'TAKEAWAY' ? (state.posGuestName || 'Walk-In') : undefined,
            idempotencyKey: RF.idemKey('pos'),
            items: state.posCart.map(function (c) { return { menuItemId: c.menuItemId, quantity: c.quantity }; }),
          },
        });
        state.posCart = [];
        RF.toast('Fired Order ' + res.order.orderNumber + ' to kitchen!', 'ok');
        await refreshAll();
        renderView();
      } catch (e) { RF.toast(e.message, 'err'); }
    };
  }

  // ---------- 4. KITCHEN KDS ----------
  function renderKDS(el) {
    var allowed = state.kdsShowServed ? ['SERVED', 'COMPLETED'] : ['PENDING', 'ACCEPTED', 'PREPARING', 'READY'];
    var orders = state.orders.filter(function (o) {
      if (allowed.indexOf(o.status) < 0) return false;
      if (state.kdsStation === 'ALL') return true;
      return (o.items || []).some(function (i) { return i.station === state.kdsStation && i.status !== 'CANCELLED'; });
    }).sort(function (a, b) { return a.placedAt < b.placedAt ? -1 : 1; });

    el.innerHTML =
      '<div class="row-between">' +
        '<div class="row" role="tablist" aria-label="Prep station filter">' +
          ['ALL', 'HOT', 'GRILL', 'COLD', 'BAR'].map(function (st) {
            return '<button type="button" class="chip chip-accent ' + (state.kdsStation === st ? 'active' : '') + '" data-kst="' + st + '">' + st + '</button>';
          }).join('') +
        '</div>' +
        '<button type="button" class="btn btn-secondary btn-sm" id="kds-toggle-served">' + (state.kdsShowServed ? 'Show Active Queue' : 'Show Served / Recall') + '</button>' +
      '</div>' +
      (orders.length ? '<div class="kds-grid">' + orders.map(function (o) {
        var mins = RF.minutesSince(o.placedAt);
        var ageCls = o.status === 'READY' ? 'is-ready' : mins >= 15 ? 'age-late' : mins >= 8 ? 'age-warn' : '';
        var items = (o.items || []).filter(function (i) { return state.kdsStation === 'ALL' || i.station === state.kdsStation; });
        return '<article class="kds-ticket ' + ageCls + '">' +
          '<div class="row-between">' +
            '<div class="row"><strong class="mono" style="font-size:1.3rem;">' + esc(o.orderNumber) + '</strong><span class="badge">' + esc(o.tableCode ? 'Table ' + o.tableCode : ('Takeaway' + (o.guestName ? ' • ' + o.guestName : ''))) + '</span></div>' +
            '<span class="mono xs bold ' + (mins >= 15 ? 'text-danger' : mins >= 8 ? 'text-warning' : 'muted') + '">' + mins + 'm</span>' +
          '</div>' +
          (o.notes ? '<div class="callout-banner warn small" style="padding:6px 10px;">Note: ' + esc(o.notes) + '</div>' : '') +
          '<div class="stack-xs">' + items.map(function (i) {
            var nxt = i.status === 'QUEUED' ? 'PREPARING' : i.status === 'PREPARING' ? 'READY' : i.status === 'READY' ? 'SERVED' : '';
            var mods = (i.selectedModifiers || []).map(function (m) { return m.label; }).join(', ');
            return '<button type="button" class="kds-item-row st-' + i.status + '" data-kitem="' + esc(o.id + '|' + i.id + '|' + nxt) + '" ' + (!nxt ? 'disabled' : '') + '>' +
              '<div><strong class="small">' + i.quantity + '× ' + esc(i.nameSnapshot) + '</strong><div class="xs muted">' + esc(i.station) + (mods ? ' • ' + esc(mods) : '') + (i.specialInstructions ? ' • ' + esc(i.specialInstructions) : '') + '</div></div>' +
              '<span class="badge ' + (i.status === 'READY' || i.status === 'SERVED' ? 'badge-success' : i.status === 'PREPARING' ? 'badge-warning' : '') + '">' + esc(i.status) + '</span>' +
            '</button>';
          }).join('') + '</div>' +
          '<div class="row" style="margin-top:auto;">' +
            (state.kdsShowServed ?
              '<button type="button" class="btn btn-secondary btn-block" data-krecall="' + esc(o.id) + '">Recall to Kitchen</button>' :
              (o.status === 'READY' ?
                '<button type="button" class="btn btn-block" data-kbump="' + esc(o.id + '|SERVED') + '">Mark Served</button>' :
                '<button type="button" class="btn btn-success btn-block" data-kbump="' + esc(o.id + '|READY') + '">Mark All Ready</button>')) +
          '</div>' +
        '</article>';
      }).join('') + '</div>' : '<div class="empty-state"><strong>Kitchen queue is clear</strong><p class="small">New dine-in and takeaway tickets will appear here instantly.</p></div>');

    el.querySelectorAll('[data-kst]').forEach(function (b) { b.onclick = function () { state.kdsStation = b.dataset.kst; renderKDS(el); }; });
    document.getElementById('kds-toggle-served').onclick = function () { state.kdsShowServed = !state.kdsShowServed; renderKDS(el); };
    el.querySelectorAll('[data-kitem]').forEach(function (b) {
      b.onclick = async function () {
        var parts = b.dataset.kitem.split('|');
        if (!parts[2]) return;
        try {
          await RF.api('/v1/orders/' + encodeURIComponent(parts[0]) + '/items/' + encodeURIComponent(parts[1]) + '/status', { method: 'PATCH', body: { status: parts[2] } });
          await refreshAll(); renderView();
        } catch (e) { RF.toast(e.message, 'err'); }
      };
    });
    el.querySelectorAll('[data-kbump]').forEach(function (b) {
      b.onclick = async function () {
        var parts = b.dataset.kbump.split('|');
        try {
          await RF.api('/v1/orders/' + encodeURIComponent(parts[0]) + '/bump', { method: 'POST', body: { targetStatus: parts[1] } });
          RF.toast('Order marked ' + parts[1], 'ok');
          await refreshAll(); renderView();
        } catch (e) { RF.toast(e.message, 'err'); }
      };
    });
    el.querySelectorAll('[data-krecall]').forEach(function (b) {
      b.onclick = async function () {
        try {
          await RF.api('/v1/orders/' + encodeURIComponent(b.dataset.krecall) + '/recall', { method: 'POST' });
          RF.toast('Order recalled to Preparing', 'ok');
          state.kdsShowServed = false;
          await refreshAll(); renderView();
        } catch (e) { RF.toast(e.message, 'err'); }
      };
    });
  }

  // ---------- 5. SERVICE REQUESTS ----------
  function renderRequests(el) {
    var list = state.requests.filter(function (r) {
      var closed = r.status === 'RESOLVED' || r.status === 'CANCELLED';
      return state.reqShowHistory ? closed : !closed;
    });
    el.innerHTML =
      '<div class="row-between">' +
        '<span class="small bold">' + list.length + (state.reqShowHistory ? ' completed request(s)' : ' open request(s)') + '</span>' +
        '<button type="button" class="btn btn-secondary btn-sm" id="req-toggle-hist">' + (state.reqShowHistory ? 'Show Active Queue' : 'Show History') + '</button>' +
      '</div>' +
      (list.length ? '<div class="stack-sm">' + list.map(function (r) {
        var sla = RF.slaCountdown(r.slaDueAt);
        var urgent = r.priority === 'URGENT' || r.status === 'ESCALATED';
        return '<div class="card ' + (urgent && !state.reqShowHistory ? 'card-urgent' : '') + ' row-between">' +
          '<div class="stack-xs grow">' +
            '<div class="row"><strong class="mono" style="font-size:1.05rem;">Table ' + esc(r.tableCode) + '</strong><strong>' + esc(r.type.replace(/_/g, ' ')) + '</strong>' +
              '<span class="badge ' + (urgent ? 'badge-danger' : r.priority === 'HIGH' ? 'badge-warning' : '') + '">' + esc(r.priority) + '</span>' +
              '<span class="badge badge-info">' + esc(r.status) + '</span>' +
            '</div>' +
            (r.note ? '<span class="small muted">“' + esc(r.note) + '”</span>' : '') +
            '<span class="xs ' + (sla.late && !state.reqShowHistory ? 'text-danger bold' : 'muted') + '">' +
              (state.reqShowHistory ? ('Closed ' + RF.timeAgo(r.resolvedAt || r.updatedAt)) : sla.text) +
              (r.assignedStaffName ? (' • Assigned: ' + esc(r.assignedStaffName)) : '') +
            '</span>' +
          '</div>' +
          (!state.reqShowHistory ? '<div class="row">' +
            (r.status === 'OPEN' || r.status === 'ESCALATED' ? '<button type="button" class="btn btn-secondary btn-sm" data-ract="claim|' + esc(r.id) + '">Claim</button>' : '') +
            '<button type="button" class="btn btn-success btn-sm" data-ract="resolve|' + esc(r.id) + '">Resolve</button>' +
            '<button type="button" class="btn btn-danger btn-sm" data-ract="cancel|' + esc(r.id) + '">Cancel</button>' +
          '</div>' : '') +
        '</div>';
      }).join('') + '</div>' : '<div class="empty-state"><strong>Zero pending requests</strong><p class="small">Digital bell alerts from guests appear here with live SLA countdowns.</p></div>');

    document.getElementById('req-toggle-hist').onclick = function () { state.reqShowHistory = !state.reqShowHistory; renderRequests(el); };
    el.querySelectorAll('[data-ract]').forEach(function (b) {
      b.onclick = async function () {
        var parts = b.dataset.ract.split('|');
        try {
          await RF.api('/v1/requests/' + encodeURIComponent(parts[1]) + '/' + parts[0], { method: 'PATCH' });
          RF.toast('Request ' + parts[0] + 'd', 'ok');
          await refreshAll(); renderView();
        } catch (e) { RF.toast(e.message, 'err'); }
      };
    });
  }

  // ---------- 6. BILLING & PAYMENTS ----------
  function renderBilling(el) {
    var cur = state.currency;
    el.innerHTML =
      (state.pendingPayments.length ?
        '<section class="card card-warn stack-sm">' +
          '<h2 style="font-size:1.05rem;">Pending Cashier Verification (' + state.pendingPayments.length + ')</h2>' +
          state.pendingPayments.map(function (p) {
            return '<div class="row-between" style="padding:10px;border-radius:8px;background:var(--surface);">' +
              '<div><strong class="mono">Table ' + esc(p.tableCode) + '</strong> • ' + esc(p.provider) + ' • <strong class="mono">' + money(p.amountMinor, cur) + '</strong><div class="xs muted">Ref: ' + esc(p.providerRef) + '</div></div>' +
              '<div class="row">' +
                '<button type="button" class="btn btn-success btn-sm" data-pconf="' + esc(p.id) + '">Confirm Received</button>' +
                '<button type="button" class="btn btn-danger btn-sm" data-pfail="' + esc(p.id) + '">Reject</button>' +
              '</div>' +
            '</div>';
          }).join('') +
        '</section>' : '') +

      '<div class="tbl-wrap"><table class="tbl"><thead><tr><th>Table</th><th>Status</th><th>Subtotal</th><th>Discount</th><th>Tax</th><th>Total</th><th>Paid</th><th>Actions</th></tr></thead><tbody>' +
        (state.bills.map(function (b) {
          return '<tr>' +
            '<td><strong class="mono">' + esc(b.tableCode) + '</strong></td>' +
            '<td><span class="badge ' + (b.status === 'PAID' ? 'badge-success' : b.status === 'REFUNDED' ? 'badge-danger' : 'badge-warning') + '">' + esc(b.status) + '</span></td>' +
            '<td class="mono">' + money(b.subtotalMinor, cur) + '</td>' +
            '<td class="mono">' + (b.discountMinor ? '-' + money(b.discountMinor, cur) : '—') + '</td>' +
            '<td class="mono">' + money(b.taxMinor, cur) + '</td>' +
            '<td class="mono bold">' + money(b.totalMinor, cur) + '</td>' +
            '<td class="mono">' + money(b.paidMinor, cur) + '</td>' +
            '<td><div class="row" style="gap:5px;">' +
              '<a class="btn btn-secondary btn-xs" href="/invoice/' + encodeURIComponent(b.id) + '" target="_blank" rel="noopener">Invoice</a>' +
              (b.status !== 'PAID' && b.status !== 'REFUNDED' ? '<button type="button" class="btn btn-secondary btn-xs" data-bdisc="' + esc(b.id) + '">Discount</button><button type="button" class="btn btn-success btn-xs" data-bpay="' + esc(b.id) + '">Settle</button>' : '') +
              (b.status === 'PAID' ? '<button type="button" class="btn btn-danger btn-xs" data-bref="' + esc(b.id) + '">Refund</button>' : '') +
            '</div></td>' +
          '</tr>';
        }).join('') || '<tr><td colspan="8" class="muted text-center" style="padding:24px;">No active or settled bills yet.</td></tr>') +
      '</tbody></table></div>';

    el.querySelectorAll('[data-pconf]').forEach(function (b) {
      b.onclick = async function () {
        try { await RF.api('/v1/payments/' + encodeURIComponent(b.dataset.pconf) + '/confirm', { method: 'POST' }); RF.toast('Payment confirmed!', 'ok'); await refreshAll(); renderView(); }
        catch (e) { RF.toast(e.message, 'err'); }
      };
    });
    el.querySelectorAll('[data-pfail]').forEach(function (b) {
      b.onclick = async function () {
        try { await RF.api('/v1/payments/' + encodeURIComponent(b.dataset.pfail) + '/fail', { method: 'POST' }); RF.toast('Payment rejected', 'warn'); await refreshAll(); renderView(); }
        catch (e) { RF.toast(e.message, 'err'); }
      };
    });
    el.querySelectorAll('[data-bdisc]').forEach(function (b) {
      b.onclick = function () {
        var billId = b.dataset.bdisc;
        var body = '<div class="field"><label class="field-label" for="bd-pct">Discount Percent (%)</label><input id="bd-pct" type="number" min="0" max="100" value="10" class="input" /></div><div class="field"><label class="field-label" for="bd-rsn">Reason</label><input id="bd-rsn" class="input" placeholder="Manager courtesy" /></div>';
        RF.openModal({ title: 'Apply Discount', body: body, footer: '<button type="button" class="btn" id="bd-save">Apply</button>' });
        document.getElementById('bd-save').onclick = async function () {
          try {
            await RF.api('/v1/bills/' + encodeURIComponent(billId) + '/discount', { method: 'POST', body: { percent: Number(document.getElementById('bd-pct').value || 0), reason: document.getElementById('bd-rsn').value } });
            RF.toast('Discount applied', 'ok'); RF.closeModal(); await refreshAll(); renderView();
          } catch (e) { RF.toast(e.message, 'err'); }
        };
      };
    });
    el.querySelectorAll('[data-bpay]').forEach(function (b) {
      b.onclick = function () {
        var bill = state.bills.find(function (x) { return x.id === b.dataset.bpay; });
        var body = '<div class="field"><label class="field-label" for="bp-prov">Payment Method</label><select id="bp-prov" class="select"><option value="CASH">Cash</option><option value="UPI_QR">UPI</option><option value="CARD_GATEWAY">Card</option></select></div><p class="small muted">Amount Due: <strong class="mono">' + money(bill.totalMinor - bill.paidMinor, cur) + '</strong></p>';
        RF.openModal({ title: 'Settle Table ' + bill.tableCode, body: body, footer: '<button type="button" class="btn btn-success" id="bp-save">Mark Paid</button>' });
        document.getElementById('bp-save').onclick = async function () {
          try {
            await RF.api('/v1/bills/' + encodeURIComponent(bill.id) + '/pay', { method: 'POST', body: { provider: document.getElementById('bp-prov').value, confirmImmediately: true } });
            RF.toast('Bill settled!', 'ok'); RF.closeModal(); await refreshAll(); renderView();
          } catch (e) { RF.toast(e.message, 'err'); }
        };
      };
    });
    el.querySelectorAll('[data-bref]').forEach(function (b) {
      b.onclick = async function () {
        var ok = await RF.confirm({ title: 'Refund Bill', message: 'Are you sure you want to mark this settled bill as refunded?', confirmLabel: 'Refund', danger: true });
        if (!ok) return;
        try {
          await RF.api('/v1/bills/' + encodeURIComponent(b.dataset.bref) + '/refund', { method: 'POST', body: { reason: 'Manager refund' } });
          RF.toast('Bill refunded', 'ok'); await refreshAll(); renderView();
        } catch (e) { RF.toast(e.message, 'err'); }
      };
    });
  }

  // ---------- 7. MENU & 86 ----------
  function renderMenu(el) {
    var q = state.menuSearch.toLowerCase();
    var list = state.items.filter(function (i) {
      if (state.menuCat !== 'ALL' && i.categoryId !== state.menuCat) return false;
      if (q && i.name.toLowerCase().indexOf(q) < 0) return false;
      return true;
    });
    el.innerHTML =
      '<div class="row-between">' +
        '<div class="row grow">' +
          '<div class="search-wrap" style="max-width:280px;"><svg class="icon icon-sm" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/></svg><input id="mn-search" class="input" placeholder="Search dishes…" value="' + esc(state.menuSearch) + '" /></div>' +
          '<select id="mn-cat" class="select select-inline"><option value="ALL">All Categories</option>' + state.categories.map(function (c) { return '<option value="' + esc(c.id) + '" ' + (state.menuCat === c.id ? 'selected' : '') + '>' + esc(c.name) + '</option>'; }).join('') + '</select>' +
        '</div>' +
        '<button type="button" class="btn btn-sm" id="btn-add-dish">+ Add Dish</button>' +
      '</div>' +
      '<div class="tbl-wrap"><table class="tbl"><thead><tr><th>Dish</th><th>Station</th><th>Price</th><th>Stock</th><th>Status</th><th>Actions</th></tr></thead><tbody>' +
        list.map(function (i) {
          var margin = i.costMinor ? Math.round(((i.priceMinor - i.costMinor) / i.priceMinor) * 100) : null;
          return '<tr>' +
            '<td><div class="row" style="gap:8px;">' + RF.dietMark(i.dietaryTags) + '<div><strong>' + esc(i.name) + '</strong><div class="xs muted">' + esc(i.prepTimeMin) + ' min' + (margin !== null ? ' • Margin ' + margin + '%' : '') + '</div></div></div></td>' +
            '<td class="mono xs">' + esc(i.station) + '</td>' +
            '<td class="mono">' + money(i.priceMinor, state.currency) + '</td>' +
            '<td class="mono">' + (i.stockCount !== null && i.stockCount !== undefined ? i.stockCount : '∞') + '</td>' +
            '<td><span class="badge ' + (i.isAvailable ? 'badge-success' : 'badge-danger') + '">' + (i.isAvailable ? 'In Stock' : 'Sold Out (86)') + '</span></td>' +
            '<td><div class="row" style="gap:6px;">' +
              '<button type="button" class="btn btn-xs ' + (i.isAvailable ? 'btn-danger' : 'btn-success') + '" data-m86="' + esc(i.id + '|' + (!i.isAvailable)) + '">' + (i.isAvailable ? 'Mark 86' : 'Restore') + '</button>' +
              '<button type="button" class="btn btn-secondary btn-xs" data-mdel="' + esc(i.id) + '">Delete</button>' +
            '</div></td>' +
          '</tr>';
        }).join('') +
      '</tbody></table></div>';

    document.getElementById('mn-search').oninput = function (e) { state.menuSearch = e.target.value; renderMenu(el); };
    document.getElementById('mn-cat').onchange = function (e) { state.menuCat = e.target.value; renderMenu(el); };
    document.getElementById('btn-add-dish').onclick = openAddDishModal;
    el.querySelectorAll('[data-m86]').forEach(function (b) {
      b.onclick = async function () {
        var parts = b.dataset.m86.split('|');
        try {
          await RF.api('/v1/menu/items/' + encodeURIComponent(parts[0]), { method: 'PATCH', body: { isAvailable: parts[1] === 'true' } });
          RF.toast(parts[1] === 'true' ? 'Dish restored to live menu' : 'Dish marked Sold Out (86)', 'ok');
          await refreshAll(); renderView();
        } catch (e) { RF.toast(e.message, 'err'); }
      };
    });
    el.querySelectorAll('[data-mdel]').forEach(function (b) {
      b.onclick = async function () {
        var ok = await RF.confirm({ title: 'Delete Dish', message: 'Remove this dish from the menu?', confirmLabel: 'Delete', danger: true });
        if (!ok) return;
        try { await RF.api('/v1/menu/items/' + encodeURIComponent(b.dataset.mdel), { method: 'DELETE' }); RF.toast('Dish deleted', 'ok'); await refreshAll(); renderView(); }
        catch (e) { RF.toast(e.message, 'err'); }
      };
    });
  }

  function openAddDishModal() {
    var body =
      '<div class="field"><label class="field-label" for="nd-name">Dish Name</label><input id="nd-name" class="input" placeholder="e.g. Masala Kulcha" /></div>' +
      '<div class="field"><label class="field-label" for="nd-desc">Description</label><input id="nd-desc" class="input" placeholder="Brief description" /></div>' +
      '<div class="grid-2">' +
        '<div class="field"><label class="field-label" for="nd-price">Price (₹)</label><input id="nd-price" type="number" min="10" value="240" class="input" /></div>' +
        '<div class="field"><label class="field-label" for="nd-station">Prep Station</label><select id="nd-station" class="select"><option value="HOT">HOT</option><option value="GRILL">GRILL</option><option value="COLD">COLD</option><option value="BAR">BAR</option></select></div>' +
      '</div>' +
      '<div class="grid-2">' +
        '<div class="field"><label class="field-label" for="nd-cat">Category</label><select id="nd-cat" class="select">' + state.categories.map(function (c) { return '<option value="' + esc(c.id) + '">' + esc(c.name) + '</option>'; }).join('') + '</select></div>' +
        '<div class="field"><label class="field-label" for="nd-stock">Daily Stock Limit (blank = unlimited)</label><input id="nd-stock" type="number" min="0" class="input" /></div>' +
      '</div>' +
      '<label class="switch"><input id="nd-veg" type="checkbox" checked /> Vegetarian dish</label>';
    RF.openModal({ title: 'Add New Dish', body: body, footer: '<button type="button" class="btn" id="nd-save">Publish Dish</button>' });
    document.getElementById('nd-save').onclick = async function () {
      var stockRaw = document.getElementById('nd-stock').value.trim();
      try {
        await RF.api('/v1/menu/items', {
          method: 'POST',
          body: {
            name: document.getElementById('nd-name').value.trim(),
            description: document.getElementById('nd-desc').value.trim(),
            priceMinor: Math.max(100, Math.round(Number(document.getElementById('nd-price').value || 240) * 100)),
            station: document.getElementById('nd-station').value,
            categoryId: document.getElementById('nd-cat').value,
            stockCount: stockRaw === '' ? null : Number(stockRaw),
            dietaryTags: document.getElementById('nd-veg').checked ? ['VEG'] : [],
          },
        });
        RF.toast('Dish published to live menu!', 'ok');
        RF.closeModal(); await refreshAll(); renderView();
      } catch (e) { RF.toast(e.message, 'err'); }
    };
  }

  // ---------- 8. HOST & ENTRY ----------
  function renderHost(el) {
    var occ = state.occupancy || {};
    el.innerHTML =
      '<div class="grid-4">' +
        '<div class="card kpi-card"><span class="kpi-label">Headcount</span><span class="kpi-value">' + (occ.currentHeadcount || 0) + ' / ' + (occ.totalCapacity || 0) + '</span><span class="kpi-meta">' + (occ.utilizationPct || 0) + '% full</span></div>' +
        '<div class="card kpi-card"><span class="kpi-label">Open Tables</span><span class="kpi-value">' + (occ.tablesAvailable || 0) + '</span><span class="kpi-meta">' + (occ.tablesCleaning || 0) + ' cleaning</span></div>' +
        '<div class="card kpi-card"><span class="kpi-label">Waitlist</span><span class="kpi-value">' + (occ.waitlistCount || 0) + '</span><span class="kpi-meta">Est. ' + (occ.estimatedWaitMin || 0) + ' min</span></div>' +
        '<div class="card kpi-card"><span class="kpi-label">Footfall (1h)</span><span class="kpi-value">' + (occ.recentEntriesLastHour || 0) + ' in</span><span class="kpi-meta">' + (occ.recentExitsLastHour || 0) + ' out</span></div>' +
      '</div>' +

      '<div class="grid-2">' +
        '<section class="card stack-sm">' +
          '<h2 style="font-size:1.05rem;">Walk-In Seating / Entry Sensor</h2>' +
          '<div class="row">' +
            '<label for="he-size" class="small bold">Party:</label>' +
            '<select id="he-size" class="select select-inline">' + [1, 2, 3, 4, 6, 8].map(function (n) { return '<option value="' + n + '" ' + (n === 2 ? 'selected' : '') + '>' + n + ' guests</option>'; }).join('') + '</select>' +
            '<button type="button" class="btn btn-sm" id="he-seat">Seat Party</button>' +
            '<button type="button" class="btn btn-secondary btn-sm" id="he-out">Record Exit</button>' +
          '</div>' +
          '<hr class="divider" />' +
          '<h3 style="font-size:0.95rem;">Active Waitlist</h3>' +
          (state.waitlist.map(function (w) {
            return '<div class="row-between small" style="border-bottom:1px solid var(--border);padding-bottom:6px;">' +
              '<span><strong class="mono">' + esc(w.tokenNumber) + '</strong> ' + esc(w.guestLabel || '') + ' • ' + w.partySize + 'p</span>' +
              '<div class="row" style="gap:4px;">' +
                (w.status === 'WAITING' ? '<button type="button" class="btn btn-secondary btn-xs" data-wlcall="' + esc(w.id) + '">Call</button>' : '') +
                '<button type="button" class="btn btn-success btn-xs" data-wlseat="' + esc(w.id) + '">Seat</button>' +
                '<button type="button" class="btn btn-danger btn-xs" data-wlcan="' + esc(w.id) + '">Cancel</button>' +
              '</div>' +
            '</div>';
          }).join('') || '<p class="muted small">Waitlist is empty.</p>') +
        '</section>' +

        '<section class="card stack-sm">' +
          '<div class="row-between"><h2 style="font-size:1.05rem;">Reservations</h2><button type="button" class="btn btn-secondary btn-xs" id="btn-add-res">+ New</button></div>' +
          (state.reservations.map(function (r) {
            return '<div class="row-between small" style="border-bottom:1px solid var(--border);padding-bottom:6px;">' +
              '<div><strong>' + esc(r.guestName) + '</strong> (' + r.partySize + 'p)<div class="xs muted">' + esc(r.code) + ' • ' + RF.formatTime(r.reservedFor) + ' • ' + esc(r.status) + '</div></div>' +
              (r.status === 'CONFIRMED' ? '<button type="button" class="btn btn-success btn-xs" data-rseat="' + esc(r.id) + '">Seat</button>' : '') +
            '</div>';
          }).join('') || '<p class="muted small">No upcoming reservations.</p>') +
        '</section>' +
      '</div>';

    document.getElementById('he-seat').onclick = async function () {
      var ps = Number(document.getElementById('he-size').value || 2);
      try {
        var r = await RF.api('/v1/entry/events', { method: 'POST', body: { direction: 'IN', partySize: ps, source: 'KIOSK' } });
        RF.toast(r.assignedTable ? ('Seated at Table ' + r.assignedTable.code) : ('Added to waitlist: ' + r.waitlistEntry.tokenNumber), 'ok');
        await refreshAll(); renderView();
      } catch (e) { RF.toast(e.message, 'err'); }
    };
    document.getElementById('he-out').onclick = async function () {
      var ps = Number(document.getElementById('he-size').value || 2);
      try {
        await RF.api('/v1/entry/events', { method: 'POST', body: { direction: 'OUT', partySize: ps, source: 'CAMERA_AI' } });
        RF.toast('Exit recorded', 'ok'); await refreshAll(); renderView();
      } catch (e) { RF.toast(e.message, 'err'); }
    };
    el.querySelectorAll('[data-wlcall]').forEach(function (b) {
      b.onclick = async function () { try { await RF.api('/v1/waitlist/' + encodeURIComponent(b.dataset.wlcall) + '/call', { method: 'POST' }); RF.toast('Party called & table held', 'ok'); await refreshAll(); renderView(); } catch (e) { RF.toast(e.message, 'err'); } };
    });
    el.querySelectorAll('[data-wlseat]').forEach(function (b) {
      b.onclick = async function () { try { await RF.api('/v1/waitlist/' + encodeURIComponent(b.dataset.wlseat), { method: 'PATCH', body: { status: 'SEATED' } }); RF.toast('Party seated', 'ok'); await refreshAll(); renderView(); } catch (e) { RF.toast(e.message, 'err'); } };
    });
    el.querySelectorAll('[data-wlcan]').forEach(function (b) {
      b.onclick = async function () { try { await RF.api('/v1/waitlist/' + encodeURIComponent(b.dataset.wlcan), { method: 'PATCH', body: { status: 'CANCELLED' } }); RF.toast('Waitlist cancelled', 'ok'); await refreshAll(); renderView(); } catch (e) { RF.toast(e.message, 'err'); } };
    });
    el.querySelectorAll('[data-rseat]').forEach(function (b) {
      b.onclick = async function () { try { await RF.api('/v1/reservations/' + encodeURIComponent(b.dataset.rseat) + '/seat', { method: 'POST' }); RF.toast('Reservation seated!', 'ok'); await refreshAll(); renderView(); } catch (e) { RF.toast(e.message, 'err'); } };
    });
    document.getElementById('btn-add-res').onclick = function () {
      var body =
        '<div class="field"><label class="field-label" for="nr-name">Guest Name</label><input id="nr-name" class="input" /></div>' +
        '<div class="grid-2"><div class="field"><label class="field-label" for="nr-phone">Phone</label><input id="nr-phone" class="input" /></div><div class="field"><label class="field-label" for="nr-size">Party Size</label><input id="nr-size" type="number" min="1" max="20" value="4" class="input" /></div></div>' +
        '<div class="field"><label class="field-label" for="nr-notes">Notes</label><input id="nr-notes" class="input" placeholder="Window booth, birthday…" /></div>';
      RF.openModal({ title: 'New Reservation', body: body, footer: '<button type="button" class="btn" id="nr-save">Save Reservation</button>' });
      document.getElementById('nr-save').onclick = async function () {
        var when = new Date(Date.now() + 60 * 60000).toISOString();
        try {
          await RF.api('/v1/reservations', { method: 'POST', body: { guestName: document.getElementById('nr-name').value.trim(), phone: document.getElementById('nr-phone').value.trim(), partySize: Number(document.getElementById('nr-size').value || 2), reservedFor: when, notes: document.getElementById('nr-notes').value.trim() } });
          RF.toast('Reservation added', 'ok'); RF.closeModal(); await refreshAll(); renderView();
        } catch (e) { RF.toast(e.message, 'err'); }
      };
    };
  }

  // ---------- 9. TEAM & SETTINGS ----------
  function renderSettings(el) {
    var b = state.branch || { settings: {} };
    var s = b.settings || {};
    el.innerHTML =
      '<div class="grid-2">' +
        '<form id="settings-form" class="card stack">' +
          '<h2 style="font-size:1.05rem;">Restaurant Profile &amp; Billing</h2>' +
          '<div class="field"><label class="field-label" for="st-name">Branch Name</label><input id="st-name" class="input" value="' + esc(b.name || '') + '" /></div>' +
          '<div class="field"><label class="field-label" for="st-tag">Tagline</label><input id="st-tag" class="input" value="' + esc(s.tagline || '') + '" /></div>' +
          '<div class="grid-2">' +
            '<div class="field"><label class="field-label" for="st-upi">UPI ID</label><input id="st-upi" class="input mono" value="' + esc(s.upiId || '') + '" /></div>' +
            '<div class="field"><label class="field-label" for="st-gstin">GSTIN</label><input id="st-gstin" class="input mono" value="' + esc(s.gstin || '') + '" /></div>' +
          '</div>' +
          '<div class="grid-2">' +
            '<div class="field"><label class="field-label" for="st-tax">GST Rate (%)</label><input id="st-tax" type="number" step="0.5" min="0" max="28" class="input" value="' + ((b.taxRateBps || 500) / 100) + '" /></div>' +
            '<div class="field"><label class="field-label" for="st-sc">Service Charge (%)</label><input id="st-sc" type="number" step="0.5" min="0" max="25" class="input" value="' + ((s.serviceChargeBps || 0) / 100) + '" /></div>' +
          '</div>' +
          '<div class="field"><label class="field-label" for="st-foot">Receipt Footer</label><input id="st-foot" class="input" value="' + esc(s.receiptFooter || '') + '" /></div>' +
          '<button type="submit" class="btn">Save Settings</button>' +
        '</form>' +

        '<section class="card stack">' +
          '<div class="row-between"><h2 style="font-size:1.05rem;">Team Members</h2><button type="button" class="btn btn-secondary btn-xs" id="btn-add-staff">+ Add Staff</button></div>' +
          state.staffList.map(function (st) {
            return '<div class="row-between small" style="border-bottom:1px solid var(--border);padding-bottom:8px;">' +
              '<div><strong>' + esc(st.name) + '</strong> <span class="badge">' + esc(st.role) + '</span></div>' +
              '<span class="badge ' + (st.active ? 'badge-success' : 'badge-danger') + '">' + (st.active ? 'Active' : 'Inactive') + '</span>' +
            '</div>';
          }).join('') +
        '</section>' +
      '</div>';

    document.getElementById('settings-form').onsubmit = async function (ev) {
      ev.preventDefault();
      try {
        await RF.api('/v1/settings', {
          method: 'PATCH',
          body: {
            name: document.getElementById('st-name').value.trim(),
            tagline: document.getElementById('st-tag').value.trim(),
            upiId: document.getElementById('st-upi').value.trim(),
            gstin: document.getElementById('st-gstin').value.trim(),
            taxRateBps: Math.round(Number(document.getElementById('st-tax').value || 5) * 100),
            serviceChargeBps: Math.round(Number(document.getElementById('st-sc').value || 0) * 100),
            receiptFooter: document.getElementById('st-foot').value.trim(),
          },
        });
        RF.toast('Settings saved!', 'ok');
        await refreshAll(); renderView();
      } catch (e) { RF.toast(e.message, 'err'); }
    };
    document.getElementById('btn-add-staff').onclick = function () {
      var body =
        '<div class="field"><label class="field-label" for="ns-name">Full Name</label><input id="ns-name" class="input" /></div>' +
        '<div class="grid-2"><div class="field"><label class="field-label" for="ns-role">Role</label><select id="ns-role" class="select"><option value="RUNNER">RUNNER</option><option value="KITCHEN">KITCHEN</option><option value="CASHIER">CASHIER</option><option value="MANAGER">MANAGER</option></select></div><div class="field"><label class="field-label" for="ns-pin">4+ Digit PIN</label><input id="ns-pin" class="input mono" minlength="4" maxlength="10" placeholder="4567" /></div></div>';
      RF.openModal({ title: 'Add Staff Member', body: body, footer: '<button type="button" class="btn" id="ns-save">Create Staff</button>' });
      document.getElementById('ns-save').onclick = async function () {
        try {
          await RF.api('/v1/auth/staff', { method: 'POST', body: { name: document.getElementById('ns-name').value.trim(), role: document.getElementById('ns-role').value, pin: document.getElementById('ns-pin').value.trim() } });
          RF.toast('Staff member created', 'ok'); RF.closeModal(); await refreshAll(); renderView();
        } catch (e) { RF.toast(e.message, 'err'); }
      };
    };
  }

  // ---------- 10. AUDIT LOG ----------
  function renderAudit(el) {
    el.innerHTML =
      '<div class="tbl-wrap"><table class="tbl"><thead><tr><th>Time</th><th>Actor</th><th>Action</th><th>Target</th><th>Details</th></tr></thead><tbody>' +
        (state.auditLogs.map(function (a) {
          return '<tr>' +
            '<td class="mono xs muted">' + RF.formatTime(a.timestamp) + '</td>' +
            '<td><span class="badge">' + esc(a.actorRole) + '</span></td>' +
            '<td class="mono small">' + esc(a.action) + '</td>' +
            '<td class="small">' + esc(a.targetType) + '</td>' +
            '<td class="xs muted mono">' + esc(JSON.stringify(a.metadata || {})) + '</td>' +
          '</tr>';
        }).join('') || '<tr><td colspan="5" class="muted text-center" style="padding:24px;">No audit activity recorded yet.</td></tr>') +
      '</tbody></table></div>';
  }

  // ---------- REALTIME ----------
  function connectRealtime() {
    if (state.ws) return;
    state.ws = RF.connectWS({
      rooms: ['global', 'ops:managers', 'ops:runners', 'station:HOT', 'station:GRILL', 'station:COLD', 'station:BAR'],
      onEvent: RF.debounce(async function (evName) {
        if (state.soundOn && (evName === 'order.created' || evName === 'request.created' || evName === 'request.escalated')) {
          RF.chime(evName === 'request.escalated');
        }
        announce('Live update: ' + evName.replace(/\./g, ' '));
        await refreshAll();
        renderView();
      }, 280),
    });
  }

  // ---------- GLOBAL EVENTS ----------
  document.querySelectorAll('.pin-key').forEach(function (btn) {
    btn.onclick = function () {
      var k = btn.dataset.key;
      if (k === 'clear') state.pinValue = '';
      else if (k === 'back') state.pinValue = state.pinValue.slice(0, -1);
      else if (state.pinValue.length < 6) state.pinValue += k;
      renderPinDots();
      setPinError('');
    };
  });
  document.getElementById('pin-submit').onclick = function () { submitPin(); };
  document.querySelectorAll('[data-demo-pin]').forEach(function (btn) {
    btn.onclick = function () { submitPin(btn.dataset.demoPin); };
  });
  document.addEventListener('keydown', function (ev) {
    if (document.getElementById('pin-gate').classList.contains('hidden')) return;
    if (/^[0-9]$/.test(ev.key) && state.pinValue.length < 6) {
      state.pinValue += ev.key;
      renderPinDots();
      setPinError('');
    } else if (ev.key === 'Backspace') {
      state.pinValue = state.pinValue.slice(0, -1);
      renderPinDots();
    } else if (ev.key === 'Enter' && state.pinValue.length >= 4) {
      submitPin();
    }
  });

  document.getElementById('btn-sidebar-toggle').onclick = function () {
    var open = document.getElementById('ops-sidebar').classList.toggle('open');
    document.getElementById('ops-backdrop').classList.toggle('open', open);
    this.setAttribute('aria-expanded', open ? 'true' : 'false');
  };
  document.getElementById('ops-backdrop').onclick = closeSidebar;
  document.getElementById('btn-sound-toggle').onclick = function () {
    state.soundOn = !state.soundOn;
    updateTopBar();
    if (state.soundOn) RF.chime(false);
  };
  document.getElementById('btn-service-toggle').onclick = async function () {
    var curOpen = !(state.branch && state.branch.settings && state.branch.settings.serviceOpen === false);
    try {
      await RF.api('/v1/settings', { method: 'PATCH', body: { serviceOpen: !curOpen } });
      RF.toast(!curOpen ? 'Ordering resumed' : 'Ordering paused', 'ok');
      await refreshAll();
    } catch (e) { RF.toast(e.message, 'err'); }
  };
  document.getElementById('btn-staff-logout').onclick = async function () {
    try { await RF.api('/v1/auth/staff/logout', { method: 'POST' }); } catch (e) {}
    window.__rfAuthToken = null;
    state.staff = null;
    if (state.ws) { state.ws.close(); state.ws = null; }
    document.getElementById('ops-shell').classList.add('hidden');
    document.getElementById('pin-gate').classList.remove('hidden');
  };

  checkExistingSession();
})();
